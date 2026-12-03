/**
 * Items 服务核心 — JSONB 动态列值的读写与批量操作
 * 性能要点（专家评审定稿）：
 * - 全 Board 查询一次拉平 item_values，50~200ms
 * - 写入走 (item_id, column_id) upsert，version++ 做 LWW 冲突检测
 * - 排序键 position 用浮点中间值，避免整表重排
 */
import { Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { can, canEditStructure, BoardRole } from '../boards/acl';
import { injectFormulaValues, FormulaRow } from '../formula';
import { AutomationRunner } from '../automation/automation-runner.service';
import { injectMirrorValues } from '../mirror';
import { RealtimeGateway } from '../../realtime/realtime.gateway';

/**
 * P1-2 受限列读取过滤：viewPermission='owner' 的列对非 owner 只给元数据（restricted:true），值被剔除
 * 前端渲染 🔒 模糊占位（保留列宽）；owner 端 unrestricted 原样返回
 */
export function applyViewPermission(columns: any[], items: any[], userRole: BoardRole | null) {
  const restrictedIds = userRole === 'owner'
    ? new Set<string>()
    : new Set(columns.filter((c) => c.settings?.viewPermission === 'owner').map((c) => c.id));
  return {
    columns: columns.map((c) => ({ ...c, restricted: restrictedIds.has(c.id) })),
    items: restrictedIds.size
      ? items.map((it) => {
          const v = { ...it.values };
          for (const id of restrictedIds) delete v[id];
          return { ...it, values: v };
        })
      : items,
  };
}

@Injectable()
export class ItemsService {
  constructor(
    private readonly pg: Pool,
    private readonly automation: AutomationRunner,
    private readonly ws: RealtimeGateway,
  ) {}

  /** 读取整个 Board（含动态列值）——一次查询拉平，免 N+1 */
  async getBoardItems(boardId: string, userRole: BoardRole | null, userId?: string) {
    if (!can(userRole, 'read')) throw new Error('FORBIDDEN');
    // 性能：三查询互不依赖，并行（Neon 往返延迟显著）
    const [{ rows }, { rows: columns }, { rows: childItems }] = await Promise.all([
      this.pg.query(
        `SELECT i.id, i.group_id, i.name, i.position, i.version,
              coalesce(jsonb_object_agg(iv.column_id, iv.value #>> '{}') FILTER (WHERE iv.column_id IS NOT NULL), '{}'::jsonb) AS values
       FROM items i
       LEFT JOIN item_values iv ON iv.item_id = i.id
       WHERE i.board_id = $1 AND i.deleted_at IS NULL AND i.parent_item_id IS NULL
       GROUP BY i.id
       ORDER BY i.position`,
        [boardId],
      ),
      this.pg.query(`SELECT id, name, type, settings FROM board_columns WHERE board_id = $1 ORDER BY position`, [boardId]),
      this.pg.query(
        `SELECT i.id, i.parent_item_id, i.done,
              coalesce(jsonb_object_agg(iv.column_id, iv.value #>> '{}') FILTER (WHERE iv.column_id IS NOT NULL), '{}'::jsonb) AS values
       FROM items i
       LEFT JOIN item_values iv ON iv.item_id = i.id
       WHERE i.board_id = $1 AND i.deleted_at IS NULL AND i.parent_item_id IS NOT NULL
       GROUP BY i.id`, [boardId]),
    ]);
    const itemRows = rows.map((r) => ({ ...r, values: r.values ?? {} }));
    // P2-3：Formula 列读取时注入计算值
    const childRows: FormulaRow[] = childItems.map((r) => ({ id: r.id, parentItemId: r.parent_item_id, values: r.values ?? {} }));
    injectFormulaValues(columns, itemRows, childRows);
    // #62 子任务进度徽章：按父条目聚合子任务完成数（total/done）
    const subStats: Record<string, { total: number; done: number }> = {};
    for (const c of childItems) {
      const pid = String(c.parent_item_id);
      const s = subStats[pid] ?? (subStats[pid] = { total: 0, done: 0 });
      s.total += 1;
      if (c.done) s.done += 1;
    }
    for (const it of itemRows) {
      const s = subStats[String(it.id)];
      if (s) (it as any).subtasks = s;
    }
    if (userId) await injectMirrorValues(this.pg, columns, itemRows, userId);
    return itemRows;
  }

  /** Board 分组（看板视图的列） */
  async listGroups(boardId: string) {
    const { rows } = await this.pg.query(
      `SELECT id, name, position, color FROM board_groups WHERE board_id = $1 ORDER BY position`,
      [boardId],
    );
    return rows;
  }

  /**
   * 更新单元格（LWW）：客户端携带已知 version，不匹配则 409 提示刷新
   * 同步触发 event:item.updated → BullMQ(automation) + WS 广播由调用方编排
   */
  async updateCell(
    itemId: string, columnId: string, value: unknown,
    clientVersion: number, userRole: BoardRole | null, userId: string,
  ) {
    if (!can(userRole, 'edit')) throw new Error('FORBIDDEN');
    // 列级权限（P1-2）：editPermission='owner'（兼容旧 editable:'owner'）时仅 owner 角色可编辑该列
    const col = (await this.pg.query(`SELECT settings, type, board_id FROM board_columns WHERE id = $1`, [columnId])).rows[0];
    if (col?.type === 'formula') throw new Error('FORMULA_READONLY'); // P2-3：公式列只读
    if (col?.type === 'attachment') throw new Error('ATTACHMENT_MANAGED'); // P3-2：附件列由附件端点维护
    const ep = col?.settings?.editPermission ?? col?.settings?.editable;
    if (ep === 'owner' && userRole !== 'owner') throw new Error('FORBIDDEN_COLUMN');
    const client = await this.pg.connect();
    try {
      await client.query('BEGIN');
      const prevRow = await client.query(
        `SELECT value FROM item_values WHERE item_id = $1 AND column_id = $2`, [itemId, columnId]);
      const prevValue = prevRow.rows[0]?.value ?? null;
      const { rows } = await client.query(
        `UPDATE items SET version = version + 1
         WHERE id = $1 AND version = $2 AND deleted_at IS NULL
         RETURNING version`,
        [itemId, clientVersion],
      );
      if (!rows.length) { await client.query('ROLLBACK'); throw new Error('CONFLICT'); }

      await client.query(
        `INSERT INTO item_values (item_id, column_id, board_id, value)
         SELECT $1, $2, board_id, $3::jsonb FROM items WHERE id = $1
         ON CONFLICT (item_id, column_id)
         DO UPDATE SET value = EXCLUDED.value`,
        [itemId, columnId, JSON.stringify(value ?? null)],
      );
      await client.query(
        `INSERT INTO audit_logs (user_id, action, target, after_val, source)
         VALUES ($1, 'item.cell.update', $2, $3::jsonb, 'ui')`,
        [userId, `item:${itemId}`, JSON.stringify({ columnId, value })],
      );
      await client.query('COMMIT');
      // 自动化触发（第二十一批）：状态/人员/其他字段变更事件，内联执行匹配规则
      if (col.type === 'status') {
        void this.automation.emit(col.board_id, itemId,
          { type: 'status_changed', field: col.name, to: value, from: prevValue }, userId);
      } else if (col.type === 'people') {
        // #63 人员指派通知：新增的被指派人（除操作者本人）写 notifications
        void this.notifyAssignees(col.board_id, itemId, col.name, prevValue, value, userId);
        void this.automation.emit(col.board_id, itemId,
          { type: 'assignee_changed', field: col.name, to: value, from: prevValue }, userId);
      } else {
        void this.automation.emit(col.board_id, itemId,
          { type: 'field_changed', field: col.name, to: value, from: prevValue }, userId);
      }
      return { version: rows[0].version };
    } finally { client.release(); }
  }

  /** #63 人员指派通知：diff 新旧指派人，新指派者（除操作者本人）写 notifications（铃铛下次拉取可见） */
  private async notifyAssignees(
    boardId: string, itemId: string, colName: string,
    prevValue: unknown, nextValue: unknown, actorId: string,
  ) {
    try {
      const toIds = (v: unknown): string[] => {
        if (v == null) return [];
        if (Array.isArray(v)) {
          return v.map((x) => (typeof x === 'object' && x ? String((x as any).id ?? '') : String(x)))
            .filter((s) => s && s !== 'null');
        }
        return String(v).trim() ? [String(v).trim()] : [];
      };
      const prev = new Set(toIds(prevValue));
      const fresh = toIds(nextValue).filter((id) => !prev.has(id) && id !== actorId);
      if (!fresh.length) return;
      const item = (await this.pg.query(`SELECT name FROM items WHERE id = $1`, [itemId])).rows[0];
      for (const uid of fresh) {
        await this.pg.query(
          `INSERT INTO notifications (user_id, type, payload) VALUES ($1, 'assign', $2::jsonb)`,
          [uid, JSON.stringify({ itemId, itemName: item?.name ?? '', boardId, column: colName, by: actorId })],
        );
      }
    } catch { /* 通知失败不影响保存 */ }
  }

  /** 批量重排序（拖拽）：一次事务写入新 position */
  async reorder(orders: { id: string; position: number }[], userRole: BoardRole | null, userId: string) {
    if (!can(userRole, 'edit')) throw new Error('FORBIDDEN');
    if (!orders?.length) return { updated: 0 };
    const client = await this.pg.connect();
    try {
      await client.query('BEGIN');
      for (const o of orders) {
        await client.query(`UPDATE items SET position = $2 WHERE id = $1`, [o.id, o.position]);
      }
      await client.query(
        `INSERT INTO audit_logs (user_id, action, target, source) VALUES ($1,'items.reorder',$2,'ui')`,
        [userId, `items:${orders.length}`]);
      await client.query('COMMIT');
      return { updated: orders.length };
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally { client.release(); }
  }

  /** 软删除 → 回收站（P0 刚需） */
  /** 创建条目（P0）：默认放第一个分组，初始 version=1；source 用于区分 ui / ai 审计 */
  async createItem(boardId: string, name: string, groupId: string | null, userRole: BoardRole | null, userId: string, source: 'ui' | 'ai' = 'ui') {
    if (!can(userRole, 'edit')) throw new Error('FORBIDDEN');
    let gid = groupId;
    if (!gid) {
      const { rows } = await this.pg.query(
        `SELECT id FROM board_groups WHERE board_id = $1 ORDER BY position LIMIT 1`, [boardId]);
      gid = rows[0]?.id;
    }
    const { rows } = await this.pg.query(
      `INSERT INTO items (board_id, group_id, name, position, version, created_by)
       VALUES ($1,$2,$3,$4,1,$5) RETURNING id, group_id, name, version`,
      [boardId, gid, name || '新条目', Date.now() / 1000, userId],
    );
    await this.pg.query(
      `INSERT INTO audit_logs (user_id, action, target, source) VALUES ($1,'item.create',$2,$3)`,
      [userId, `item:${rows[0].id}`, source],
    );
    void this.automation.emit(boardId, rows[0].id, { type: 'item_created' }, userId);
    this.ws.broadcastItemChange(boardId, {
      type: 'item.create', itemId: rows[0].id, userId,
      item: { id: rows[0].id, group_id: rows[0].group_id, name: rows[0].name, version: rows[0].version, values: {} },
    });
    return rows[0];
  }

  /** 更新条目本体：改名 / 换分组 / 勾选完成（子任务） */
  async updateItem(itemId: string, patch: { name?: string; groupId?: string; done?: boolean }, userRole: BoardRole | null, userId: string) {
    if (!can(userRole, 'edit')) throw new Error('FORBIDDEN');
    const sets: string[] = [];
    const args: unknown[] = [];
    if (patch.name !== undefined) { sets.push(`name = $${sets.length + 1}`); args.push(patch.name); }
    if (patch.groupId !== undefined) { sets.push(`group_id = $${sets.length + 1}`); args.push(patch.groupId); }
    if (patch.done !== undefined) { sets.push(`done = $${sets.length + 1}`); args.push(patch.done); }
    if (!sets.length) return { ok: true };
    sets.push('version = version + 1');
    args.push(itemId);
    const { rows } = await this.pg.query(
      `UPDATE items SET ${sets.join(', ')} WHERE id = $${args.length} AND deleted_at IS NULL RETURNING id, name, group_id, version`,
      args,
    );
    if (rows.length) {
      await this.pg.query(
        `INSERT INTO audit_logs (user_id, action, target, source) VALUES ($1,'item.update',$2,'ui')`,
        [userId, `item:${itemId}`],
      );
    }
    return rows[0] ?? null;
  }

  /** 创建子任务：挂在父条目下，同 Board/分组，初始未完成 */
  async createSubItem(parentItemId: string, name: string, userRole: BoardRole | null, userId: string) {
    if (!can(userRole, 'edit')) throw new Error('FORBIDDEN');
    const p = (await this.pg.query(`SELECT board_id, group_id FROM items WHERE id = $1 AND deleted_at IS NULL`, [parentItemId])).rows[0];
    if (!p) throw new Error('PARENT_NOT_FOUND');
    const pos = (await this.pg.query(`SELECT COALESCE(MAX(position),0)+1 AS p FROM items WHERE parent_item_id = $1`, [parentItemId])).rows[0].p;
    const { rows } = await this.pg.query(
      `INSERT INTO items (board_id, group_id, parent_item_id, name, position, version, created_by)
       VALUES ($1,$2,$3,$4,$5,1,$6) RETURNING id, parent_item_id, name, done, version`,
      [p.board_id, p.group_id, parentItemId, name || '新子任务', pos, userId]);
    await this.pg.query(
      `INSERT INTO audit_logs (user_id, action, target, source) VALUES ($1,'subitem.create',$2,'ui')`,
      [userId, `item:${parentItemId}`]);
    return rows[0];
  }

  async softDelete(itemIds: string[], userRole: BoardRole | null, userId: string) {
    if (!can(userRole, 'delete')) throw new Error('FORBIDDEN');
    // 查 board_id（批量删除通常同 Board），供 WS 广播 item.delete 到对应房间
    const { rows: br } = await this.pg.query(
      `SELECT DISTINCT board_id FROM items WHERE id = ANY($1::uuid[])`, [itemIds]);
    const boardId = br[0]?.board_id;
    await this.pg.query(
      `UPDATE items SET deleted_at = now()
       WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`,
      [itemIds],
    );
    await this.pg.query(
      `INSERT INTO audit_logs (user_id, action, target, source)
       VALUES ($1, 'item.soft_delete', $2, 'ui')`,
      [userId, `items:${itemIds.length}`],
    );
    if (boardId) {
      for (const id of itemIds) {
        this.ws.broadcastItemChange(boardId, { type: 'item.delete', itemId: id, userId });
      }
    }
    return { moved: itemIds.length };
  }

  async duplicateItem(itemId: string, userRole: BoardRole | null, userId: string) {
    if (!can(userRole, 'edit')) throw new Error('FORBIDDEN');
    const item = (await this.pg.query(`SELECT * FROM items WHERE id = $1 AND deleted_at IS NULL`, [itemId])).rows[0];
    if (!item) throw new Error('NOT_FOUND');
    const newItem = (await this.pg.query(
      `INSERT INTO items (board_id, group_id, name, position) VALUES ($1,$2,$3,$4) RETURNING *`,
      [item.board_id, item.group_id, item.name + ' (副本)', item.position + 0.5],
    )).rows[0];
    // 复制条目值
    const vals = (await this.pg.query(`SELECT * FROM item_values WHERE item_id = $1`, [itemId])).rows;
    for (const v of vals) {
      await this.pg.query(
        `INSERT INTO item_values (item_id, column_id, board_id, value) VALUES ($1,$2,$3,$4::jsonb)`,
        [newItem.id, v.column_id, item.board_id, JSON.stringify(v.value ?? null)]);
    }
    await this.pg.query(
      `INSERT INTO audit_logs (user_id, action, target, source) VALUES ($1,'item.duplicate',$2,'ui')`,
      [userId, newItem.id]);
    return newItem;
  }

  /** 批量编辑（P0 刚需）：一次事务内批量 upsert 列值；P1-2 补列权限校验；source 区分 ui/ai 审计
   *  AI 写工具（update_fields）确认后也走这里，故补齐 automation 触发 + WS 增量（与单格 updateCell 对齐） */
  async batchUpdate(
    changes: { itemId: string; columnId: string; value: unknown }[],
    userRole: BoardRole | null, userId: string, source: 'ui' | 'ai' = 'ui',
  ) {
    if (!can(userRole, 'edit')) throw new Error('FORBIDDEN');
    if (!changes.length) return { updated: 0 };
    const colIds = [...new Set(changes.map((c) => c.columnId))];
    const itemIds = [...new Set(changes.map((c) => c.itemId))];

    // 预查列元信息（含 type/name/board_id，供权限校验 + automation 事件 + WS 广播）与旧值（automation from）
    const { rows: cols } = await this.pg.query(
      `SELECT id, type, name, board_id, settings FROM board_columns WHERE id = ANY($1::uuid[])`, [colIds]);
    const colMap = new Map<string, any>(cols.map((c) => [c.id, c]));
    if (userRole !== 'owner') {
      const locked = cols.filter((c) => (c.settings?.editPermission ?? c.settings?.editable) === 'owner').map((c) => c.id);
      if (changes.some((c) => locked.includes(c.columnId))) throw new Error('FORBIDDEN_COLUMN');
    }
    const { rows: prevs } = await this.pg.query(
      `SELECT item_id, column_id, value FROM item_values WHERE item_id = ANY($1::uuid[]) AND column_id = ANY($2::uuid[])`,
      [itemIds, colIds]);
    const prevMap = new Map<string, unknown>(prevs.map((p) => [`${p.item_id}:${p.column_id}`, p.value]));

    const client = await this.pg.connect();
    const newVersions: number[] = [];
    try {
      await client.query('BEGIN');
      for (let idx = 0; idx < changes.length; idx++) {
        const c = changes[idx];
        await client.query(
          `INSERT INTO item_values (item_id, column_id, board_id, value)
           SELECT $1, $2, board_id, $3::jsonb FROM items WHERE id = $1
           ON CONFLICT (item_id, column_id) DO UPDATE SET value = EXCLUDED.value`,
          [c.itemId, c.columnId, JSON.stringify(c.value ?? null)],
        );
        const { rows } = await client.query(
          `UPDATE items SET version = version + 1 WHERE id = $1 AND deleted_at IS NULL RETURNING version`,
          [c.itemId],
        );
        newVersions[idx] = rows[0]?.version ?? 0;
      }
      await client.query(
        `INSERT INTO audit_logs (user_id, action, target, source)
         VALUES ($1, 'item.batch_update', $2, $3)`,
        [userId, `count:${changes.length}`, source],
      );
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; }
    finally { client.release(); }

    // commit 成功后：触发 automation + WS 增量广播（与 updateCell 语义一致，fire-and-forget）
    changes.forEach((c, idx) => {
      const col = colMap.get(c.columnId);
      if (!col) return;
      const boardId = col.board_id;
      const prev = prevMap.get(`${c.itemId}:${c.columnId}`) ?? null;
      if (col.type === 'status') {
        void this.automation.emit(boardId, c.itemId, { type: 'status_changed', field: col.name, to: c.value, from: prev }, userId);
      } else if (col.type === 'people') {
        void this.notifyAssignees(boardId, c.itemId, col.name, prev, c.value, userId);
        void this.automation.emit(boardId, c.itemId, { type: 'assignee_changed', field: col.name, to: c.value, from: prev }, userId);
      } else {
        void this.automation.emit(boardId, c.itemId, { type: 'field_changed', field: col.name, to: c.value, from: prev }, userId);
      }
      this.ws.broadcastItemChange(boardId, {
        type: 'item.update', itemId: c.itemId, field: c.columnId, value: c.value,
        version: newVersions[idx], userId,
      });
    });
    return { updated: changes.length };
  }
}
