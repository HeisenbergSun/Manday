/**
 * Boards 服务 — Board/Group/Column CRUD + 可见性过滤 + 回收站
 */
import { Injectable, Controller, Get, Post, Patch, Put, Delete, Body, Param, Req, Module, ForbiddenException, BadRequestException, NotFoundException } from '@nestjs/common';
import { Pool } from 'pg';
import { can, canEditStructure, BoardRole } from './acl';
import { applyViewPermission } from '../items/items.service';
import { injectFormulaValues, validateFormula, FormulaRow } from '../formula';
import { injectMirrorValues } from '../mirror';

/** 可见性过滤 SQL：Board 权限 > 部门 > 全员（P0 规则，权限治理用） */
const VISIBLE_WHERE = `
  (b.visibility = 'company'
   OR b.visibility = 'department' AND b.department_id IN (
     SELECT department_id FROM user_departments WHERE user_id = $1)
   OR b.owner_id = $1
   OR EXISTS (SELECT 1 FROM board_permissions bp
              WHERE bp.board_id = b.id AND bp.subject_type = 'user' AND bp.subject_id = $1)
   OR EXISTS (SELECT 1 FROM board_permissions bp
              JOIN user_departments ud ON ud.department_id = bp.subject_id AND bp.subject_type = 'department'
              WHERE bp.board_id = b.id AND ud.user_id = $1))`;

@Injectable()
export class BoardsService {
  constructor(private pg: Pool) {}

  /** 我能看到的 Board 列表（含我在其中的角色，供前端灰控件） */
  async listForUser(userId: string) {
    const { rows } = await this.pg.query(
      `SELECT b.*, bp.role AS my_role, d.name AS department_name
       FROM boards b
       LEFT JOIN departments d ON d.id = b.department_id
       LEFT JOIN board_permissions bp ON bp.board_id = b.id AND bp.subject_type = 'user' AND bp.subject_id = $1
       WHERE b.is_archived = false AND ${VISIBLE_WHERE}
       ORDER BY b.position ASC, b.created_at DESC`,
      [userId],
    );
    return rows;
  }

  /** Board 级角色解析（与 items.controller.resolveRoleForItem 同一规则）——公开给 AI 写工具复用 */
  async resolveRole(boardId: string, userId: string): Promise<BoardRole | null> {
    const { rows: br } = await this.pg.query(
      `SELECT b.owner_id, b.visibility, bp.role,
              EXISTS (SELECT 1 FROM user_departments ud WHERE ud.user_id = $2
                      AND ud.department_id = b.department_id) AS in_dept
       FROM boards b
       LEFT JOIN board_permissions bp ON bp.board_id = b.id AND bp.subject_type = 'user' AND bp.subject_id = $2
       WHERE b.id = $1`, [boardId, userId]);
    if (!br.length) return null;
    const r = br[0];
    return (r.role ?? (r.owner_id === userId ? 'owner'
      : (r.visibility === 'company' || (r.visibility === 'department' && r.in_dept)) ? 'editor' : 'viewer')) as BoardRole;
  }

  /** Board 详情（条目 + 动态列 + 分组，一次性返回，前端冷启动/冲突重载用） */
  async detail(boardId: string, userId: string) {
    const userRole = await this.resolveRole(boardId, userId);
    if (!can(userRole, 'read')) throw new Error('FORBIDDEN');
    const { rows: b } = await this.pg.query(
      `SELECT * FROM boards WHERE id = $1 AND is_archived = false`, [boardId]);
    if (!b.length) throw new Error('NOT_FOUND');
    // 性能：board/columns/groups/items/childItems 互不依赖，并行查询（Neon 每次往返 ~50-150ms，串行 5 次白等）
    const [{ rows: columns }, { rows: groups }, { rows: items }, { rows: childItems }] = await Promise.all([
      this.pg.query(`SELECT * FROM board_columns WHERE board_id = $1 ORDER BY position`, [boardId]),
      this.pg.query(`SELECT id, name, position, color FROM board_groups WHERE board_id = $1 ORDER BY position`, [boardId]),
      this.pg.query(
        `SELECT i.id, i.group_id, i.name, i.position, i.version,
              coalesce(jsonb_object_agg(iv.column_id, iv.value #>> '{}') FILTER (WHERE iv.column_id IS NOT NULL), '{}'::jsonb) AS values
       FROM items i
       LEFT JOIN item_values iv ON iv.item_id = i.id
       WHERE i.board_id = $1 AND i.deleted_at IS NULL AND i.parent_item_id IS NULL
       GROUP BY i.id ORDER BY i.position`, [boardId]),
      this.pg.query(
        `SELECT i.id, i.parent_item_id, i.done,
              coalesce(jsonb_object_agg(iv.column_id, iv.value #>> '{}') FILTER (WHERE iv.column_id IS NOT NULL), '{}'::jsonb) AS values
       FROM items i
       LEFT JOIN item_values iv ON iv.item_id = i.id
       WHERE i.board_id = $1 AND i.deleted_at IS NULL AND i.parent_item_id IS NOT NULL
       GROUP BY i.id`, [boardId]),
    ]);
    const itemRows = items.map((r) => ({ ...r, values: r.values ?? {} }));
    // P2-3：Formula 列读取时注入计算值（含 SUM/COUNT 聚合子条目）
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
    // P2-4：Mirror 列读取时注入源条目名 + 状态（含权限过滤）
    await injectMirrorValues(this.pg, columns, itemRows, userId);
    // P1-2：受限列（viewPermission=owner）对非 owner 剓值、标记 restricted
    const filtered = applyViewPermission(columns, itemRows, userRole);
    return { board: b[0], columns: filtered.columns, groups, items: filtered.items, myRole: userRole };
  }

