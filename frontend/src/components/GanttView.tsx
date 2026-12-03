/**
 * 甘特视图 — 按日期列展示条目时间条（周为单位的时间轴）
 * 有 1 个日期列：条 = 该日期当天；有 2 个日期列：第一条 = 开始、第二条 = 结束，条跨区间
 * 支持按分组折叠、今天参考线、点击条目打开详情
 */
import { useMemo, useState, useRef } from 'react';
import { useItems } from '../store';
import { api } from '../api';
import { Icon } from './Icons';
import { isItemDone } from '../theme';
import { useCompanyUsers, personNames, membersOf } from '../people';
import { fmtLocal, parseLocal, startOfDay } from '../dateUtils';
import { t } from '../i18n';

const DAY = 24 * 3600 * 1000;
const ROW_H = 32;
const CELL_W = 14;   // 每天像素宽
const LABEL_W = 180; // 左侧名称列宽

type GRow = { id: string; name: string; start: number; end: number; overdue: boolean; done: boolean; deps: string[]; blocked: boolean; peopleNames: string[] };

const AVATAR_COLORS = ['#579bfc', '#e2445c', '#00a25b', '#fdab3d', '#a25ddc', '#00d6c5', '#ff8a65'];

export function GanttView({ onOpenItem }: { onOpenItem?: (itemId: string) => void }) {
  const { items, columns, groups } = useItems();
  const users = useCompanyUsers();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  // P1-5：拖拽中的条目（本地预览偏移，天）+ 提示
  const [dragging, setDragging] = useState<{ id: string; dStart: number; dEnd: number } | null>(null);
  const [toast, setToast] = useState('');
  const dragRef = useRef<{ id: string; mode: 'move' | 'end' | 'start'; startX: number; baseStart: number; baseEnd: number } | null>(null);

  const dateCols = useMemo(() => columns.filter((c: any) => c.type === 'date'), [columns]);
  const depCol = useMemo(() => columns.find((c: any) => c.type === 'dependency'), [columns]);
  const peopleCol = useMemo(() => columns.find((c: any) => c.type === 'people'), [columns]);
  const startCol = dateCols[0];
  const endCol = dateCols[1] ?? null;

  /** 解析每条的 [start, end]（毫秒），至少有开始日期才显示 */
  const rows = useMemo(() => {
    if (!startCol) return [];
    const out: GRow[] = [];
    const today = startOfDay(new Date()).getTime();
    for (const it of Object.values(items) as any[]) {
      const s = it.values?.[startCol.id];
      if (!s) continue;
      const start = startOfDay(parseLocal(String(s))).getTime();
      const e = endCol ? it.values?.[endCol.id] : null;
      const end = e ? startOfDay(parseLocal(String(e))).getTime() : start;
      const [a, b] = start <= end ? [start, end] : [end, start];
      const names = peopleCol ? personNames(it.values?.[peopleCol.id], users, membersOf(peopleCol)) : [];
      out.push({ id: it.id, name: it.name, start: a, end: b, overdue: b < today,
        done: isItemDone(columns as any[], it.values), deps: [], blocked: false, peopleNames: names });
    }
    return out.sort((x, y) => x.start - y.start);
  }, [items, startCol, endCol, columns, peopleCol, users]);

  /** P3-1 依赖解析：deps = 前置条目 id；blocked = 前置未完成 */
  const depEdges = useMemo(() => {
    if (!depCol) return { rowsWithDeps: rows, edges: [] as { from: string; to: string }[] };
    const itemById = new Map((Object.values(items) as any[]).map((i) => [i.id, i]));
    const doneOf = (id: string) => isItemDone(columns as any[], itemById.get(id)?.values);
    const edges: { from: string; to: string }[] = [];
    const rowsWithDeps = rows.map((r) => {
      const raw = itemById.get(r.id)?.values?.[depCol.id];
      let depIds: string[] = [];
      try { const p = JSON.parse(String(raw)); depIds = Array.isArray(p) ? p.map(String) : p ? [String(p)] : []; }
      catch { depIds = raw ? [String(raw)] : []; }
      depIds = depIds.filter(Boolean);
      for (const d of depIds) if (itemById.has(d)) edges.push({ from: d, to: r.id });
      const blocked = depIds.some((d) => itemById.has(d) && !doneOf(d));
      return { ...r, deps: depIds, blocked };
    });
    return { rowsWithDeps, edges };
  }, [rows, depCol, items, columns]);
  const rowsWithDeps = depEdges.rowsWithDeps;

  /** 时间轴范围：所有条目 min~max 前后各留 3 天，最少覆盖 4 周 */
  const range = useMemo(() => {
    const today = startOfDay(new Date()).getTime();
    if (rows.length === 0) {
      const s = startOfDay(new Date()); s.setDate(s.getDate() - 7);
      const e = startOfDay(new Date()); e.setDate(e.getDate() + 21);
      return { from: s.getTime(), to: e.getTime(), today };
    }
    let from = Math.min(...rows.map((r) => r.start), today) - 3 * DAY;
    let to = Math.max(...rows.map((r) => r.end), today) + 3 * DAY;
    if (to - from < 28 * DAY) to = from + 28 * DAY;
    return { from, to, today };
  }, [rows]);

  /** 周表头刻度（对齐周一） */
  const weekTicks = useMemo(() => {
    const out: { label: string; left: number }[] = [];
    const first = new Date(range.from);
    const offset = (first.getDay() + 6) % 7;
    for (let t = range.from + offset * DAY; t <= range.to; t += 7 * DAY) {
      const d = new Date(t);
      out.push({ label: `${d.getMonth() + 1}/${d.getDate()}`, left: ((t - range.from) / DAY) * CELL_W });
    }
    return out;
  }, [range]);

  const todayLeft = ((range.today - range.from) / DAY) * CELL_W;
  const timelineWidth = ((range.to - range.from) / DAY + 1) * CELL_W;

  /** 展示顺序中的条目行序号（连线 y 坐标依据；折叠的组内行不计） */
  const displayIds = useMemo(() => {
    const ids: string[] = [];
    if (groups.length === 0) return rowsWithDeps.map((r) => r.id);
    for (const g of groups) {
      if (collapsed[g.id]) continue;
      for (const r of rowsWithDeps) if ((items as any)[r.id]?.group_id === g.id) ids.push(r.id);
    }
    const inGroups = new Set(ids);
    if (!collapsed['__ungrouped']) for (const r of rowsWithDeps) if (!inGroups.has(r.id)) ids.push(r.id);
    return ids;
  }, [rowsWithDeps, groups, collapsed, items]);

  /** P3-1 连线几何：前置条右缘 → 后置条左缘（肘形路径 + 箭头） */
  const arrows = useMemo(() => {
    if (!startCol) return [];
    const idx = new Map(displayIds.map((id, i) => [id, i]));
    const rowById = new Map(rowsWithDeps.map((r) => [r.id, r]));
    const out: { d: string; ax: number; ay: number }[] = [];
    for (const e of depEdges.edges) {
      const p = rowById.get(e.from), s = rowById.get(e.to);
      const yi = idx.get(e.from), yj = idx.get(e.to);
      if (!p || !s || yi === undefined || yj === undefined) continue;
      const x1 = ((p.end - range.from) / DAY + 1) * CELL_W;
      const x2 = ((s.start - range.from) / DAY) * CELL_W;
      const y1 = yi * ROW_H + ROW_H / 2;
      const y2 = yj * ROW_H + ROW_H / 2;
      const midX = Math.max(x1 + 8, (x1 + x2) / 2);
      out.push({ d: `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2 - 5} ${y2}`, ax: x2 - 5, ay: y2 });
    }
    return out;
  }, [depEdges, displayIds, rowsWithDeps, range, startCol]);

  const bar = (r: GRow) => {
    const dOff = dragging?.id === r.id ? dragging : null;
    const start = r.start + (dOff?.dStart ?? 0) * DAY;
    const end = Math.max(r.end + (dOff?.dEnd ?? 0) * DAY, start);
    const left = ((start - range.from) / DAY) * CELL_W;
    const width = Math.max(((end - start) / DAY + 1) * CELL_W, CELL_W);
    const blocked = r.blocked && !r.done;
    /** 可编辑甘特（P1-5）：整体拖=平移，右缘拖=改结束日期（单日期列时改当天），左缘拖=改开始日期 */
    const onBarMouseDown = (mode: 'move' | 'end' | 'start') => (e: React.MouseEvent) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      dragRef.current = { id: r.id, mode, startX: e.clientX, baseStart: r.start, baseEnd: r.end, off: { dStart: 0, dEnd: 0 } } as any;
      const onMove = (ev: MouseEvent) => {
        const d = dragRef.current; if (!d) return;
        const days = Math.round((ev.clientX - d.startX) / CELL_W);
        if (d.mode === 'move') { setDragging({ id: d.id, dStart: days, dEnd: days }); (d as any).off = { dStart: days, dEnd: days }; }
        else if (d.mode === 'end') { const de = Math.max(days, d.baseStart === d.baseEnd ? 0 : -((d.baseEnd - d.baseStart) / DAY)); setDragging({ id: d.id, dStart: 0, dEnd: de }); (d as any).off = { dStart: 0, dEnd: de }; }
        else { const ds = Math.min(days, (d.baseEnd - d.baseStart) / DAY); setDragging({ id: d.id, dStart: ds, dEnd: 0 }); (d as any).off = { dStart: ds, dEnd: 0 }; }
      };
      const onUp = async () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        const dg = dragRef.current; dragRef.current = null;
        const d = (dg as any)?.off as { dStart: number; dEnd: number } | undefined;
        setDragging(null);
        if (!dg || !d || (d.dStart === 0 && d.dEnd === 0)) return;
        const it = (Object.values(items) as any[]).find((x) => x.id === dg.id);
        if (!it) return;
        const fmt = (ms: number) => fmtLocal(new Date(ms));
        const newStart = fmt(dg.baseStart + d.dStart * DAY);
        const newEnd = fmt(Math.max(dg.baseEnd + d.dEnd * DAY, dg.baseStart + d.dStart * DAY));
        try {
          let version = it.version;
          let label: string;
          if (endCol && dg.mode !== 'start') {
            // 双日期列（整体拖/右缘拖）：开始/结束分别保存
            label = newStart + ' ~ ' + newEnd;
            if (newStart !== String(it.values?.[startCol.id] ?? '').slice(0, 10)) {
              const r1: any = await api.updateCell(it.id, startCol.id, newStart, version);
              version = r1?.version ?? version;
            }
            if (newEnd !== String(it.values?.[endCol.id] ?? '').slice(0, 10)) {
              const r2: any = await api.updateCell(it.id, endCol.id, newEnd, version);
              version = r2?.version ?? version;
            }
          } else if (endCol && dg.mode === 'start') {
            // 双日期列（左缘拖）：仅改开始日期
            label = newStart;
            await api.updateCell(it.id, startCol.id, newStart, version);
          } else {
            // 单日期列：move/start/end 都等价于把日期平移到新位置（右缘拖应存 newEnd 而非未变的 newStart）
            const newDate = dg.mode === 'start' ? newStart : newEnd;
            label = newDate;
            await api.updateCell(it.id, startCol.id, newDate, version);
          }
          setToast(`「${r.name}」${t('已更新为')} ${label}`);
          setTimeout(() => setToast(''), 2600);
        } catch (err: any) {
          setToast(`${t('保存失败：')}${err.message ?? err}`);
          setTimeout(() => setToast(''), 2600);
        }
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    };
    return (
      <div title={`${r.name}（${t('拖动平移')} · ${t('边缘拉伸改日期）')}${blocked ? t(' · 前置任务未完成，阻塞中') : ''}`}
        data-gantt-bar={r.id}
        data-gantt-blocked={blocked ? '1' : undefined}
        style={{ position: 'absolute', top: 6, left, width, height: 20, borderRadius: 6,
          background: r.done ? '#eceef2' : blocked ? '#fff8e6' : r.overdue ? '#fdebec' : '#eef1fe',
          border: `1px ${blocked ? 'dashed' : 'solid'} ${blocked ? '#e0a96d' : r.done ? '#c3c8d4' : r.overdue ? '#e5484d' : '#4f6ef7'}`,
          color: r.done ? '#a0a4b1' : blocked ? '#b8860b' : r.overdue ? '#e5484d' : '#4f6ef7', fontSize: 11, lineHeight: '18px', padding: '0 6px',
          boxSizing: 'border-box', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', cursor: 'grab',
          opacity: dOff ? 0.85 : 1, boxShadow: dOff ? '0 2px 8px rgba(79,110,247,.35)' : undefined }}
        onMouseDown={onBarMouseDown('move')}
        onClick={(e) => { e.stopPropagation(); if (!dragging) onOpenItem?.(r.id); }}>
        {r.name}{blocked ? t(' · ⤴ 阻塞中') : r.done ? t(' · 已完成') : r.overdue ? t(' · 已逾期') : ''}
        {/* 左右拉伸手柄 */}
        <span onMouseDown={(e) => { e.stopPropagation(); onBarMouseDown('start')(e); }} data-gantt-edge="start"
          style={{ position: 'absolute', left: 0, top: 0, width: 7, height: '100%', cursor: 'ew-resize' }} />
        <span onMouseDown={(e) => { e.stopPropagation(); onBarMouseDown('end')(e); }} data-gantt-edge="end"
          style={{ position: 'absolute', right: 0, top: 0, width: 7, height: '100%', cursor: 'ew-resize' }} />
      </div>
    );
  };

  /** 人员头像组（真实姓名解析后，UUID 不会漏出） */
  const peopleAvatars = (r: GRow) => r.peopleNames.length ? (
    <span style={{ display: 'inline-flex', gap: 2, alignItems: 'center', marginLeft: 6 }} data-gantt-people={r.peopleNames.join(',')}>
      {r.peopleNames.slice(0, 3).map((n, i) => (
        <span key={n} title={n}
          style={{ width: 18, height: 18, borderRadius: '50%', background: AVATAR_COLORS[i % AVATAR_COLORS.length],
            color: '#fff', fontSize: 9, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 600 }}>
          {n[0]?.toUpperCase()}
        </span>
      ))}
      {r.peopleNames.length > 3 && <span style={{ fontSize: 9, color: 'var(--text-secondary)' }}>+{r.peopleNames.length - 3}</span>}
    </span>
  ) : null;

  /** 行：组头可折叠，条目行带时间条 */
  const renderRow = (label: string, isGroup: boolean, key: string, list: GRow[]) => {
    const isCollapsed = isGroup && !!collapsed[key];
    return (
      <div key={key}>
        {isGroup && (
          <div onClick={() => setCollapsed((c) => ({ ...c, [key]: !c[key] }))}
            style={{ display: 'flex', alignItems: 'center', height: ROW_H, background: '#f3f4f9',
              borderBottom: '1px solid var(--border-soft)', cursor: 'pointer' }}>
            <div style={{ width: LABEL_W, flexShrink: 0, padding: '0 10px', fontSize: 12.5, fontWeight: 700, color: 'var(--text-body)',
              whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {isCollapsed ? '▸ ' : '▾ '}{label}（{list.length}）
            </div>
          </div>
        )}
        {!isGroup && (() => {
          const r = list[0];
          return (
            <div style={{ display: 'flex', alignItems: 'center', height: ROW_H, background: 'var(--bg-surface)',
              borderBottom: '1px solid var(--border-soft)' }}>
              <div style={{ width: LABEL_W, flexShrink: 0, padding: '0 10px', fontSize: 13, color: '#444452',
                display: 'flex', alignItems: 'center' }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
                {peopleAvatars(r)}
              </div>
              <div style={{ position: 'relative', width: timelineWidth, height: '100%' }}>{bar(r)}</div>
            </div>
          );
        })()}
        {isGroup && !isCollapsed && list.map((r) => (
          <div key={r.id} style={{ display: 'flex', alignItems: 'center', height: ROW_H, background: 'var(--bg-surface)',
            borderBottom: '1px solid var(--border-soft)' }}>
            <div style={{ width: LABEL_W, flexShrink: 0, padding: '0 10px 0 26px', fontSize: 13, color: '#444452',
              display: 'flex', alignItems: 'center' }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
              {peopleAvatars(r)}
            </div>
            <div style={{ position: 'relative', width: timelineWidth, height: '100%' }}>{bar(r)}</div>
          </div>
        ))}
      </div>
    );
  };

  /** 分组结构：有分组则按组折叠展示，否则平铺 */
  const body = useMemo(() => {
    if (groups.length === 0) {
      return rowsWithDeps.map((r) => renderRow(r.name, false, r.id, [r]));
    }
    const out: any[] = [];
    const seen = new Set<string>();
    const pushGroup = (gName: string, gKey: string, list: GRow[]) => {
      list = list.filter((r) => { if (seen.has(r.id)) return false; seen.add(r.id); return true; });
      out.push(renderRow(gName, true, gKey, list));
    };
    for (const g of groups) pushGroup(g.name, g.id, rowsWithDeps.filter((r) => (items as any)[r.id]?.group_id === g.id));
    // 未分组
    const groupedIds = new Set<string>();
    for (const g of groups) for (const r of rows) {
      const it = (Object.values(items) as any[]).find((x) => x.id === r.id);
      if (it?.group_id === g.id) groupedIds.add(r.id);
    }
    pushGroup(t('未分组'), '__ungrouped', rowsWithDeps.filter((r) => !groupedIds.has(r.id)));
    return out;
  }, [rowsWithDeps, groups, collapsed, items]);

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', background: 'var(--bg-surface)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 16px' }}>
        <b style={{ fontSize: 15, display: 'inline-flex', alignItems: 'center', gap: 6 }}><Icon name="gantt" size={16} color="#4f6ef7" />{t('甘特视图')}</b>
        <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
          {t('按「')}{startCol?.name ?? '—'}」{endCol ? `～「${endCol.name}」` : ''}{t('列展示')} · {rows.length} {t('条')} · {t('红色已逾期')} · {t('灰色已完成')} · {t('黄色虚线⤴被前置阻塞')} · {t('拖条平移/边缘拉伸改日期')}
        </span>
        {toast && <span data-gantt-toast style={{ fontSize: 12, color: '#4f6ef7' }}>{toast}</span>}
      </div>
      {/* 周刻度表头 */}
      <div style={{ display: 'flex', borderBottom: '1px solid var(--border)' }}>
        <div style={{ width: LABEL_W, flexShrink: 0, padding: '4px 10px', fontSize: 11, color: 'var(--text-secondary)', fontWeight: 600 }}>{t('条目')}</div>
        <div style={{ position: 'relative', width: timelineWidth, height: 26, overflow: 'hidden' }}>
          {weekTicks.map((t, i) => (
            <div key={i} style={{ position: 'absolute', left: t.left, top: 4, fontSize: 11, color: 'var(--text-secondary)',
              borderLeft: '1px solid var(--border-soft)', paddingLeft: 4 }}>{t.label}</div>
          ))}
        </div>
      </div>
      {/* 主体（今天参考线覆盖时间轴区域） */}
      <div style={{ flex: 1, overflow: 'auto', position: 'relative' }}>
        <div data-gantt-today="1" style={{ position: 'absolute', top: 0, left: LABEL_W + todayLeft, width: 2,
          height: Math.max((displayIds.length + groups.length + 2) * ROW_H, 160), background: '#ffb224', opacity: 0.6, zIndex: 5, pointerEvents: 'none' }} />
        {!startCol ? (
          <div style={{ padding: 40, color: 'var(--text-secondary)', fontSize: 14 }}>{t('这个 Board 还没有日期列——去表格视图添加一个「日期」列，条目就能以甘特图展示时间安排')}</div>
        ) : body.length ? body : <div style={{ padding: 40, color: 'var(--text-secondary)', fontSize: 14 }}>{t('还没有条目设置了日期')}</div>}
        {startCol && arrows.length > 0 && (
          <svg data-gantt-dep-arrows width={timelineWidth} height={displayIds.length * ROW_H + 40}
            style={{ position: 'absolute', left: LABEL_W, top: 0, pointerEvents: 'none', zIndex: 4, overflow: 'visible' }}>
            {arrows.map((a, i) => (
              <g key={i} data-dep-arrow="1">
                <path d={a.d} fill="none" stroke="#b8a06a" strokeWidth={1.5} strokeDasharray="4 3" />
                <polygon points={`${a.ax},${a.ay - 4} ${a.ax},${a.ay + 4} ${a.ax + 5},${a.ay}`} fill="#b8a06a" />
              </g>
            ))}
          </svg>
        )}
      </div>
    </div>
  );
}