  async create(userId: string, dto: { name: string; departmentId?: string; visibility?: string }) {
    const { rows } = await this.pg.query(
      `INSERT INTO boards (name, department_id, visibility, owner_id)
       VALUES ($1,$2,COALESCE($3,'department'),$4) RETURNING *`,
      [dto.name, dto.departmentId, dto.visibility, userId],
    );
    const board = rows[0];
    // 默认三组 + Owner 权限
    await this.pg.query(
      `INSERT INTO board_groups (board_id, name, position) VALUES ($1,'待办',1),($1,'进行中',2),($1,'已完成',3)`,
      [board.id],
    );
    await this.pg.query(
      `INSERT INTO board_permissions (board_id, subject_type, subject_id, role)
       VALUES ($1,'user',$2,'owner') ON CONFLICT DO NOTHING`,
      [board.id, userId],
    );
    return board;
  }

  /** 重命名 board（仅 owner） */
  async renameBoard(boardId: string, userId: string, name: string) {
    const role = await this.resolveRole(boardId, userId);
    if (role !== 'owner') throw new ForbiddenException('OWNER_ONLY_RENAME');
    await this.pg.query(`UPDATE boards SET name=$1 WHERE id=$2`, [name.trim(), boardId]);
    return { ok: true };
  }

  /** 复制整个 board：列 + 分组 + 条目（含子条目）+ 列值 */
  async duplicateBoard(boardId: string, userId: string) {
    const role = await this.resolveRole(boardId, userId);
    if (!can(role, 'read')) throw new ForbiddenException('NO_BOARD_READ');
    const src = (await this.pg.query(`SELECT * FROM boards WHERE id=$1 AND is_archived=false`, [boardId])).rows[0];
    if (!src) throw new Error('NOT_FOUND');
    const client = await this.pg.connect();
    try {
      await client.query('BEGIN');
      const nb = await client.query(
        `INSERT INTO boards (name, description, visibility, owner_id) VALUES ($1,$2,$3,$4) RETURNING id`,
        [`${src.name}（副本）`, src.description, src.visibility, userId]);
      const nid = nb.rows[0].id;
      await client.query(
        `INSERT INTO board_permissions (board_id, subject_type, subject_id, role) VALUES ($1,'user',$2,'owner')`,
        [nid, userId]);
      // 列
      const colMap: Record<string, string> = {};
      const cols = (await client.query(`SELECT * FROM board_columns WHERE board_id=$1 ORDER BY position`, [boardId])).rows;
      for (const c of cols) {
        const r = await client.query(
          `INSERT INTO board_columns (board_id, type, name, settings, position) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [nid, c.type, c.name, c.settings, c.position]);
        colMap[c.id] = r.rows[0].id;
      }
      // 分组
      const groupMap: Record<string, string> = {};
      const groups = (await client.query(`SELECT * FROM board_groups WHERE board_id=$1 ORDER BY position`, [boardId])).rows;
      for (const g of groups) {
        const r = await client.query(
          `INSERT INTO board_groups (board_id, name, color, position) VALUES ($1,$2,$3,$4) RETURNING id`,
          [nid, g.name, g.color, g.position]);
        groupMap[g.id] = r.rows[0].id;
      }
      // 条目（顶层 + 子条目），记录映射
      const itemMap: Record<string, string> = {};
      const tops = (await client.query(`SELECT * FROM items WHERE board_id=$1 AND deleted_at IS NULL AND parent_item_id IS NULL ORDER BY position`, [boardId])).rows;
      for (const it of tops) {
        const r = await client.query(
          `INSERT INTO items (board_id, group_id, name, position, created_by, version) VALUES ($1,$2,$3,$4,$5,1) RETURNING id`,
          [nid, it.group_id ? groupMap[it.group_id] ?? null : null, it.name, it.position, userId]);
        itemMap[it.id] = r.rows[0].id;
      }
      const children = (await client.query(`SELECT * FROM items WHERE board_id=$1 AND deleted_at IS NULL AND parent_item_id IS NOT NULL`, [boardId])).rows;
      for (const ch of children) {
        if (!itemMap[ch.parent_item_id]) continue;
        const r = await client.query(
          `INSERT INTO items (board_id, group_id, name, position, created_by, version, parent_item_id) VALUES ($1,NULL,$2,$3,$4,1,$5) RETURNING id`,
          [nid, ch.name, ch.position, userId, itemMap[ch.parent_item_id]]);
        itemMap[ch.id] = r.rows[0].id;
      }
      // 列值
      for (const [oid, nid2] of Object.entries(itemMap)) {
        const vals = (await client.query(`SELECT * FROM item_values WHERE item_id=$1`, [oid])).rows;
        for (const v of vals) {
          if (!colMap[v.column_id]) continue;
          await client.query(
            `INSERT INTO item_values (item_id, column_id, board_id, value) VALUES ($1,$2,$3,$4::jsonb)`,
            [nid2, colMap[v.column_id], nid, JSON.stringify(v.value)]);
        }
      }
      await client.query('COMMIT');
      return { id: nid, name: `${src.name}（副本）` };
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }

  /** 删除 board（仅 owner，硬删，级联清条目/列/分组） */
  async deleteBoard(boardId: string, userId: string) {
    const role = await this.resolveRole(boardId, userId);
    if (role !== 'owner') throw new ForbiddenException('OWNER_ONLY');
    await this.pg.query(`DELETE FROM boards WHERE id=$1`, [boardId]);
    await this.pg.query(
      `INSERT INTO audit_logs (user_id, action, target, source) VALUES ($1,'board.delete',$2,'ui')`,
      [userId, boardId]);
    return { ok: true };
  }

  /** 工作区 board 拖拽排序：批量更新 position */
  async reorderBoards(userId: string, order: string[]) {
    for (let i = 0; i < order.length; i++) {
      await this.pg.query(`UPDATE boards SET position=$1 WHERE id=$2`, [i, order[i]]);
    }
    return { ok: true };
  }

  /** 工作区统一排序：board + dashboard 共享 position 空间，实现混排拖动 */
  async reorderWorkspace(userId: string, items: { type: string; id: string }[]) {
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.type === 'board') await this.pg.query(`UPDATE boards SET position=$1 WHERE id=$2`, [i, it.id]);
      else if (it.type === 'dashboard') await this.pg.query(`UPDATE dashboards SET position=$1 WHERE id=$2`, [i, it.id]);
    }
    return { ok: true };
  }

  /** 回收站（P0 刚需）：列出已删除条目，支持恢复 */
  async recycleBin(boardId: string, userId: string) {
    const userRole = await this.resolveRole(boardId, userId);
    if (!can(userRole, 'read')) throw new Error('FORBIDDEN');
    const { rows } = await this.pg.query(
      `SELECT id, name, deleted_at FROM items
       WHERE board_id = $1 AND deleted_at IS NOT NULL ORDER BY deleted_at DESC`,
      [boardId],
    );
    return rows;
  }

  async restore(itemIds: string[], userId: string) {
    const bid = (await this.pg.query(`SELECT board_id FROM items WHERE id = $1`, [itemIds[0]])).rows[0]?.board_id;
    const userRole = bid ? await this.resolveRole(bid, userId) : null;
    if (!can(userRole, 'edit')) throw new Error('FORBIDDEN');
    await this.pg.query(`UPDATE items SET deleted_at = NULL WHERE id = ANY($1::uuid[])`, [itemIds]);
    await this.pg.query(
      `INSERT INTO audit_logs (user_id, action, target, source)
       VALUES ($1,'item.restore',$2,'ui')`,
      [userId, `items:${itemIds.length}`],
    );
    return { restored: itemIds.length };
  }

  /** —— 列管理 ——（加列对 editor 及以上开放；删/改列仍仅 owner） */
  async addColumn(boardId: string, userId: string, dto: { name: string; type: string; settings?: any }) {
    const userRole = await this.resolveRole(boardId, userId);
    if (!can(userRole, 'edit')) throw new ForbiddenException('NO_ADD_COLUMN');
    if (!['text', 'status', 'people', 'date', 'number', 'checkbox', 'dropdown', 'formula', 'mirror', 'dependency', 'attachment', 'rating', 'tags', 'longtext'].includes(dto.type)) throw new BadRequestException('BAD_TYPE');
    if (dto.type === 'formula' && !(typeof dto.settings?.formula === 'string' && dto.settings.formula.trim())) throw new BadRequestException('BAD_FORMULA');
    if (dto.type === 'formula') {
      // 语法预检（引用值缺失不算错）
      if (!validateFormula(dto.settings.formula)) throw new BadRequestException('BAD_FORMULA');
    }
    if (dto.type === 'mirror') {
      if (!dto.settings?.connectBoardId) throw new BadRequestException('BAD_MIRROR'); // 需指定连接的看板
      const srcRole = await this.resolveRole(String(dto.settings.connectBoardId), userId);
      if (!can(srcRole, 'read')) throw new ForbiddenException('NO_CONNECT_READ');
    }
    const settings = dto.settings ?? (dto.type === 'status'
      ? { labels: [{ label: '待办', color: '#8a90a3' }, { label: '进行中', color: '#579bfc' }, { label: '已完成', color: '#00c875' }], doneLabels: ['已完成'] }
      : {});
    const pos = (await this.pg.query(`SELECT COALESCE(MAX(position),0)+1 AS p FROM board_columns WHERE board_id = $1`, [boardId])).rows[0].p;
    const { rows } = await this.pg.query(
      `INSERT INTO board_columns (board_id, type, name, settings, position) VALUES ($1,$2,$3,$4::jsonb,$5) RETURNING *`,
      [boardId, dto.type, dto.name, JSON.stringify(settings), pos]);
    await this.pg.query(`INSERT INTO audit_logs (user_id, action, target, source) VALUES ($1,'column.create',$2,'ui')`, [userId, dto.name]);
    if (dto.type === 'mirror' && dto.settings?.connectBoardId) {
      await this.pg.query(
        `INSERT INTO board_connects (board_id, column_id, connected_board_id, created_by) VALUES ($1,$2,$3,$4) ON CONFLICT (column_id) DO NOTHING`,
        [boardId, rows[0].id, String(dto.settings.connectBoardId), userId]);
    }
    return rows[0];
  }

  /** 列拖拽换序：批量更新 board_columns.position（name 列不在列里，固定首列） */
  async reorderColumns(boardId: string, userId: string, order: string[]) {
    const userRole = await this.resolveRole(boardId, userId);
    if (!canEditStructure(userRole)) throw new ForbiddenException('OWNER_ONLY');
    for (let i = 0; i < order.length; i++) {
      await this.pg.query(`UPDATE board_columns SET position=$1 WHERE id=$2 AND board_id=$3`, [i * 1000, order[i], boardId]);
    }
    return { ok: true };
  }

  async renameColumn(boardId: string, colId: string, userId: string, dto: { name?: string; type?: string; settings?: any }) {
    const userRole = await this.resolveRole(boardId, userId);
    if (!canEditStructure(userRole)) throw new ForbiddenException('OWNER_ONLY');
    // P1-2 列权限互斥：限制查看与限制编辑不能同时生效（否则没人能编辑）
    if (dto.settings) {
      const s = { ...dto.settings };
      if (s.editable === 'owner') { s.editPermission = 'owner'; delete s.editable; } // 旧字段归一化
      const editLocked = s.editPermission === 'owner';
      const viewLocked = s.viewPermission === 'owner';
      if (editLocked && viewLocked) throw new ForbiddenException('EDIT_VIEW_EXCLUSIVE');
      dto = { ...dto, settings: s };
    }
    // 列类型变更校验
    if (dto.type && !['text', 'status', 'people', 'date', 'number', 'checkbox', 'dropdown', 'formula', 'mirror', 'dependency', 'attachment', 'rating', 'tags', 'longtext'].includes(dto.type)) throw new BadRequestException('BAD_TYPE');
    if (dto.type === 'formula' && dto.settings?.formula !== undefined) {
      if (typeof dto.settings.formula !== 'string' || !dto.settings.formula.trim()) throw new BadRequestException('BAD_FORMULA');
      if (!validateFormula(dto.settings.formula)) throw new BadRequestException('BAD_FORMULA');
    }
    const { rows } = await this.pg.query(
      `UPDATE board_columns SET
         name = COALESCE($3, name),
         type = COALESCE($4, type),
         settings = COALESCE($5::jsonb, settings)
       WHERE id = $2 AND board_id = $1 RETURNING *`,
      [boardId, colId, dto.name ?? null, dto.type ?? null, dto.settings ? JSON.stringify(dto.settings) : null]);
    if (!rows.length) throw new NotFoundException('NOT_FOUND');
    return rows[0];
  }

  async duplicateColumn(boardId: string, colId: string, userId: string) {
    const userRole = await this.resolveRole(boardId, userId);
    if (!canEditStructure(userRole)) throw new ForbiddenException('OWNER_ONLY');
    const col = (await this.pg.query(`SELECT * FROM board_columns WHERE id = $1 AND board_id = $2`, [colId, boardId])).rows[0];
    if (!col) throw new Error('NOT_FOUND');
    const maxPos = (await this.pg.query(`SELECT COALESCE(MAX(position), 0) AS m FROM board_columns WHERE board_id = $1`, [boardId])).rows[0].m;
    const newCol = (await this.pg.query(
      `INSERT INTO board_columns (board_id, type, name, settings, position) VALUES ($1, $2, $3, $4::jsonb, $5) RETURNING *`,
      [boardId, col.type, col.name + ' (副本)', JSON.stringify(col.settings ?? {}), maxPos + 100],
    )).rows[0];
    // 复制列值
    await this.pg.query(
      `INSERT INTO item_values (item_id, column_id, board_id, value)
       SELECT iv.item_id, $2, iv.board_id, iv.value FROM item_values iv WHERE iv.column_id = $1`,
      [colId, newCol.id],
    );
    return newCol;
  }

  async deleteColumn(boardId: string, colId: string, userId: string) {
    const userRole = await this.resolveRole(boardId, userId);
    if (!canEditStructure(userRole)) throw new ForbiddenException('OWNER_ONLY');
    await this.pg.query(`DELETE FROM item_values WHERE column_id = $1`, [colId]);
    await this.pg.query(`DELETE FROM board_columns WHERE id = $1 AND board_id = $2`, [colId, boardId]);
    await this.pg.query(`INSERT INTO audit_logs (user_id, action, target, source) VALUES ($1,'column.delete',$2,'ui')`, [userId, colId]);
    return { deleted: true };
  }

  /** —— 分组管理 ——（P1-1：结构操作仅 owner） */
  async addGroup(boardId: string, userId: string, dto: { name: string }) {
    const userRole = await this.resolveRole(boardId, userId);
    if (!canEditStructure(userRole)) throw new ForbiddenException('OWNER_ONLY');
    const pos = (await this.pg.query(`SELECT COALESCE(MAX(position),0)+1 AS p FROM board_groups WHERE board_id = $1`, [boardId])).rows[0].p;
    const { rows } = await this.pg.query(
      `INSERT INTO board_groups (board_id, name, position) VALUES ($1,$2,$3) RETURNING *`,
      [boardId, dto.name, pos]);
    return rows[0];
  }

  async renameGroup(boardId: string, gid: string, userId: string, dto: { name?: string; color?: string }) {
    const userRole = await this.resolveRole(boardId, userId);
    if (!canEditStructure(userRole)) throw new ForbiddenException('OWNER_ONLY');
    const { rows } = await this.pg.query(
      `UPDATE board_groups SET name = COALESCE($3, name), color = COALESCE($4, color)
       WHERE id = $2 AND board_id = $1 RETURNING *`,
      [boardId, gid, dto.name ?? null, dto.color ?? null]);
    if (!rows.length) throw new NotFoundException('NOT_FOUND');
    return rows[0];
  }

  async deleteGroup(boardId: string, gid: string, userId: string) {
    const userRole = await this.resolveRole(boardId, userId);
    if (!canEditStructure(userRole)) throw new ForbiddenException('OWNER_ONLY');
    await this.pg.query(`UPDATE items SET group_id = NULL WHERE group_id = $1`, [gid]);
    await this.pg.query(`DELETE FROM board_groups WHERE id = $1 AND board_id = $2`, [gid, boardId]);
    return { deleted: true };
  }

  async duplicateGroup(boardId: string, gid: string, userId: string) {
    const userRole = await this.resolveRole(boardId, userId);
    if (!canEditStructure(userRole)) throw new ForbiddenException('OWNER_ONLY');
    const grp = (await this.pg.query(`SELECT * FROM board_groups WHERE id = $1 AND board_id = $2`, [gid, boardId])).rows[0];
    if (!grp) throw new Error('NOT_FOUND');
    const pos = (await this.pg.query(`SELECT COALESCE(MAX(position),0)+1 AS p FROM board_groups WHERE board_id = $1`, [boardId])).rows[0].p;
    const newGrp = (await this.pg.query(
      `INSERT INTO board_groups (board_id, name, color, position) VALUES ($1,$2,$3,$4) RETURNING *`,
      [boardId, grp.name + ' (副本)', grp.color, pos])).rows[0];
    // 复制分组内的条目
    const items = (await this.pg.query(`SELECT * FROM items WHERE group_id = $1 AND board_id = $2 ORDER BY position`, [gid, boardId])).rows;
    for (const it of items) {
      const newItem = (await this.pg.query(
        `INSERT INTO items (board_id, group_id, name, position) VALUES ($1,$2,$3,$4) RETURNING *`,
        [boardId, newGrp.id, it.name, it.position])).rows[0];
      // 复制条目值
      const vals = (await this.pg.query(`SELECT * FROM item_values WHERE item_id = $1`, [it.id])).rows;
      for (const v of vals) {
        await this.pg.query(
          `INSERT INTO item_values (item_id, column_id, board_id, value) VALUES ($1,$2,$3,$4::jsonb)`,
          [newItem.id, v.column_id, boardId, JSON.stringify(v.value ?? null)]);
      }
    }
    return newGrp;
  }

  /** —— 成员与权限 —— */
  /** Board 成员列表：owner + 显式授权的用户，带姓名邮箱 */
  async listMembers(boardId: string, userId: string) {
    const userRole = await this.resolveRole(boardId, userId);
    if (!can(userRole, 'read')) throw new Error('FORBIDDEN');
    const owner = (await this.pg.query(`SELECT owner_id FROM boards WHERE id = $1`, [boardId])).rows[0]?.owner_id;
    const { rows } = await this.pg.query(
      `SELECT u.id, u.name, u.email, u.avatar_url,
              CASE WHEN u.id = $2 THEN 'owner' ELSE bp.role END AS role,
              (u.id = $2) AS is_owner
       FROM board_permissions bp
       JOIN users u ON u.id = bp.subject_id
       WHERE bp.board_id = $1 AND bp.subject_type = 'user'
       ORDER BY (u.id = $2) DESC, u.name`,
      [boardId, owner]);
    const ownerRow = owner
      ? (await this.pg.query(`SELECT id, name, email, avatar_url FROM users WHERE id = $1`, [owner])).rows[0]
      : null;
    const ids = new Set(rows.map((r) => r.id));
    const list = ownerRow && !ids.has(ownerRow.id)
      ? [{ ...ownerRow, role: 'owner', is_owner: true }, ...rows]
      : rows;
    return list;
  }

  /** 添加成员（已有则改角色） */
  async addMember(boardId: string, userId: string, dto: { userId: string; role: string }) {
    const userRole = await this.resolveRole(boardId, userId);
    if (!can(userRole, 'edit')) throw new Error('FORBIDDEN');
    if (!['owner', 'editor', 'viewer', 'guest'].includes(dto.role)) throw new Error('BAD_ROLE');
    const u = (await this.pg.query(`SELECT id, name, email FROM users WHERE id = $1`, [dto.userId])).rows[0];
    if (!u) throw new Error('USER_NOT_FOUND');
    const owner = (await this.pg.query(`SELECT owner_id FROM boards WHERE id = $1`, [boardId])).rows[0]?.owner_id;
    if (dto.userId === owner) throw new Error('OWNER_ALREADY');
    await this.pg.query(
      `INSERT INTO board_permissions (board_id, subject_type, subject_id, role)
       VALUES ($1,'user',$2,$3)
       ON CONFLICT (board_id, subject_type, subject_id) DO UPDATE SET role = EXCLUDED.role`,
      [boardId, dto.userId, dto.role]);
    return { ...u, role: dto.role, is_owner: false };
  }

  /** 移除成员 */
  async removeMember(boardId: string, targetUserId: string, userId: string) {
    const userRole = await this.resolveRole(boardId, userId);
    if (!can(userRole, 'edit')) throw new Error('FORBIDDEN');
    const owner = (await this.pg.query(`SELECT owner_id FROM boards WHERE id = $1`, [boardId])).rows[0]?.owner_id;
    if (targetUserId === owner) throw new Error('CANNOT_REMOVE_OWNER');
    await this.pg.query(
      `DELETE FROM board_permissions WHERE board_id = $1 AND subject_type = 'user' AND subject_id = $2`,
      [boardId, targetUserId]);
    return { removed: true };
  }

  /** 可选成员列表（全公司用户） */
  /** ===== 视图（P1-3）===== */
  private async requireRole(boardId: string, userId: string, need: 'read' | 'edit' | 'owner') {
    const role = await this.resolveRole(boardId, userId);
    if (!role) throw new ForbiddenException('NO_BOARD_ACCESS');
    if (need === 'read' && !can(role, 'read')) throw new ForbiddenException('NO_BOARD_ACCESS');
    if (need === 'edit' && !can(role, 'edit')) throw new ForbiddenException('EDITOR_OR_ABOVE');
    if (need === 'owner' && role !== 'owner') throw new ForbiddenException('OWNER_ONLY');
    return role;
  }

  async listViews(boardId: string, userId: string) {
    await this.requireRole(boardId, userId, 'read');
    const { rows } = await this.pg.query(
      `SELECT v.*, u.name AS locked_by_name
       FROM board_views v LEFT JOIN users u ON u.id = v.locked_by
       WHERE v.board_id = $1 ORDER BY v.position NULLS LAST, v.created_at`, [boardId]);
    return rows;
  }

  async createView(boardId: string, userId: string, dto: { name: string; viewType?: string; config?: any }) {
    await this.requireRole(boardId, userId, 'edit');
    try {
      const { rows } = await this.pg.query(
        `INSERT INTO board_views (board_id, name, view_type, config, created_by)
         VALUES ($1, $2, $3, $4::jsonb, $5) RETURNING *`,
        [boardId, dto.name, dto.viewType ?? 'table', JSON.stringify(dto.config ?? {}), userId]);
      return rows[0];
    } catch (e: any) {
      if (String(e?.code) === '23505') throw new ForbiddenException('VIEW_NAME_EXISTS');
      throw e;
    }
  }

  async updateView(boardId: string, viewId: string, userId: string, dto: { name?: string; viewType?: string; config?: any }) {
    await this.requireRole(boardId, userId, 'edit');
    const { rows } = await this.pg.query(`SELECT * FROM board_views WHERE id = $1 AND board_id = $2`, [viewId, boardId]);
    if (!rows.length) throw new ForbiddenException('VIEW_NOT_FOUND');
    if (rows[0].locked) await this.requireRole(boardId, userId, 'owner'); // 锁定视图仅 owner 可改
    const cur = rows[0];
    const { rows: out } = await this.pg.query(
      `UPDATE board_views SET name = $3, view_type = $4, config = $5::jsonb
       WHERE id = $1 AND board_id = $2 RETURNING *`,
      [viewId, boardId, dto.name ?? cur.name, dto.viewType ?? cur.view_type, JSON.stringify(dto.config ?? cur.config)]);
    return out[0];
  }

  async deleteView(boardId: string, viewId: string, userId: string) {
    await this.requireRole(boardId, userId, 'edit');
    const { rows } = await this.pg.query(`SELECT locked FROM board_views WHERE id = $1 AND board_id = $2`, [viewId, boardId]);
    if (!rows.length) throw new ForbiddenException('VIEW_NOT_FOUND');
    if (rows[0].locked) await this.requireRole(boardId, userId, 'owner');
    await this.pg.query(`DELETE FROM board_views WHERE id = $1`, [viewId]);
    return { deleted: true };
  }

  async setViewLock(boardId: string, viewId: string, userId: string, locked: boolean) {
    await this.requireRole(boardId, userId, 'owner');
    const { rows } = await this.pg.query(
      `UPDATE board_views SET locked = $3, locked_by = $4 WHERE id = $1 AND board_id = $2 RETURNING *`,
      [viewId, boardId, locked, locked ? userId : null]);
    if (!rows.length) throw new ForbiddenException('VIEW_NOT_FOUND');
    return rows[0];
  }

  /** ===== 用户偏好（P1-4：每 board 每用户独立）===== */
  async getPrefs(boardId: string, userId: string) {
    await this.requireRole(boardId, userId, 'read');
    const { rows } = await this.pg.query(
      `SELECT * FROM user_board_prefs WHERE user_id = $1 AND board_id = $2`, [userId, boardId]);
    return rows[0] ?? { default_view: 'table', view_id: null, prefs: {} };
  }

  async putPrefs(boardId: string, userId: string, dto: { defaultView?: string; viewId?: string | null; prefs?: any }) {
    await this.requireRole(boardId, userId, 'read');
    const { rows } = await this.pg.query(
      `INSERT INTO user_board_prefs (user_id, board_id, default_view, view_id, prefs, updated_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, now())
       ON CONFLICT (user_id, board_id) DO UPDATE
       SET default_view = COALESCE($3, user_board_prefs.default_view),
           view_id = COALESCE($4, user_board_prefs.view_id),
           prefs = COALESCE($5::jsonb, user_board_prefs.prefs),
           updated_at = now()
       RETURNING *`,
      [userId, boardId, dto.defaultView ?? null, dto.viewId ?? null, dto.prefs ? JSON.stringify(dto.prefs) : null]);
    return rows[0];
  }

  async listUsers() {
    const { rows } = await this.pg.query(
      `SELECT id, name, email FROM users WHERE status = 'active' ORDER BY name LIMIT 200`);
    return rows;
  }

  /** 当前用户档案（头像 + 主部门） */
  async getMe(userId: string) {
    const { rows } = await this.pg.query(
      `SELECT u.id, u.name, u.email, u.avatar_url, d.name AS department
       FROM users u
       LEFT JOIN user_departments ud ON ud.user_id = u.id AND ud.is_primary = true
       LEFT JOIN departments d ON d.id = ud.department_id
       WHERE u.id = $1`, [userId]);
    return rows[0] ?? null;
  }

  /** 归档 board（仅 owner） */
  async archiveBoard(boardId: string, userId: string) {
    const role = await this.resolveRole(boardId, userId);
    if (role !== 'owner') throw new ForbiddenException('OWNER_ONLY_ARCHIVE');
    await this.pg.query(`UPDATE boards SET is_archived = true WHERE id = $1`, [boardId]);
    return { ok: true };
  }

  /** 取消归档 board（仅 owner） */
  async unarchiveBoard(boardId: string, userId: string) {
    const role = await this.resolveRole(boardId, userId);
    if (role !== 'owner') throw new ForbiddenException('OWNER_ONLY_ARCHIVE');
    await this.pg.query(`UPDATE boards SET is_archived = false WHERE id = $1`, [boardId]);
    return { ok: true };
  }

  /** 已归档 board 列表（仅本人可见范围） */
  async listArchived(userId: string) {
    const { rows } = await this.pg.query(
      `SELECT b.*, bp.role AS my_role, d.name AS department_name
       FROM boards b
       LEFT JOIN departments d ON d.id = b.department_id
       LEFT JOIN board_permissions bp ON bp.board_id = b.id AND bp.subject_type = 'user' AND bp.subject_id = $1
       WHERE b.is_archived = true AND ${VISIBLE_WHERE}
       ORDER BY b.created_at DESC`, [userId]);
    return rows;
  }

  /** 全局回收站：跨所有可见 board 的已删条目（供右上角人员弹窗使用） */
  async listGlobalTrash(userId: string) {
    const { rows } = await this.pg.query(
      `SELECT i.id, i.name, i.board_id, i.deleted_at, b.name AS board_name
       FROM items i
       JOIN boards b ON b.id = i.board_id
       WHERE i.deleted_at IS NOT NULL AND b.is_archived = false AND ${VISIBLE_WHERE}
       ORDER BY i.deleted_at DESC
       LIMIT 200`, [userId]);
    return rows;
  }

  // ---- 工作区自定义分组（用户级 Board 文件夹）----

  /** 我的分组列表（含每个分组的 board id + dashboard id） */
  async listFolders(userId: string) {
    const { rows: folders } = await this.pg.query(
      `SELECT f.id, f.name, f.position FROM board_folders f WHERE f.user_id = $1 ORDER BY f.position, f.created_at`, [userId]);
    const { rows: boardItems } = await this.pg.query(
      `SELECT bfi.folder_id, bfi.board_id FROM board_folder_items bfi JOIN board_folders f ON f.id = bfi.folder_id WHERE f.user_id = $1 ORDER BY bfi.position`, [userId]);
    const { rows: dashItems } = await this.pg.query(
      `SELECT dfi.folder_id, dfi.dashboard_id FROM dashboard_folder_items dfi JOIN board_folders f ON f.id = dfi.folder_id WHERE f.user_id = $1 ORDER BY dfi.position`, [userId]);
    const boardMap: Record<string, string[]> = {};
    for (const b of boardItems) (boardMap[b.folder_id] ??= []).push(b.board_id);
    const dashMap: Record<string, string[]> = {};
    for (const d of dashItems) (dashMap[d.folder_id] ??= []).push(d.dashboard_id);
    return folders.map((f) => ({ id: f.id, name: f.name, position: f.position, boardIds: boardMap[f.id] ?? [], dashboardIds: dashMap[f.id] ?? [] }));
  }

  async createFolder(userId: string, name: string) {
    const pos = (await this.pg.query(`SELECT COALESCE(MAX(position),0)+1 AS p FROM board_folders WHERE user_id = $1`, [userId])).rows[0].p;
    const { rows } = await this.pg.query(
      `INSERT INTO board_folders (user_id, name, position) VALUES ($1,$2,$3) RETURNING id, name, position`, [userId, name, pos]);
    return rows[0];
  }

  async renameFolder(userId: string, folderId: string, name: string) {
    await this.pg.query(`UPDATE board_folders SET name = $1 WHERE id = $2 AND user_id = $3`, [name, folderId, userId]);
    return { ok: true };
  }

  /** 分组拖拽排序：批量更新 position */
  async reorderFolders(userId: string, order: string[]) {
    for (let i = 0; i < order.length; i++) {
      await this.pg.query(`UPDATE board_folders SET position=$1 WHERE id=$2 AND user_id=$3`, [i, order[i], userId]);
    }
    return { ok: true };
  }

  async deleteFolder(userId: string, folderId: string) {
    await this.pg.query(`DELETE FROM board_folders WHERE id = $1 AND user_id = $2`, [folderId, userId]);
    return { ok: true };
  }

  async addBoardToFolder(userId: string, folderId: string, boardId: string) {
    const pos = (await this.pg.query(`SELECT COALESCE(MAX(position),0)+1 AS p FROM board_folder_items WHERE folder_id = $1`, [folderId])).rows[0].p;
    await this.pg.query(
      `INSERT INTO board_folder_items (folder_id, board_id, position) VALUES ($1,$2,$3)
       ON CONFLICT (folder_id, board_id) DO NOTHING`, [folderId, boardId, pos]);
    return { ok: true };
  }

  async removeBoardFromFolder(userId: string, folderId: string, boardId: string) {
    await this.pg.query(`DELETE FROM board_folder_items WHERE folder_id = $1 AND board_id = $2`, [folderId, boardId]);
    return { ok: true };
  }

  async addDashboardToFolder(userId: string, folderId: string, dashboardId: string) {
    const pos = (await this.pg.query(`SELECT COALESCE(MAX(position),0)+1 AS p FROM dashboard_folder_items WHERE folder_id = $1`, [folderId])).rows[0].p;
    await this.pg.query(
      `INSERT INTO dashboard_folder_items (folder_id, dashboard_id, position) VALUES ($1,$2,$3)
       ON CONFLICT (folder_id, dashboard_id) DO NOTHING`, [folderId, dashboardId, pos]);
    return { ok: true };
  }

  async removeDashboardFromFolder(userId: string, folderId: string, dashboardId: string) {
    await this.pg.query(`DELETE FROM dashboard_folder_items WHERE folder_id = $1 AND dashboard_id = $2`, [folderId, dashboardId]);
    return { ok: true };
  }
}

@Controller('users')
export class UsersController {
  constructor(private svc: BoardsService) {}
  @Get('me') me(@Req() req) { return this.svc.getMe(req.user.id); }
  @Get() list(@Req() req) { return this.svc.listUsers(); }
}

@Controller('board-folders')
export class BoardFoldersController {
  constructor(private svc: BoardsService) {}
  @Get() list(@Req() req) { return this.svc.listFolders(req.user.id); }
  @Post() create(@Req() req, @Body() b: { name: string }) { return this.svc.createFolder(req.user.id, b.name); }
  @Post('reorder') reorder(@Req() req, @Body() b: { order: string[] }) { return this.svc.reorderFolders(req.user.id, b.order ?? []); }
  @Patch(':id') rename(@Req() req, @Param('id') id: string, @Body() b: { name: string }) { return this.svc.renameFolder(req.user.id, id, b.name); }
  @Delete(':id') remove(@Req() req, @Param('id') id: string) { return this.svc.deleteFolder(req.user.id, id); }
  @Post(':id/boards') addBoard(@Req() req, @Param('id') id: string, @Body() b: { boardId: string }) { return this.svc.addBoardToFolder(req.user.id, id, b.boardId); }
  @Delete(':id/boards/:boardId') removeBoard(@Req() req, @Param('id') id: string, @Param('boardId') boardId: string) { return this.svc.removeBoardFromFolder(req.user.id, id, boardId); }
  @Post(':id/dashboards') addDash(@Req() req, @Param('id') id: string, @Body() b: { dashboardId: string }) { return this.svc.addDashboardToFolder(req.user.id, id, b.dashboardId); }
  @Delete(':id/dashboards/:dashboardId') removeDash(@Req() req, @Param('id') id: string, @Param('dashboardId') dashboardId: string) { return this.svc.removeDashboardFromFolder(req.user.id, id, dashboardId); }
}

@Controller('boards')
export class BoardsController {
  constructor(private svc: BoardsService) {}
  @Get() list(@Req() req) { return this.svc.listForUser(req.user.id); }
  @Post() create(@Req() req, @Body() dto: any) { return this.svc.create(req.user.id, dto); }
  @Post('reorder') reorder(@Req() req, @Body() b: { order: string[] }) { return this.svc.reorderBoards(req.user.id, b.order ?? []); }
  @Post('workspace-reorder') workspaceReorder(@Req() req, @Body() b: { items: { type: string; id: string }[] }) { return this.svc.reorderWorkspace(req.user.id, b.items ?? []); }
  @Patch(':id') rename(@Req() req, @Param('id') id: string, @Body() b: { name: string }) { return this.svc.renameBoard(id, req.user.id, b.name); }
  @Post(':id/duplicate') duplicate(@Req() req, @Param('id') id: string) { return this.svc.duplicateBoard(id, req.user.id); }
  @Delete(':id') remove(@Req() req, @Param('id') id: string) { return this.svc.deleteBoard(id, req.user.id); }
  // 注意：以下静态段路由必须先于 @Get(':id') 声明，否则会被 :id 捕获
  @Get('archived') archived(@Req() req) { return this.svc.listArchived(req.user.id); }
  @Get('global-trash') globalTrash(@Req() req) { return this.svc.listGlobalTrash(req.user.id); }
  @Post(':id/archive') archive(@Req() req, @Param('id') id: string) { return this.svc.archiveBoard(id, req.user.id); }
  @Post(':id/unarchive') unarchive(@Req() req, @Param('id') id: string) { return this.svc.unarchiveBoard(id, req.user.id); }
  @Get(':id') detail(@Req() req, @Param('id') id: string) {
    return this.svc.detail(id, req.user.id);
  }
  @Post(':id/columns') addColumn(@Req() req, @Param('id') id: string, @Body() b: { name: string; type: string; settings?: any }) {
    return this.svc.addColumn(id, req.user.id, b);
  }
  @Post(':id/columns/reorder') reorderColumns(@Req() req, @Param('id') id: string, @Body() b: { order: string[] }) {
    return this.svc.reorderColumns(id, req.user.id, b.order ?? []);
  }
  @Patch(':id/columns/:colId') renameColumn(@Req() req, @Param('id') id: string, @Param('colId') colId: string, @Body() b: { name?: string; type?: string; settings?: any }) {
    return this.svc.renameColumn(id, colId, req.user.id, b);
  }
  @Post(':id/columns/:colId/duplicate') duplicateColumn(@Req() req, @Param('id') id: string, @Param('colId') colId: string) {
    return this.svc.duplicateColumn(id, colId, req.user.id);
  }
  @Delete(':id/columns/:colId') deleteColumn(@Req() req, @Param('id') id: string, @Param('colId') colId: string) {
    return this.svc.deleteColumn(id, colId, req.user.id);
  }
  @Post(':id/groups') addGroup(@Req() req, @Param('id') id: string, @Body() b: { name: string }) {
    return this.svc.addGroup(id, req.user.id, b);
  }
  @Patch(':id/groups/:gid') renameGroup(@Req() req, @Param('id') id: string, @Param('gid') gid: string, @Body() b: { name?: string; color?: string }) {
    return this.svc.renameGroup(id, gid, req.user.id, b);
  }
  @Delete(':id/groups/:gid') deleteGroup(@Req() req, @Param('id') id: string, @Param('gid') gid: string) {
    return this.svc.deleteGroup(id, gid, req.user.id);
  }
  @Post(':id/groups/:gid/duplicate') duplicateGroup(@Req() req, @Param('id') id: string, @Param('gid') gid: string) {
    return this.svc.duplicateGroup(id, gid, req.user.id);
  }
  @Get(':id/members') listMembers(@Req() req, @Param('id') id: string) {
    return this.svc.listMembers(id, req.user.id);
  }
  @Post(':id/members') addMember(@Req() req, @Param('id') id: string, @Body() b: { userId: string; role: string }) {
    return this.svc.addMember(id, req.user.id, b);
  }
  @Delete(':id/members/:memberId') removeMember(@Req() req, @Param('id') id: string, @Param('memberId') memberId: string) {
    return this.svc.removeMember(id, memberId, req.user.id);
  }
  @Get(':id/recycle-bin') recycle(@Req() req, @Param('id') id: string) { return this.svc.recycleBin(id, req.user.id); }
  // 视图（P1-3）
  @Get(':id/views') listViews(@Req() req, @Param('id') id: string) { return this.svc.listViews(id, req.user.id); }
  @Post(':id/views') createView(@Req() req, @Param('id') id: string, @Body() b: { name: string; viewType?: string; config?: any }) {
    return this.svc.createView(id, req.user.id, b);
  }
  @Patch(':id/views/:viewId') updateView(@Req() req, @Param('id') id: string, @Param('viewId') viewId: string, @Body() b: { name?: string; viewType?: string; config?: any }) {
    return this.svc.updateView(id, viewId, req.user.id, b);
  }
  @Delete(':id/views/:viewId') deleteView(@Req() req, @Param('id') id: string, @Param('viewId') viewId: string) {
    return this.svc.deleteView(id, viewId, req.user.id);
  }
  @Post(':id/views/:viewId/lock') lockView(@Req() req, @Param('id') id: string, @Param('viewId') viewId: string) {
    return this.svc.setViewLock(id, viewId, req.user.id, true);
  }
  @Post(':id/views/:viewId/unlock') unlockView(@Req() req, @Param('id') id: string, @Param('viewId') viewId: string) {
    return this.svc.setViewLock(id, viewId, req.user.id, false);
  }
  // 用户偏好（P1-4）
  @Get(':id/prefs') getPrefs(@Req() req, @Param('id') id: string) { return this.svc.getPrefs(id, req.user.id); }
  @Put(':id/prefs') putPrefs(@Req() req, @Param('id') id: string, @Body() b: { defaultView?: string; viewId?: string | null; prefs?: any }) {
    return this.svc.putPrefs(id, req.user.id, b);
  }
  @Post(':id/restore') restore(@Req() req, @Body() b: { itemIds: string[] }) {
    return this.svc.restore(b.itemIds, req.user.id);
  }
}

@Module({ controllers: [BoardsController, UsersController, BoardFoldersController], providers: [BoardsService], exports: [BoardsService] })
export class BoardsModule {}
