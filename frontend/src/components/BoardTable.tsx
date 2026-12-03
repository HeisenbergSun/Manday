/**
 * 表格视图 — 自研 React 表格（P1：替换 AG Grid）
 * 列类型渲染/编辑器统一在 Grid.tsx；LWW 保存与冲突刷新在本组件
 */
import { useMemo, useCallback, useState, useEffect, useRef, type CSSProperties } from 'react';
import { BoardGrid, type GridRow, type FilterCondition, type FilterOperator } from './Grid';
import { useItems, useToast } from '../store';
import { api } from '../api';
import { UI, TAG, doneLabelsOf, soften } from '../theme';
import { Icon } from './Icons';
import { AutomationPanel } from './AutomationPanel';
import { parseWorkbook, mapHeaders, convertRow, inferType, type ImportCol } from '../importExcel';
import { loadCompanyUsers } from '../people';
import * as XLSX from 'xlsx';
import { t } from '../i18n';

/** 列类型的中文展示名 */
const typeLabel = (type: string) => ({ text: t('文本'), status: t('状态'), people: t('人员'), date: t('日期'), number: t('数字'), checkbox: t('勾选'), dropdown: t('多选'), formula: t('公式'), mirror: t('镜像'), dependency: t('前置'), attachment: t('附件'), rating: t('星级'), tags: t('标签'), longtext: t('长文本') } as Record<string, string>)[type] ?? type;

/** 按列类型给出可用操作符（细化筛选：日期快捷/时间段、数值范围、选项列预选） */
const FILTER_OPS: Record<string, { value: FilterOperator; label: string }[]> = {
  date: [
    { value: 'is_today', label: t('是今天') },
    { value: 'is_this_week', label: t('本周') },
    { value: 'is_this_month', label: t('本月') },
    { value: 'is_last_7_days', label: t('过去 7 天') },
    { value: 'is_last_30_days', label: t('过去 30 天') },
    { value: 'is_past', label: t('已过期') },
    { value: 'is_future', label: t('未到期') },
    { value: 'between', label: t('时间段内') },
    { value: 'equals', label: t('等于') },
    { value: 'not_equals', label: t('不等于') },
    { value: 'empty', label: t('为空') },
    { value: 'not_empty', label: t('非空') },
  ],
  number: [
    { value: 'equals', label: t('等于') },
    { value: 'not_equals', label: t('不等于') },
    { value: 'gt', label: t('大于') },
    { value: 'gte', label: '≥' },
    { value: 'lt', label: t('小于') },
    { value: 'lte', label: '≤' },
    { value: 'between', label: t('范围内') },
    { value: 'empty', label: t('为空') },
    { value: 'not_empty', label: t('非空') },
  ],
  status: [
    { value: 'equals', label: t('等于') },
    { value: 'not_equals', label: t('不等于') },
    { value: 'contains', label: t('包含') },
    { value: 'not_contains', label: t('不包含') },
    { value: 'empty', label: t('为空') },
    { value: 'not_empty', label: t('非空') },
  ],
  dropdown: [
    { value: 'equals', label: t('等于') },
    { value: 'not_equals', label: t('不等于') },
    { value: 'contains', label: t('包含') },
    { value: 'not_contains', label: t('不包含') },
    { value: 'empty', label: t('为空') },
    { value: 'not_empty', label: t('非空') },
  ],
  people: [
    { value: 'equals', label: t('等于') },
    { value: 'not_equals', label: t('不等于') },
    { value: 'empty', label: t('为空') },
    { value: 'not_empty', label: t('非空') },
  ],
};
const TEXT_FILTER_OPS: { value: FilterOperator; label: string }[] = [
  { value: 'contains', label: t('包含') },
  { value: 'not_contains', label: t('不包含') },
  { value: 'equals', label: t('等于') },
  { value: 'not_equals', label: t('不等于') },
  { value: 'empty', label: t('为空') },
  { value: 'not_empty', label: t('非空') },
];
function operatorsFor(colType: string): { value: FilterOperator; label: string }[] {
  return FILTER_OPS[colType] ?? TEXT_FILTER_OPS;
}
function defaultOperatorFor(colType: string): FilterOperator {
  return FILTER_OPS[colType]?.[0]?.value ?? 'contains';
}
/** 值需输入的「预设值/范围」操作符（这些操作符需要一个或两个值） */
function needsValue(op: FilterOperator): boolean {
  return !['empty', 'not_empty', 'is_today', 'is_this_week', 'is_this_month', 'is_last_7_days', 'is_last_30_days', 'is_past', 'is_future'].includes(op);
}

/** 成员与权限管理弹窗：列表 + 改角色 + 移除 + 添加公司内用户 */
const ROLE_LABEL: Record<string, string> = { owner: t('负责人'), editor: t('可编辑'), viewer: t('只读'), guest: t('访客') };
function MembersModal({ boardId, onClose, flash }: { boardId: string; onClose: () => void; flash: (s: string) => void }) {
  const [members, setMembers] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [pickUser, setPickUser] = useState('');
  const [pickRole, setPickRole] = useState('editor');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setMembers(await api.listMembers(boardId).catch(() => []));
  };
  useEffect(() => { load(); api.listUsers().then((u) => setUsers(Array.isArray(u) ? u : [])).catch(() => {}); }, [boardId]);

  const add = async () => {
    if (!pickUser || busy) return;
    setBusy(true);
    try {
      await api.addMember(boardId, pickUser, pickRole);
      setPickUser('');
      await load();
      flash(t('已添加成员'));
    } catch (e) { flash(`${t('添加失败：')}${(e as Error).message}`); }
    finally { setBusy(false); }
  };

  const changeRole = async (m: any, role: string) => {
    try {
      await api.addMember(boardId, m.id, role);
      await load();
      flash(`${t('已改为')}「${ROLE_LABEL[role] ?? role}」`);
    } catch (e) { flash(`${t('改角色失败：')}${(e as Error).message}`); }
  };

  const remove = async (m: any) => {
    if (!confirm(`${t('移除成员')}「${m.name}」？`)) return;
    try {
      await api.removeMember(boardId, m.id);
      await load();
      flash(t('已移除成员'));
    } catch (e) { flash(`${t('移除成员失败：')}${(e as Error).message}`); }
  };

  const memberIds = new Set(members.map((m) => m.id));
  const candidates = users.filter((u) => !memberIds.has(u.id));

  return (
    <div data-members-panel="1" style={{ position: 'absolute', top: 52, left: 12, zIndex: 60, background: 'var(--bg-surface)', borderRadius: 12,
      boxShadow: '0 8px 30px rgba(20,30,70,.15)', padding: 16, width: 380 }}>
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}>
        <b style={{ fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 6 }}><Icon name="users" size={15} color="#4f6ef7" />{t('成员与权限')}</b>
        <button onClick={onClose} style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', fontSize: 16 }}>✕</button>
      </div>
      {members.map((m) => (
        <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 0', borderBottom: '1px solid var(--border-soft)', fontSize: 13 }}>
          <div style={{ width: 26, height: 26, borderRadius: '50%', background: '#579bfc', color: '#fff', fontSize: 11,
            display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{(m.name || '?')[0]}</div>
          <div style={{ flex: 1 }}>
            <div>{m.name} {m.is_owner && <span style={{ fontSize: 11, color: '#b8860b' }}>{t('（负责人）')}</span>}</div>
            <div style={{ fontSize: 11, color: 'var(--text-faint)' }}>{m.email}</div>
          </div>
          {m.is_owner ? (
            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>owner</span>
          ) : (
            <>
              <select value={m.role} onChange={(e) => changeRole(m, e.target.value)}
                style={{ padding: '4px 6px', borderRadius: 7, border: '1px solid var(--border)', fontSize: 12 }}>
                {['editor', 'viewer', 'guest', 'owner'].map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
              </select>
              <button onClick={() => remove(m)} title={t('移除')}
                style={{ border: 'none', background: 'none', color: '#e2445c', cursor: 'pointer', fontSize: 13 }}>✕</button>
            </>
          )}
        </div>
      ))}
      <b style={{ fontSize: 13, display: 'block', marginTop: 12 }}>{t('添加成员')}</b>
      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
        <select value={pickUser} onChange={(e) => setPickUser(e.target.value)}
          style={{ flex: 1, padding: '7px 8px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13 }}>
          <option value="">{t('选择公司内成员…')}</option>
          {candidates.map((u) => <option key={u.id} value={u.id}>{u.name}（{u.email}）</option>)}
        </select>
        <select value={pickRole} onChange={(e) => setPickRole(e.target.value)}
          style={{ padding: '7px 8px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13 }}>
          {['editor', 'viewer', 'guest'].map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
        </select>
        <button onClick={add} disabled={busy || !pickUser}
          style={{ padding: '7px 14px', borderRadius: 8, border: 'none', background: pickUser ? '#4f6ef7' : '#c5c9d4', color: '#fff', cursor: 'pointer', fontSize: 13 }}>{t('添加')}</button>
      </div>
    </div>
  );
}

export function BoardTable({ boardId, onOpenItem, onSwitchView }: { boardId: string; onOpenItem?: (itemId: string) => void; onSwitchView?: (v: string) => void }) {
  const { items, columns, groups, myRole, bumpVersion, applyPatch, addItem, setBoard, boardLoading } = useItems();
  // P1-1：结构（列/组增删改）仅 owner；内容（cell/条目）editor+；myRole 未加载时保守按 owner 展示
  const isOwner = !myRole || myRole === 'owner';
  const canEditContent = isOwner || myRole === 'editor';
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  // #57 导入预览：解析结果先弹窗确认再落库
  const [importPreview, setImportPreview] = useState<{
    fileName: string; sheet: { headers: string[]; rows: Record<string, unknown>[] };
    headerMap: Record<string, ImportCol | 'name' | null>;
  } | null>(null);
  // #61 筛选状态提升到本组件（视图持久化 + 导出范围用）
  const [tableFilters, setTableFilters] = useState<FilterCondition[]>([]);
  const filteredRowsRef = useRef<GridRow[]>([]);
  /** 统一 toast（第二十批）：全部路由到全局 ToastHost；「已…」开头默认 success，其余 info */
  const [mgrOpen, setMgrOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [autoOpen, setAutoOpen] = useState(false);
  // 成员筛选（工具条「成员」按钮按人员筛选）
  const [peopleFilter, setPeopleFilter] = useState<string>('');
  const [peopleFilterOpen, setPeopleFilterOpen] = useState(false);
  const [companyUsers, setCompanyUsers] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => { api.listUsers().then((u: any) => setCompanyUsers(Array.isArray(u) ? u : [])).catch(() => {}); }, []);
  // 筛选弹窗（工具条「筛选」按钮，操作 tableFilters）
  const [filterOpen, setFilterOpen] = useState(false);
  const addTableFilter = () => setTableFilters((f) => [...f, { id: `f${Date.now()}${Math.random().toString(36).slice(2, 6)}`, columnId: 'name', operator: 'contains', value: '' }]);
  const updateTableFilter = (id: string, patch: Partial<FilterCondition>) => setTableFilters((f) => f.map((x) => x.id === id ? { ...x, ...patch } : x));
  const removeTableFilter = (id: string) => setTableFilters((f) => f.filter((x) => x.id !== id));
  const clearTableFilters = () => setTableFilters([]);
  // 列头「按此列筛选」→ 唤起工具条筛选弹窗
  useEffect(() => {
    const open = () => setFilterOpen(true);
    window.addEventListener('manday:open-filter', open);
    return () => window.removeEventListener('manday:open-filter', open);
  }, []);
  // 当前 board 内条目搜索（按名称/列值关键字过滤）
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [newColType, setNewColType] = useState('text');
  const [newColFormula, setNewColFormula] = useState('');
  const [newColMirrorBoard, setNewColMirrorBoard] = useState('');
  const [boardOptions, setBoardOptions] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (newColType !== 'mirror') return;
    api.getBoards().then((list: any[]) => setBoardOptions((list ?? []).map((b) => ({ id: b.id, name: b.name })))).catch(() => {});
  }, [newColType, mgrOpen]);
  const [newGroupName, setNewGroupName] = useState('');
  const [busy, setBusy] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [clearSignal, setClearSignal] = useState(0);
  const [batchEditOpen, setBatchEditOpen] = useState(false);
  // 视图（P1-3）：命名视图（排序配置）+ 锁定；prefs（P1-4）：每 board 每用户独立
  const [views, setViews] = useState<any[]>([]);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [newViewName, setNewViewName] = useState('');

  const loadViews = useCallback(async () => {
    const vs: any = await api.listViews(boardId).catch(() => []);
    setViews(Array.isArray(vs) ? vs : []);
  }, [boardId]);

  useEffect(() => { loadViews(); setActiveViewId(null); setSortBy(null); setSortDir('asc'); }, [boardId]);

  /** 需求2：点击弹窗外部区域自动关闭所有上部弹窗面板 */
  useEffect(() => {
    if (!mgrOpen && !viewsOpen && !autoOpen && !membersOpen && !filterOpen) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-mgr-panel],[data-views-panel],[data-auto-panel],[data-members-panel],[data-filter-popover],[data-mgr-trigger],[data-views-trigger],[data-auto-trigger],[data-members-trigger],[data-filter-toolbar]')) return;
      setMgrOpen(false);
      setViewsOpen(false);
      setAutoOpen(false);
      setMembersOpen(false);
      setFilterOpen(false);
    };
    // 用 setTimeout 确保当前点击事件先冒泡完再挂监听，避免打开按钮的同一个 click 触发关闭
    const id = setTimeout(() => document.addEventListener('mousedown', handler), 0);
    return () => { clearTimeout(id); document.removeEventListener('mousedown', handler); };
  }, [mgrOpen, viewsOpen, autoOpen, membersOpen, filterOpen]);

  /** 应用视图：写入本地排序态；若视图声明了非 table 类型则跳转到对应视图（第二十二批） */
  const applyView = (v: any) => {
    setActiveViewId(v.id);
    const cfg = v.config ?? {};
    setSortBy(cfg.sortBy ?? null);
    setSortDir(cfg.sortDir === 'desc' ? 'desc' : 'asc');
    // #61：恢复视图保存时的筛选条件
    setTableFilters(Array.isArray(cfg.filters) ? cfg.filters : []);
    setViewsOpen(false);
    if (v.view_type && v.view_type !== 'table') onSwitchView?.(v.view_type);
  };

  /** 预设视图集（第二十二批）：一键创建六种类型命名视图，跳过同名已存在 */
  const applyPresetViews = async () => {
    if (busy) return;
    setBusy(true);
    const presets = [
      { name: t('表格'), viewType: 'table', config: {} },
      { name: t('看板'), viewType: 'kanban', config: {} },
      { name: t('日历'), viewType: 'calendar', config: {} },
      { name: t('甘特'), viewType: 'gantt', config: {} },
      { name: 'Workload', viewType: 'workload', config: {} },
      { name: t('分析'), viewType: 'insights', config: {} },
    ];
    try {
      for (const p of presets) {
        if (views.some((v) => v.name === p.name)) continue;
        await api.createView(boardId, p.name, p.viewType, p.config);
      }
      await loadViews();
      flash(t('已套用预设视图集'));
    } catch { flash(t('套用预设视图集失败')); } finally { setBusy(false); }
  };

  /** 表头点击排序：锁定视图不可改配置；点击即切回自由排序（脱离视图） */
  const onSortChange = (field: string) => {
    if (activeViewId && views.find((v) => v.id === activeViewId)?.locked) { flash(t('该视图已被负责人锁定，配置不可修改')); return; }
    if (activeViewId) setActiveViewId(null);
    if (sortBy === field) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortBy(field); setSortDir('asc'); }
  };

  const saveView = async () => {
    const name = newViewName.trim();
    if (!name || busy) return;
    setBusy(true);
    try {
      const v: any = await api.createView(boardId, name, 'table', { sortBy, sortDir, filters: tableFilters });
      await loadViews();
      setActiveViewId(v.id);
      setNewViewName('');
      flash(`${t('已保存视图')}「${name}」`);
    } catch (e) { flash(`${t('保存视图失败：')}${(e as Error).message}`); }
    finally { setBusy(false); }
  };

  const setViewLock = async (v: any, locked: boolean) => {
    try {
      await api.lockView(boardId, v.id, locked);
      await loadViews();
      flash(locked ? `${t('视图')}「${v.name}」${t('已锁定（仅负责人可改）')}` : `${t('视图')}「${v.name}」${t('已解锁')}`);
    } catch (e) { flash(`${t('操作失败：')}${(e as Error).message}`); }
  };

  const removeView = async (v: any) => {
    if (!confirm(`${t('删除视图')}「${v.name}」？`)) return;
    try {
      await api.deleteView(boardId, v.id);
      if (activeViewId === v.id) setActiveViewId(null);
      await loadViews();
      flash(`${t('已删除视图')}「${v.name}」`);
    } catch (e) { flash(`${t('删除失败：')}${(e as Error).message}`); }
  };

  /** 设为我的默认视图（P1-4）：仅影响自己 */
  const setDefaultView = async (v: any) => {
    try {
      await api.putPrefs(boardId, { viewId: v.id });
      flash(`${t('已设为我的默认视图：')}${v.name}`);
    } catch (e) { flash(`${t('设置失败：')}${(e as Error).message}`); }
  };

  const reloadBoard = useCallback(async () => {
    const d: any = await api.getBoard(boardId).catch(() => null);
    if (d) setBoard(d.items ?? [], d.columns ?? [], d.groups ?? [], d.myRole);
  }, [boardId, setBoard]);

  const gridRows: GridRow[] = useMemo(
    () => Object.values(items).map((it: any) => ({
      id: it.id, name: it.name, version: it.version, position: it.position ?? 0,
      values: it.values ?? {}, group_id: it.group_id,
      subtasks: it.subtasks ? { total: it.subtasks.total, done: it.subtasks.done } : undefined,
    })),
    [items],
  );

  const gridColumns = useMemo(
    () => columns.map((c: any) => ({ id: c.id, name: c.name, type: c.type, settings: c.settings ?? {}, restricted: !!c.restricted })),
    [columns],
  );

  // 过滤：成员筛选 + 关键字搜索（按名称/列值匹配）
  const peopleCol = columns.find((c: any) => c.type === 'people');
  const filteredRows = useMemo(() => {
    let rows = gridRows;
    if (peopleFilter && peopleCol) {
      rows = rows.filter((r) => {
        const v = r.values?.[peopleCol.id];
        if (v == null) return false;
        try {
          const arr = Array.isArray(v) ? v : JSON.parse(String(v));
          return Array.isArray(arr) && arr.includes(peopleFilter);
        } catch { return String(v).includes(peopleFilter); }
      });
    }
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      rows = rows.filter((r) => {
        if (r.name.toLowerCase().includes(q)) return true;
        return Object.values(r.values).some((v) => v != null && String(v).toLowerCase().includes(q));
      });
    }
    return rows;
  }, [gridRows, peopleFilter, peopleCol, searchQuery]);

  const flash = (msg: string, kind?: 'info' | 'success' | 'error') => {
    useToast.getState().toast(msg, kind ?? (msg.startsWith(t('已')) ? 'success' : 'info'));
  };

  /** 新建条目：后端落库后乐观插入到表格顶部 */
  const addItemRow = useCallback(async () => {
    if (creating) return;
    setCreating(true);
    try {
      const it: any = await api.createItem(boardId, t('新条目'));
      addItem({ id: it.id, group_id: it.group_id, name: it.name, version: it.version, values: {} });
      flash(t('已新建条目，单击"条目"单元格重命名'));
    } catch (e) {
      flash(`${t('新建失败：')}${(e as Error).message}`);
    } finally {
      setCreating(false);
    }
  }, [boardId, creating, addItem]);

  /** 选中行批量删除 → 回收站可恢复 */
  const deleteSelected = useCallback(async () => {
    const sel = [...selectedIds];
    if (!sel.length) { flash(t('先勾选要删除的行（左侧复选框）')); return; }
    if (!confirm(`${t('把选中的')} ${sel.length} ${t('行移入回收站？')}`)) return;
    try {
      await api.softDelete(sel);
      setSelectedIds(new Set());
      await reloadBoard();
      flash(`${t('已移入回收站')} ${sel.length} ${t('行')}`);
    } catch (e) {
      flash(`${t('删除失败：')}${(e as Error).message}`);
    }
  }, [selectedIds, reloadBoard]);

  /** #64 空板一键添加常用列（仅 owner 且无列时出现） */
  const addCommonColumns = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      for (const [name, type] of [[t('负责人'), 'people'], [t('状态'), 'status'], [t('截止日期'), 'date']] as const) {
        try { await api.addColumn(boardId, name, type); } catch { /* 已存在同名列则跳过 */ }
      }
      await reloadBoard();
      flash(t('已添加常用列：负责人 / 状态 / 截止日期'));
    } catch (e) { flash(`${t('添加失败：')}${(e as Error).message}`); }
    finally { setBusy(false); }
  }, [boardId, busy, reloadBoard]);

  /** 新增列（status 列后端会带默认标签） */
  const addColumn = useCallback(async () => {
    const name = newColName.trim();
    if (!name || busy) return;
    setBusy(true);
    try {
      await api.addColumn(boardId, name, newColType, newColType === 'formula' ? { formula: newColFormula.trim() }
        : newColType === 'mirror' ? { connectBoardId: newColMirrorBoard } : undefined);
      await reloadBoard();
      setNewColName('');
      flash(`${t('已添加列')}「${name}」`);
    } catch (e) { flash(`${t('添加列失败：')}${(e as Error).message}`); }
    finally { setBusy(false); }
  }, [boardId, newColName, newColType, newColFormula, newColMirrorBoard, busy, reloadBoard]);

  /** 新增分组 */
  const addGroup = useCallback(async () => {
    const name = newGroupName.trim();
    if (!name || busy) return;
    setBusy(true);
    try {
      await api.addGroup(boardId, name);
      await reloadBoard();
      setNewGroupName('');
      flash(`${t('已添加分组')}「${name}」，${t('去看板视图把条目拖进去')}`);
    } catch (e) { flash(`${t('添加分组失败：')}${(e as Error).message}`); }
    finally { setBusy(false); }
  }, [boardId, newGroupName, busy, reloadBoard]);

  /** 删除列（连列值一起清理，不可恢复，需二次确认） */
  const removeColumn = useCallback(async (colId: string, colName: string) => {
    if (!confirm(`${t('删除列')}「${colName}」？${t('该列所有数据会一并删除，不可恢复。')}`)) return;
    try {
      await api.deleteColumn(boardId, colId);
      await reloadBoard();
      flash(`${t('已删除列')}「${colName}」`);
    } catch (e) { flash(`${t('删除列失败：')}${(e as Error).message}`); }
  }, [boardId, reloadBoard]);

  /** 列级权限（P1-2 互斥）：editPermission 与 viewPermission 二选一生效，设一个另一个自动回 all */
  const setColumnPerm = useCallback(async (col: any, kind: 'edit' | 'view', value: 'all' | 'owner') => {
    const s: any = { ...(col.settings ?? {}) };
    delete s.editable; // 旧字段归一化
    if (kind === 'edit') { s.editPermission = value; if (value === 'owner') s.viewPermission = 'all'; }
    else { s.viewPermission = value; if (value === 'owner') s.editPermission = 'all'; }
    try {
      await api.updateColumnSettings(boardId, col.id, s);
      await reloadBoard();
      flash(value === 'owner'
        ? (kind === 'edit' ? `${t('列')}「${col.name}」${t('已限制为仅负责人编辑')}` : `${t('列')}「${col.name}」${t('已限制为仅负责人可见')}`)
        : `${t('列')}「${col.name}」${t('已解除限制')}`);
    } catch (e) { flash(`${t('修改列权限失败：')}${(e as Error).message}`); }
  }, [boardId, reloadBoard]);

  /** 单元格保存：name 走本体接口，其余走 LWW updateCell
   *  #56 智能合并重试：409 时取行最新 version → 重放保存一次；仍冲突才整板刷新 */
  /** 底层写单元格（不含多选同步），返回是否成功；批量编辑/批量改状态复用 */
  const writeCellDirect = useCallback(async (row: GridRow, field: string, value: unknown): Promise<boolean> => {
    try {
      if (field === 'name') {
        const r: any = await api.updateItem(row.id, { name: value as string });
        if (r?.version) bumpVersion(row.id, r.version);
        return true;
      }
      const { version } = await api.updateCell(row.id, field, value, row.version);
      applyPatch(row.id, field, value, version);
      return true;
    } catch (err: any) {
      if (err.message?.includes('CONFLICT') || err.code === 'CONFLICT') {
        const fresh: any = await api.item(row.id).catch(() => null);
        if (fresh?.version && fresh.version !== row.version) {
          try {
            const { version } = await api.updateCell(row.id, field, value, fresh.version);
            applyPatch(row.id, field, value, version);
            flash(t('该行已被他人修改，已自动合并保存'));
            return true;
          } catch { /* 走刷新兜底 */ }
        }
        flash(t('该行已被他人修改，正在加载最新内容…'));
        await reloadBoard();
        return false;
      } else if (String(err.message ?? err).includes('FORBIDDEN')) {
        flash(t('该列仅负责人（owner）可编辑'));
        await reloadBoard();
        return false;
      } else {
        flash(`${t('保存失败：')}${err.message ?? err}`);
        return false;
      }
    }
  }, [bumpVersion, applyPatch, reloadBoard]);

  const saveCell = useCallback(async (row: GridRow, field: string, value: unknown) => {
    if (field === '__attachments__') { await reloadBoard(); return; } // P3-2：附件上传后刷新（cell 由附件端点维护）
    const ok = await writeCellDirect(row, field, value);
    // 多选同步：编辑选中行时，把同列值同步到其他选中行（排除 name，避免重名）
    if (ok && field !== 'name' && selectedIds.size >= 2 && selectedIds.has(row.id)) {
      const others = gridRows.filter((r) => selectedIds.has(r.id) && r.id !== row.id);
      let synced = 0;
      for (const o of others) {
        try {
          const { version } = await api.updateCell(o.id, field, value, o.version);
          applyPatch(o.id, field, value, version);
          synced++;
        } catch { /* 跳过失败行 */ }
      }
      if (synced) {
        const colName = columns.find((c: any) => c.id === field)?.name ?? t('该列');
        flash(`${t('已同步')}「${colName}」${t('到')} ${synced} ${t('个选中行')}`);
      }
    }
  }, [writeCellDirect, selectedIds, gridRows, columns]);

  /** 拖拽排序落库 */
  const saveOrder = useCallback(async (orders: { id: string; position: number }[]) => {
    try { await api.reorderItems(orders); flash(t('排序已保存')); }
    catch (e) { flash(`${t('排序保存失败：')}${(e as Error).message}`); await reloadBoard(); }
  }, [reloadBoard]);

  /** 删除标签 = 停用（P0-2）：保留历史数据，旧值照常展示，只是编辑时不可再选 */
  const toggleLabelInactive = useCallback(async (col: any, label: string) => {
    const cur: string[] = col.settings?.inactiveLabels ?? [];
    const next = cur.includes(label) ? cur.filter((l: string) => l !== label) : [...cur, label];
    try {
      await api.updateColumnSettings(boardId, col.id, { ...(col.settings ?? {}), inactiveLabels: next });
      await reloadBoard();
      flash(cur.includes(label) ? `${t('已恢复标签')}「${label}」` : `${t('已停用标签')}「${label}」（${t('旧数据保留）')}`);
    } catch (e) { flash(`${t('修改标签失败：')}${(e as Error).message}`); }
  }, [boardId, reloadBoard]);

  /** 设为完成语义标签（P0-3）：doneLabels 决定哪些标签算「完成」（甘特变灰、行名删除线） */
  const toggleDoneLabel = useCallback(async (col: any, label: string) => {
    const cur = doneLabelsOf(col.settings);
    const next = cur.has(label) ? [...cur].filter((l) => l !== label) : [...cur, label];
    if (!next.length) { flash(t('至少保留一个完成语义标签')); return; }
    try {
      await api.updateColumnSettings(boardId, col.id, { ...(col.settings ?? {}), doneLabels: next });
      await reloadBoard();
      flash(`「${label}」${cur.has(label) ? t('不再算作') : t('已设为')}${t('完成状态')}`);
    } catch (e) { flash(`${t('修改失败：')}${(e as Error).message}`); }
  }, [boardId, reloadBoard]);

  /** 自定义选项（status/dropdown/tags）：添加预置选项 */
  const OPTION_COLORS = ['#579bfc', '#00c875', '#fdab3d', '#e2445c', '#9d3dd7', '#00d1d1', '#ff8a65', '#a25ddc'];
  const addColumnOption = useCallback(async (col: any, label: string) => {
    label = label.trim();
    if (!label) return;
    const s: any = { ...(col.settings ?? {}) };
    const key = col.type === 'status' ? 'labels' : 'options';
    const list: any[] = Array.isArray(s[key]) ? [...s[key]] : [];
    if (list.some((o) => (o?.label ?? o) === label)) { flash(`${t('选项')}「${label}」${t('已存在')}`); return; }
    list.push(col.type === 'status' ? { label, color: OPTION_COLORS[list.length % OPTION_COLORS.length] } : { label });
    s[key] = list;
    try {
      await api.updateColumnSettings(boardId, col.id, s);
      await reloadBoard();
      flash(`${t('已添加选项')}「${label}」`);
    } catch (e) { flash(`${t('添加选项失败：')}${(e as Error).message}`); }
  }, [boardId, reloadBoard]);

  /** 自定义选项：删除预置选项（status 同步清理 doneLabels/inactiveLabels） */
  const removeColumnOption = useCallback(async (col: any, label: string) => {
    if (!confirm(`${t('删除选项')}「${label}」？${t('已使用该选项的单元格会保留原值，但无法再选择。')}`)) return;
    const s: any = { ...(col.settings ?? {}) };
    const key = col.type === 'status' ? 'labels' : 'options';
    s[key] = (Array.isArray(s[key]) ? s[key] : []).filter((o: any) => (o?.label ?? o) !== label);
    if (col.type === 'status') {
      s.inactiveLabels = (s.inactiveLabels ?? []).filter((l: string) => l !== label);
      s.doneLabels = (s.doneLabels ?? []).filter((l: string) => l !== label);
    }
    try {
      await api.updateColumnSettings(boardId, col.id, s);
      await reloadBoard();
      flash(`${t('已删除选项')}「${label}」`);
    } catch (e) { flash(`${t('删除选项失败：')}${(e as Error).message}`); }
  }, [boardId, reloadBoard]);

  /** 自定义选项：重命名预置选项（同步 doneLabels/inactiveLabels 引用） */
  const renameColumnOption = useCallback(async (col: any, oldLabel: string, newLabel: string) => {
    newLabel = newLabel.trim();
    if (!newLabel || newLabel === oldLabel) return;
    const s: any = { ...(col.settings ?? {}) };
    const key = col.type === 'status' ? 'labels' : 'options';
    s[key] = (Array.isArray(s[key]) ? s[key] : []).map((o: any) => (o?.label ?? o) === oldLabel
      ? (col.type === 'status' ? { ...o, label: newLabel } : { label: newLabel }) : o);
    if (col.type === 'status') {
      s.inactiveLabels = (s.inactiveLabels ?? []).map((l: string) => l === oldLabel ? newLabel : l);
      s.doneLabels = (s.doneLabels ?? []).map((l: string) => l === oldLabel ? newLabel : l);
    }
    try {
      await api.updateColumnSettings(boardId, col.id, s);
      await reloadBoard();
      flash(`${t('已重命名')}「${oldLabel}」→「${newLabel}」`);
    } catch (e) { flash(`${t('重命名失败：')}${(e as Error).message}`); }
  }, [boardId, reloadBoard]);

  /** 自定义选项：status 标签改颜色 */
  const setOptionColor = useCallback(async (col: any, label: string, color: string) => {
    const s: any = { ...(col.settings ?? {}) };
    s.labels = (Array.isArray(s.labels) ? s.labels : []).map((o: any) => o.label === label ? { ...o, color } : o);
    try {
      await api.updateColumnSettings(boardId, col.id, s);
      await reloadBoard();
    } catch (e) { flash(`${t('改色失败：')}${(e as Error).message}`); }
  }, [boardId, reloadBoard]);

  /** 批量改状态（P0-4）：选中 ≥3 行时底部工具条，逐行 LWW 写入 */
  const statusCol = useMemo(() => columns.find((c: any) => c.type === 'status'), [columns]);
  // P2-2：示例条目（名称以「示例：」开头）可一键删除
  const sampleIds = useMemo(() => gridRows.filter((r) => r.name.startsWith(t('示例：'))).map((r) => r.id), [gridRows]);
  const removeSamples = useCallback(async () => {
    if (!sampleIds.length) return;
    if (!confirm(`${t('删除')} ${sampleIds.length} ${t('条示例条目？（可在回收站找回）')}`)) return;
    try {
      await api.softDelete(sampleIds);
      await reloadBoard();
      flash(`${t('已删除')} ${sampleIds.length} ${t('条示例条目')}`);
    } catch (e) { flash(`${t('删除失败：')}${(e as Error).message}`); }
  }, [sampleIds, reloadBoard]);
  const batchSetStatus = useCallback(async (label: string) => {
    if (!statusCol) return;
    const rows = gridRows.filter((r) => selectedIds.has(r.id));
    let ok = 0, fail = 0;
    for (const r of rows) {
      try { if (await writeCellDirect(r, statusCol.id, label)) ok++; else fail++; } catch { fail++; }
    }
    flash(`${t('批量改状态：成功')} ${ok}${fail ? `，${t('失败')} ${fail}` : ''}`);
  }, [statusCol, gridRows, selectedIds, writeCellDirect]);

  /** 批量编辑任意列（多选后对选中行统一写值） */
  const batchEditColumn = useCallback(async (col: any, value: unknown) => {
    const rows = gridRows.filter((r) => selectedIds.has(r.id));
    let ok = 0, fail = 0;
    for (const r of rows) {
      try { if (await writeCellDirect(r, col.id, value)) ok++; else fail++; } catch { fail++; }
    }
    flash(`${t('批量编辑')}「${col.name}」：${t('成功')} ${ok}${fail ? `，${t('失败')} ${fail}` : ''}`);
    setBatchEditOpen(false);
  }, [gridRows, selectedIds, writeCellDirect]);

  /** CSV 导出（第二十三批）：导出当前看板条目和列；#58 有筛选时仅导出筛选后行 */
  const exportRows = useCallback(() => {
    if (tableFilters.length === 0) return gridRows;
    const ids = new Set(filteredRowsRef.current.map((r) => r.id));
    const f = gridRows.filter((r) => ids.has(r.id));
    return f.length ? f : gridRows;
  }, [tableFilters, gridRows]);

  const rowToCells = (r: GridRow) => [
    r.name,
    ...columns.map((c: any) => {
      const v = r.values[c.id];
      if (v == null) return '';
      if (typeof v === 'object') return JSON.stringify(v);
      return String(v);
    }),
  ];

  /** #58 Excel 导出（xlsx）：有筛选时仅导出筛选后行 */
  const exportXLSX = useCallback(() => {
    const headers = [t('条目'), ...columns.map((c: any) => c.name)];
    const dataRows = exportRows().map(rowToCells);
    const ws = XLSX.utils.aoa_to_sheet([headers, ...dataRows]);
    ws['!cols'] = [{ wch: 28 }, ...columns.map(() => ({ wch: 16 }))];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Manday');
    XLSX.writeFile(wb, `manday-export-${Date.now()}.xlsx`);
    flash(tableFilters.length ? `${t('已导出')} Excel（${t('筛选后')} ${dataRows.length} ${t('条）')}` : t('已导出 Excel'));
  }, [exportRows, columns, tableFilters]);

  /** Excel 导入（第二十八批 → #57 两段式）：解析+映射 → 预览弹窗确认 → 逐行建条目 + 写单元格 */
  const importFileRef = useRef<HTMLInputElement>(null);
  const prepareImport = useCallback(async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const sheet = parseWorkbook(buf);
      if (!sheet.rows.length) { flash(t('导入失败：表格无数据行')); return; }
      const cols: ImportCol[] = columns.map((c: any) => ({ id: c.id, name: c.name, type: c.type, settings: c.settings }));
      const headerMap = mapHeaders(sheet.headers, cols);
      setImportPreview({ fileName: file.name, sheet, headerMap });
    } catch (e) {
      flash(`${t('导入失败：')}${(e as Error).message}`);
    }
  }, [columns]);

  /** 预览确认后真正落库：owner 对未匹配表头自动建列，再逐行写 */
  const confirmImport = useCallback(async () => {
    const p = importPreview;
    if (!p) return;
    setImportPreview(null);
    setImporting(true);
    const okRows: string[] = [];
    const failRows: string[] = [];
    try {
      let cols: ImportCol[] = columns.map((c: any) => ({ id: c.id, name: c.name, type: c.type, settings: c.settings }));
      const headerMap = { ...p.headerMap };
      const users = await loadCompanyUsers();
      // 未匹配列 → owner 自动建列（按内容推断类型）
      const missing = p.sheet.headers.filter((h) => headerMap[h] === null);
      if (missing.length && isOwner) {
        for (const h of missing) {
          const vals = p.sheet.rows.map((r) => r[h]);
          const type = inferType(vals);
          try {
            const created: any = await api.addColumn(boardId, h.trim(), type);
            cols = [...cols, { id: created.id, name: created.name, type: created.type, settings: created.settings }];
            headerMap[h] = cols[cols.length - 1];
          } catch { headerMap[h] = null; }
        }
      }
      const firstGroup = (await api.getBoard(boardId) as any)?.groups?.[0]?.id;
      for (const row of p.sheet.rows) {
        try {
          const converted = convertRow(row, headerMap, users);
          if (!converted) { failRows.push(t('(空行/无条目名)')); continue; }
          const item: any = await api.createItem(boardId, converted.name, firstGroup);
          let ver = item?.version ?? 1;
          for (const cell of converted.cells) {
            const r: any = await api.updateCell(item.id, cell.columnId, cell.value, ver);
            if (r?.version) ver = r.version;
          }
          okRows.push(converted.name);
        } catch (e) { failRows.push(`${row[t('条目')] ?? row[t('名称')] ?? row[t('任务')] ?? '?'}：${(e as Error).message}`); }
      }
      await reloadBoard();
      flash(`${t('导入完成：成功')} ${okRows.length} ${t('条')}${failRows.length ? `，${t('失败')} ${failRows.length} ${t('条')}` : ''}`);
    } catch (e) {
      flash(`${t('导入失败：')}${(e as Error).message}`);
    } finally {
      setImporting(false);
    }
  }, [importPreview, columns, boardId, isOwner, reloadBoard]);

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {/* 工具条：新建 / 批量删除 */}
      <div style={{ display: 'flex', gap: 8, padding: '10px 12px', alignItems: 'center', position: 'relative' }}>
        <button onClick={addItemRow} disabled={creating}
          style={{ padding: '6px 14px', borderRadius: 8, border: 'none', background: '#4f6ef7', color: '#fff',
            cursor: creating ? 'wait' : 'pointer', fontSize: 13, fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Icon name="plus" size={15} color="#fff" strokeWidth={2.2} />
          {creating ? t('创建中…') : t('新建条目')}
        </button>
        <button onClick={() => { setSearchOpen((v) => !v); if (searchOpen) setSearchQuery(''); }}
          style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid var(--border)', background: searchOpen ? '#e5eaff' : '#fff',
            cursor: 'pointer', fontSize: 13, color: searchOpen ? '#4f6ef7' : '#7a7f8c', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Icon name="search" size={15} />
          {t('搜索')}{searchQuery ? `：${searchQuery}` : ''}
        </button>
        {searchOpen && (
          <input autoFocus value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('搜索此 Board 的条目…')} data-board-search
            onKeyDown={(e) => { if (e.key === 'Escape') { setSearchOpen(false); setSearchQuery(''); } }}
            style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid #4f6ef7', fontSize: 13, width: 220, outline: 'none' }} />
        )}
        <button onClick={() => setPeopleFilterOpen((v) => !v)}
          style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid var(--border)', background: peopleFilter ? '#e5eaff' : '#fff',
            cursor: 'pointer', fontSize: 13, color: peopleFilter ? '#4f6ef7' : '#7a7f8c', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Icon name="users" size={15} />
          {t('成员')}{peopleFilter ? `：${companyUsers.find((u) => u.id === peopleFilter)?.name ?? ''}` : ''}
        </button>
        {peopleFilterOpen && (
          <div data-people-filter style={{ position: 'absolute', top: 48, left: 150, zIndex: 50, background: 'var(--bg-surface)', borderRadius: 10,
            boxShadow: '0 8px 28px rgba(20,30,70,.16)', padding: 6, minWidth: 150, fontSize: 13, border: '1px solid var(--border-soft)' }}>
            <div onClick={() => { setPeopleFilter(''); setPeopleFilterOpen(false); }}
              style={{ padding: '7px 10px', borderRadius: 7, cursor: 'pointer', color: peopleFilter ? '#33333f' : '#4f6ef7' }}>{t('全部成员')}</div>
            {companyUsers.map((u) => (
              <div key={u.id} onClick={() => { setPeopleFilter(u.id); setPeopleFilterOpen(false); }}
                style={{ padding: '7px 10px', borderRadius: 7, cursor: 'pointer', color: peopleFilter === u.id ? '#4f6ef7' : '#33333f' }}>
                {u.name}
              </div>
            ))}
          </div>
        )}
        <button data-filter-toolbar onClick={() => setFilterOpen(!filterOpen)}
          style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid var(--border)', background: filterOpen || tableFilters.length ? '#e5eaff' : '#fff',
            cursor: 'pointer', fontSize: 13, color: tableFilters.length ? '#4f6ef7' : '#7a7f8c', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Icon name="filter" size={15} />
          {t('筛选')}{tableFilters.length ? ` (${tableFilters.length})` : ''}
        </button>
        {filterOpen && (
          <div data-filter-popover style={{ position: 'absolute', top: 48, left: 230, zIndex: 50, background: 'var(--bg-surface)', borderRadius: 10,
            boxShadow: '0 8px 28px rgba(20,30,70,.16)', padding: 12, minWidth: 460, border: '1px solid var(--border-soft)' }}>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}>
              <b style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}><Icon name="filter" size={14} color="#4f6ef7" />{t('筛选条件')}</b>
              <button onClick={() => setFilterOpen(false)} style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', fontSize: 15, color: 'var(--text-secondary)', lineHeight: 1 }}>✕</button>
            </div>
            {tableFilters.map((f) => {
              const col = f.columnId === 'name' ? null : columns.find((c: any) => c.id === f.columnId);
              const colType: string = col?.type ?? 'text';
              const ops = operatorsFor(colType);
              const isDate = colType === 'date';
              const isNum = colType === 'number' || colType === 'formula';
              const showVal = needsValue(f.operator);
              const isBetween = f.operator === 'between';
              // 预选项：状态/多选/人员列用下拉选择而非手输
              let presetOptions: { value: string; label: string }[] | null = null;
              if (colType === 'status') {
                presetOptions = ((col?.settings?.labels ?? []) as any[]).filter((l: any) => !((col?.settings?.inactiveLabels ?? []) as string[]).includes(l.label)).map((l: any) => ({ value: l.label, label: l.label }));
              } else if (colType === 'dropdown') {
                presetOptions = ((col?.settings?.options ?? []) as any[]).map((o: any) => ({ value: o.label, label: o.label }));
              } else if (colType === 'people') {
                presetOptions = companyUsers.map((u) => ({ value: u.id, label: u.name }));
              }
              const cellStyle: CSSProperties = { width: 92, padding: '5px 6px', borderRadius: 6, border: '1px solid var(--border)', fontSize: 12 };
              return (
                <div key={f.id} data-filter-pop-row style={{ display: 'flex', gap: 5, marginBottom: 6, alignItems: 'center' }}>
                  <select data-filter-pop-col value={f.columnId} onChange={(e) => {
                    const ncid = e.target.value;
                    const nt = ncid === 'name' ? 'text' : columns.find((c: any) => c.id === ncid)?.type ?? 'text';
                    updateTableFilter(f.id, { columnId: ncid, operator: defaultOperatorFor(nt), value: '', value2: undefined });
                  }}
                    style={{ flex: 1, padding: '5px 6px', borderRadius: 6, border: '1px solid var(--border)', fontSize: 12, minWidth: 0 }}>
                    <option value="name">{t('条目')}</option>
                    {columns.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  <select data-filter-pop-op value={f.operator} onChange={(e) => updateTableFilter(f.id, { operator: e.target.value as FilterOperator })}
                    style={{ width: 86, padding: '5px 4px', borderRadius: 6, border: '1px solid var(--border)', fontSize: 12 }}>
                    {ops.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    {!ops.some((o) => o.value === f.operator) && <option value={f.operator}>{f.operator}</option>}
                  </select>
                  {showVal && !isBetween && presetOptions && (
                    <select data-filter-pop-val value={f.value} onChange={(e) => updateTableFilter(f.id, { value: e.target.value })}
                      style={cellStyle}>
                      <option value="">{t('— 选择 —')}</option>
                      {presetOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      {f.value && !presetOptions.some((o) => o.value === f.value) && <option value={f.value}>{f.value}</option>}
                    </select>
                  )}
                  {showVal && !isBetween && !presetOptions && isDate && (
                    <input data-filter-pop-val type="date" value={f.value} onChange={(e) => updateTableFilter(f.id, { value: e.target.value })} style={cellStyle} />
                  )}
                  {showVal && !isBetween && !presetOptions && isNum && (
                    <input data-filter-pop-val type="number" value={f.value} onChange={(e) => updateTableFilter(f.id, { value: e.target.value })} placeholder={t('数值')} style={cellStyle} />
                  )}
                  {showVal && !isBetween && !presetOptions && !isDate && !isNum && (
                    <input data-filter-pop-val value={f.value} onChange={(e) => updateTableFilter(f.id, { value: e.target.value })} placeholder={t('值')} style={cellStyle} />
                  )}
                  {showVal && isBetween && (
                    <>
                      {isDate
                        ? <input data-filter-pop-val type="date" value={f.value} onChange={(e) => updateTableFilter(f.id, { value: e.target.value })} style={{ ...cellStyle, width: 118 }} />
                        : <input data-filter-pop-val type="number" value={f.value} onChange={(e) => updateTableFilter(f.id, { value: e.target.value })} placeholder={t('从')} style={{ ...cellStyle, width: 78 }} />}
                      <span style={{ fontSize: 11, color: 'var(--text-faint)' }}>~</span>
                      {isDate
                        ? <input data-filter-pop-val2 type="date" value={f.value2 ?? ''} onChange={(e) => updateTableFilter(f.id, { value2: e.target.value })} style={{ ...cellStyle, width: 118 }} />
                        : <input data-filter-pop-val2 type="number" value={f.value2 ?? ''} onChange={(e) => updateTableFilter(f.id, { value2: e.target.value })} placeholder={t('到')} style={{ ...cellStyle, width: 78 }} />}
                    </>
                  )}
                  <button data-filter-pop-remove onClick={() => removeTableFilter(f.id)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#e2445c', fontSize: 14, lineHeight: 1 }}>✕</button>
                </div>
              );
            })}
            {tableFilters.length === 0 && <div style={{ fontSize: 12, color: 'var(--text-faint)', padding: '4px 0 8px' }}>{t('还没有筛选条件，点下方添加')}</div>}
            <div style={{ display: 'flex', gap: 8, marginTop: 2 }}>
              <button data-filter-pop-add onClick={addTableFilter} style={{ padding: '5px 12px', borderRadius: 6, border: '1px dashed #4f6ef7', background: 'var(--bg-app)', color: '#4f6ef7', cursor: 'pointer', fontSize: 12 }}>{t('＋ 添加条件')}</button>
              {tableFilters.length > 0 && <button data-filter-pop-clear onClick={clearTableFilters} style={{ padding: '5px 12px', borderRadius: 6, border: 'none', background: 'none', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: 12 }}>{t('清除全部')}</button>}
            </div>
          </div>
        )}
        <button data-mgr-trigger="1" onClick={() => setMgrOpen(!mgrOpen)}
          style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid var(--border)', background: mgrOpen ? '#e5eaff' : '#fff',
            cursor: 'pointer', fontSize: 13, color: mgrOpen ? '#4f6ef7' : '#7a7f8c', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Icon name="board" size={15} />
          {t('列与分组')}
        </button>
        {mgrOpen && (
          <div data-mgr-panel="1" style={{ position: 'absolute', top: 52, left: 12, zIndex: 50, background: 'var(--bg-surface)', borderRadius: 12,
            boxShadow: '0 8px 30px rgba(20,30,70,.15)', padding: 16, width: 440, maxHeight: '70vh', overflow: 'auto' }}>
            {!isOwner && (
              <div style={{ marginBottom: 10, padding: '8px 12px', background: '#fff8e6', borderRadius: 8, fontSize: 12, color: '#b8860b' }}>
                {t('仅看板负责人可修改结构（列/分组）；你可以编辑条目内容')}
              </div>
            )}
            {isOwner && (<>
            <b style={{ fontSize: 13 }}>{t('新增列')}</b>
            <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
              <input value={newColName} onChange={(e) => setNewColName(e.target.value)} placeholder={t('列名')}
                style={{ flex: 1, padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13 }} />
              <select value={newColType} onChange={(e) => setNewColType(e.target.value)}
                style={{ padding: '7px 8px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13 }}>
                <option value="text">{t('文本')}</option>
                <option value="status">{t('状态')}</option>
                <option value="people">{t('人员')}</option>
                <option value="date">{t('日期')}</option>
                <option value="number">{t('数字')}</option>
                <option value="checkbox">{t('勾选')}</option>
                <option value="formula">{t('公式')}</option>
                <option value="mirror">{t('镜像')}</option>
                <option value="dependency">{t('前置任务')}</option>
                <option value="attachment">{t('附件')}</option>
                <option value="rating">{t('星级')}</option>
                <option value="tags">{t('标签')}</option>
                <option value="longtext">{t('长文本')}</option>
              </select>
              {newColType === 'formula' && (
                <input value={newColFormula} onChange={(e) => setNewColFormula(e.target.value)} data-newcol-formula
                  placeholder={t('{列名} 引用列，支持 + - * / 比较(> < = !=) IF/AND/OR/SWITCH CONCATENATE/DAYS/FORMAT_DATE SUM/AVG/COUNT/ROUND/ABS')}
                  style={{ flex: 1.4, padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13 }} />
              )}
              {newColType === 'mirror' && (
                <select value={newColMirrorBoard} onChange={(e) => setNewColMirrorBoard(e.target.value)} data-newcol-mirror
                  style={{ padding: '7px 8px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13 }}>
                  <option value="">{t('连接看板…')}</option>
                  {boardOptions.filter((b) => b.id !== boardId).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              )}
              <button onClick={addColumn} disabled={busy || !newColName.trim() || (newColType === 'formula' && !newColFormula.trim()) || (newColType === 'mirror' && !newColMirrorBoard)}
                style={{ padding: '7px 14px', borderRadius: 8, border: 'none', background: '#4f6ef7', color: '#fff', cursor: 'pointer', fontSize: 13 }}>{t('添加')}</button>
            </div>
            </>)}
            <b style={{ fontSize: 13, display: 'block', marginTop: 14 }}>{t('现有列')}{isOwner ? t('（✕ 删除 · 编辑/查看权限二选一）') : ''}</b>
            {columns.map((c: any) => {
              const ep = c.settings?.editPermission ?? c.settings?.editable;
              const vp = c.settings?.viewPermission;
              return (
              <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 0', borderBottom: '1px solid var(--border-soft)', fontSize: 13 }}>
                <span style={{ color: 'var(--text-secondary)', fontSize: 11, width: 44 }}>{typeLabel(c.type)}</span>
                <span style={{ flex: 1 }}>{c.name}{ep === 'owner' ? ' ' : ''}{vp === 'owner' ? ' ' : ''}</span>
                {c.type === 'status' && (
                  <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap', maxWidth: 200 }} data-label-chips={c.id}>
                    {(c.settings?.labels ?? []).map((l: any) => {
                      const inactive = (c.settings?.inactiveLabels ?? []).includes(l.label);
                      const isDone = doneLabelsOf(c.settings).has(l.label);
                      const chip = soften(l.color) ?? '#d0d4e0';
                      return <span key={l.label}
                        onClick={(e) => { if (!isOwner) return; e.shiftKey ? toggleDoneLabel(c, l.label) : toggleLabelInactive(c, l.label); }}
                        onDoubleClick={() => { if (!isOwner) return; const v = prompt(t('重命名标签'), l.label); if (v && v.trim() && v.trim() !== l.label) renameColumnOption(c, l.label, v.trim()); }}
                        title={isOwner ? (inactive ? t('已停用，点恢复') : t('点击停用标签 · 双击重命名 · 点色块换色 · Shift+点设完成')) : t('仅负责人可修改标签')}
                        style={{ cursor: isOwner ? 'pointer' : 'default', fontSize: 11, padding: '1px 7px', borderRadius: 10,
                          background: `${chip}22`, color: inactive ? UI.textFaint : chip,
                          textDecoration: inactive ? 'line-through' : 'none',
                          border: isDone ? `1px solid ${TAG.done}` : 'none', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        {isOwner && <span data-option-color onClick={(e) => { e.stopPropagation(); setOptionColor(c, l.label, OPTION_COLORS[(OPTION_COLORS.indexOf(l.color) + 1) % OPTION_COLORS.length] ?? '#579bfc'); }}
                          title={t('点击换色')} style={{ width: 8, height: 8, borderRadius: '50%', background: chip, flexShrink: 0, cursor: 'pointer' }} />}
                        {l.label}{isDone ? t(' ✓') : ''}</span>;
                    })}
                    {isOwner && (
                      <input data-option-input={c.id} placeholder={t('＋ 新标签')} onKeyDown={(e) => {
                        if (e.key === 'Enter') { addColumnOption(c, (e.target as HTMLInputElement).value); (e.target as HTMLInputElement).value = ''; }
                      }} style={{ width: 66, padding: '1px 6px', borderRadius: 10, border: '1px dashed #b5bac8', fontSize: 11 }} />
                    )}
                  </div>
                )}
                {['dropdown', 'tags'].includes(c.type) && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 3, flexWrap: 'wrap', maxWidth: 220 }} data-option-editor={c.id}>
                    {(c.settings?.options ?? []).map((o: any) => {
                      const label = o?.label ?? o;
                      return <span key={label} data-option-chip={label}
                        onDoubleClick={() => { if (!isOwner) return; const v = prompt(t('重命名选项'), label); if (v && v.trim() && v.trim() !== label) renameColumnOption(c, label, v.trim()); }}
                        title={isOwner ? t('预置选项（双击重命名 · 点击 × 删除）') : t('预置选项')}
                        style={{ fontSize: 11, padding: '1px 7px', borderRadius: 10, background: 'var(--primary-soft)', color: '#4f6ef7',
                          display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        {label}
                        {isOwner && <span data-option-remove onClick={() => removeColumnOption(c, label)}
                          style={{ color: 'var(--text-faint)', fontWeight: 700, cursor: 'pointer', padding: '0 2px' }}>{t('×')}</span>}
                      </span>;
                    })}
                    {isOwner && (
                      <input data-option-input={c.id} placeholder={c.type === 'dropdown' ? t('＋ 新选项') : t('＋ 新标签')} onKeyDown={(e) => {
                        if (e.key === 'Enter') { addColumnOption(c, (e.target as HTMLInputElement).value); (e.target as HTMLInputElement).value = ''; }
                      }} style={{ width: 66, padding: '1px 6px', borderRadius: 10, border: '1px dashed #b5bac8', fontSize: 11 }} />
                    )}
                  </div>
                )}
                {isOwner && (
                  <>
                    <select data-col-editperm={c.id} value={ep === 'owner' ? 'owner' : 'all'}
                      onChange={(e) => setColumnPerm(c, 'edit', e.target.value as 'all' | 'owner')}
                      title={t('列级权限：谁可以编辑这一列（与限制查看互斥）')}
                      style={{ padding: '3px 5px', borderRadius: 7, border: '1px solid var(--border)', fontSize: 12 }}>
                      <option value="all">{t('所有人可编辑')}</option>
                      <option value="owner">{t('仅负责人编辑')}</option>
                    </select>
                    <select data-col-viewperm={c.id} value={vp === 'owner' ? 'owner' : 'all'}
                      onChange={(e) => setColumnPerm(c, 'view', e.target.value as 'all' | 'owner')}
                      title={t('列级权限：谁可以看这一列（与限制编辑互斥）')}
                      style={{ padding: '3px 5px', borderRadius: 7, border: '1px solid var(--border)', fontSize: 12 }}>
                      <option value="all">{t('所有人可见')}</option>
                      <option value="owner">{t('仅负责人可见')}</option>
                    </select>
                    <button onClick={() => removeColumn(c.id, c.name)}
                      style={{ border: 'none', background: 'none', color: '#e2445c', cursor: 'pointer', fontSize: 13 }}>✕</button>
                  </>
                )}
              </div>
              );
            })}
            {isOwner && (<>
            <b style={{ fontSize: 13, display: 'block', marginTop: 14 }}>{t('分组（双击名称重命名）')}</b>
            {groups.map((g: any) => (
              <div key={g.id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 0', borderBottom: '1px solid var(--border-soft)', fontSize: 13 }}>
                <span style={{ flex: 1 }}
                  onDoubleClick={() => {
                    const v = prompt(t('重命名分组'), g.name);
                    if (v && v.trim() && v.trim() !== g.name) {
                      api.renameGroup(boardId, g.id, v.trim()).then(reloadBoard).catch((e) => flash(`${t('重命名失败：')}${(e as Error).message}`));
                    }
                  }}
                  title={t('双击重命名')}>{g.name}</span>
                <button title={t('删除分组（条目会变为无分组）')}
                  onClick={() => {
                    if (!confirm(`${t('删除分组')}「${g.name}」？${t('组内条目将变为无分组。')}`)) return;
                    api.deleteGroup(boardId, g.id).then(reloadBoard).catch((e) => flash(`${t('删除分组失败：')}${(e as Error).message}`));
                  }}
                  style={{ border: 'none', background: 'none', color: '#e2445c', cursor: 'pointer', fontSize: 13 }}>✕</button>
              </div>
            ))}
            <b style={{ fontSize: 13, display: 'block', marginTop: 14 }}>{t('新增分组')}</b>
            <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
              <input value={newGroupName} onChange={(e) => setNewGroupName(e.target.value)} placeholder={t('分组名（看板列）')}
                style={{ flex: 1, padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13 }} />
              <button onClick={addGroup} disabled={busy || !newGroupName.trim()}
                style={{ padding: '7px 14px', borderRadius: 8, border: 'none', background: '#4f6ef7', color: '#fff', cursor: 'pointer', fontSize: 13 }}>{t('添加')}</button>
            </div>
            <div style={{ marginTop: 10, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
              {t('共')}{groups.length} {t('个分组')}<br />
              {t('状态列标签：点一下停用（旧数据保留），再点恢复；带 ✓ 边框的是「完成」语义标签')}
            </div>
            </>)}
          </div>
        )}
        {sampleIds.length > 0 && (
          <button onClick={removeSamples} data-remove-samples="1"
            style={{ padding: '6px 14px', borderRadius: 8, border: '1px dashed #b8860b', background: '#fff8e6',
              cursor: 'pointer', fontSize: 13, color: '#b8860b' }}>
            {t('删除')}{sampleIds.length} {t('条示例')}
          </button>
        )}
        <button data-auto-trigger="1" onClick={() => setAutoOpen(!autoOpen)}
          style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid var(--border)', background: autoOpen ? '#e5eaff' : '#fff',
            cursor: 'pointer', fontSize: 13, color: autoOpen ? '#4f6ef7' : '#7a7f8c', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Icon name="bolt" size={14} strokeWidth={2} />
          {t('自动化')}
        </button>
        {autoOpen && <div data-auto-panel="1"><AutomationPanel boardId={boardId} onClose={() => setAutoOpen(false)} flash={flash} /></div>}
        <button data-export-xlsx onClick={exportXLSX}
          style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg-surface)',
            cursor: 'pointer', fontSize: 13, color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Icon name="download" size={15} />
          {t('导出 Excel')}{tableFilters.length ? t('（筛选后）') : ''}
        </button>
        <input ref={importFileRef} type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) prepareImport(f);
          }} />
        <button data-import-excel onClick={() => importFileRef.current?.click()} disabled={importing}
          style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg-surface)',
            cursor: importing ? 'wait' : 'pointer', fontSize: 13, color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Icon name="upload" size={15} />
          {importing ? t('导入中…') : t('导入 Excel')}
        </button>
        <button data-views-trigger="1" onClick={() => setViewsOpen(!viewsOpen)}
          style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid var(--border)', background: viewsOpen ? '#eef1fe' : '#fff',
            cursor: 'pointer', fontSize: 13, color: viewsOpen ? '#4f6ef7' : '#7a7f8c' }}>
          {t('⧉ 视图')}{activeViewId ? `：${views.find((v) => v.id === activeViewId)?.name ?? ''}${views.find((v) => v.id === activeViewId)?.locked ? ' ' : ''}` : ''}
        </button>
        {viewsOpen && (
          <div data-views-panel="1" style={{ position: 'absolute', top: 52, left: 12, zIndex: 50, background: 'var(--bg-surface)', borderRadius: 12,
            boxShadow: '0 8px 30px rgba(20,30,70,.15)', padding: 16, width: 420, maxHeight: '70vh', overflow: 'auto' }}>
            <b style={{ fontSize: 13 }}>{t('已保存视图')}</b>
            {views.length === 0 && <div style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '8px 0' }}>{t('还没有保存的视图——先点表头排序，再起个名字保存')}</div>}
            {views.map((v) => (
              <div key={v.id} data-view-item={v.id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 0',
                borderBottom: '1px solid var(--border-soft)', fontSize: 13 }}>
                <span onClick={() => applyView(v)} title={t('点击应用视图')}
                  style={{ flex: 1, cursor: 'pointer', color: activeViewId === v.id ? '#4f6ef7' : '#1f2330', fontWeight: activeViewId === v.id ? 600 : 400 }}>
                  {v.name}{v.locked ? ' ' : ''}
                  {sortBy && v.id === activeViewId ? (sortDir === 'desc' ? ' ▼' : ' ▲') : ''}
                </span>
                {isOwner && (
                  <button onClick={() => setViewLock(v, !v.locked)} title={v.locked ? t('解锁') : t('锁定（仅负责人可改配置）')}
                    style={{ border: 'none', background: 'none', cursor: 'pointer', fontSize: 13 }}>{v.locked ? '' : ''}</button>
                )}
                <button onClick={() => setDefaultView(v)} title={t('设为我的默认视图')}
                  style={{ border: 'none', background: 'none', cursor: 'pointer', fontSize: 13, color: '#b8860b' }}>★</button>
                {!v.locked && <button onClick={() => removeView(v)} title={t('删除视图')}
                  style={{ border: 'none', background: 'none', color: '#e2445c', cursor: 'pointer', fontSize: 13 }}>✕</button>}
              </div>
            ))}
            <b style={{ fontSize: 13, display: 'block', marginTop: 12 }}>{t('保存当前排序为新视图')}</b>
            <button data-preset-views onClick={applyPresetViews} disabled={busy}
              style={{ marginTop: 8, width: '100%', padding: '8px 0', borderRadius: 8, border: '1px dashed #4f6ef7',
                background: 'var(--bg-app)', color: '#4f6ef7', cursor: busy ? 'wait' : 'pointer', fontSize: 13, fontWeight: 600 }}>
              <Icon name="sparkle" size={14} color="#4f6ef7" /> {t('一键套用预设视图集（表格/看板/日历/甘特/Workload/分析）')}
            </button>
            <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
              <input value={newViewName} onChange={(e) => setNewViewName(e.target.value)} placeholder={t('视图名')}
                style={{ flex: 1, padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13 }} />
              <button onClick={saveView} disabled={busy || !newViewName.trim()}
                style={{ padding: '7px 14px', borderRadius: 8, border: 'none', background: '#4f6ef7', color: '#fff', cursor: 'pointer', fontSize: 13 }}>{t('保存')}</button>
            </div>
            <div style={{ marginTop: 10, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
              {t('当前排序')}：{sortBy ? `${sortBy === 'name' ? t('条目') : columns.find((c: any) => c.id === sortBy)?.name ?? sortBy} ${sortDir === 'desc' ? t('降序') : t('升序')}` : t('未排序')}<br />
              {t('锁定后仅负责人可改配置 · ★ 设为我的默认视图（只影响自己）')}
            </div>
          </div>
        )}
      </div>
      {/* toast 统一走右下角全局 ToastHost（第二十批） */}      {/* #57 导入预览确认弹窗 */}
      {importPreview && (
        <div data-import-preview="1" style={{ position: 'fixed', inset: 0, background: 'rgba(15,18,30,.45)', zIndex: 200,
          display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ background: 'var(--bg-surface)', borderRadius: 12, padding: 20, width: 620, maxHeight: '80vh', overflow: 'auto',
            boxShadow: '0 12px 40px rgba(0,0,0,.25)' }}>
            <b style={{ fontSize: 15 }}>{t('导入预览 —')}{importPreview.fileName}</b>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '6px 0 10px' }}>
              {t('共')}{importPreview.sheet.rows.length} {t('行数据 · 确认后写入当前看板')}
            </div>
            <b style={{ fontSize: 13 }}>{t('列映射')}</b>
            <div style={{ margin: '6px 0 12px', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {importPreview.sheet.headers.filter((h) => h).map((h) => {
                const m = importPreview.headerMap[h];
                const tag = m === 'name' ? { text: t('→ 条目名'), bg: '#eef1fe', color: '#4f6ef7' }
                  : m ? { text: `→ ${m.name}（${typeLabel(m.type)}）`, bg: '#e6f7ef', color: '#00a25b' }
                  : isOwner ? { text: t('→ 新建列'), bg: '#fff8e6', color: '#b8860b' }
                  : { text: t('→ 忽略（无匹配列）'), bg: '#f0f1f5', color: 'var(--text-faint)' };
                return <span key={h} style={{ fontSize: 12, padding: '2px 9px', borderRadius: 9, background: tag.bg, color: tag.color }}>
                  {h} {tag.text}</span>;
              })}
            </div>
            <b style={{ fontSize: 13 }}>{t('前 5 行样例')}</b>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, margin: '6px 0 14px' }}>
              <thead><tr>{importPreview.sheet.headers.filter((h) => h).map((h) => (
                <th key={h} style={{ padding: '4px 8px', borderBottom: '1px solid var(--border)', textAlign: 'left', color: 'var(--text-secondary)' }}>{h}</th>))}</tr></thead>
              <tbody>{importPreview.sheet.rows.slice(0, 5).map((r, i) => (
                <tr key={i}>{importPreview.sheet.headers.filter((h) => h).map((h) => (
                  <td key={h} style={{ padding: '4px 8px', borderBottom: '1px solid var(--border-soft)' }}>{r[h] == null ? '' : String(r[h])}</td>))}</tr>))}</tbody>
            </table>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button data-import-cancel onClick={() => setImportPreview(null)}
                style={{ padding: '8px 18px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg-surface)', cursor: 'pointer', fontSize: 13 }}>{t('取消')}</button>
              <button data-import-confirm onClick={confirmImport} disabled={importing}
                style={{ padding: '8px 18px', borderRadius: 8, border: 'none', background: '#4f6ef7', color: '#fff',
                  cursor: importing ? 'wait' : 'pointer', fontSize: 13, fontWeight: 600 }}>
                {importing ? t('导入中…') : `${t('确认导入')} ${importPreview.sheet.rows.length} ${t('行')}`}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* toast 统一走右下角全局 ToastHost（第二十批） */}      {/* 底部浮动批量工具条（P0-4）：勾选 ≥3 行浮出 */}
      {selectedIds.size >= 3 && (
        <div data-batch-bar="1" style={{ position: 'fixed', bottom: 18, left: '50%', transform: 'translateX(-50%)',
          background: UI.text, color: '#fff', borderRadius: 12, padding: '9px 16px',
          display: 'flex', gap: 10, alignItems: 'center', boxShadow: '0 10px 30px rgba(0,0,0,.25)', zIndex: 80,
          fontSize: 13 }}>
          <span>{t('已选')}{selectedIds.size} {t('行')}</span>
          {statusCol && (
            <select data-batch-status defaultValue="" title={t('批量改状态')}
              onChange={(e) => { const v = e.target.value; if (v) { batchSetStatus(v); e.target.value = ''; } }}
              style={{ padding: '4px 8px', borderRadius: 7, border: 'none', fontSize: 12 }}>
              <option value="">{t('改状态…')}</option>
              {((statusCol.settings?.labels ?? []) as any[])
                .filter((l: any) => !((statusCol.settings?.inactiveLabels ?? []) as string[]).includes(l.label))
                .map((l: any) => <option key={l.label} value={l.label}>{l.label}</option>)}
            </select>
          )}
          <button data-batch-delete onClick={() => { deleteSelected(); }}
            style={{ border: 'none', background: 'transparent', color: '#ff9aa9', cursor: 'pointer', fontSize: 13 }}>
            {t('移入回收站')}</button>
          <button data-batch-edit onClick={() => setBatchEditOpen(true)}
            style={{ border: 'none', background: 'transparent', color: '#9db8ff', cursor: 'pointer', fontSize: 13 }}>
            {t('✎ 批量编辑')}</button>
          <button data-batch-clear onClick={() => { setSelectedIds(new Set()); setClearSignal((s) => s + 1); }}
            style={{ border: 'none', background: 'transparent', color: '#c5c9d4', cursor: 'pointer', fontSize: 13 }}>
            {t('清除选择')}</button>
        </div>
      )}
      {/* 批量编辑弹窗（任意列） */}
      {batchEditOpen && (
        <BatchEditModal columns={columns}
          onClose={() => setBatchEditOpen(false)} onApply={batchEditColumn} />
      )}
      {boardLoading ? (
        <div data-skeleton style={{ padding: '12px 12px 20px' }}>
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} style={{ height: 34, borderRadius: 6, marginBottom: 8,
              background: 'linear-gradient(90deg,#eef0f5 25%,#e2e5ec 50%,#eef0f5 75%)',
              backgroundSize: '200% 100%', animation: 'skeleton 1.2s infinite linear' }} />
          ))}
          <style>{`@keyframes skeleton { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }`}</style>
        </div>
      ) : (
        <>
          {gridRows.length === 0 && (
            <div data-empty-hint style={{ margin: 24, padding: '32px 20px', textAlign: 'center', background: '#f7f8fb',
              borderRadius: 12, border: '1px dashed #d5d9e3' }}>
              <div style={{ fontSize: 26, marginBottom: 8 }}></div>
              <b style={{ fontSize: 14 }}>{t('这个 Board 还没有条目')}</b>
              <div style={{ color: 'var(--text-secondary)', fontSize: 12, marginTop: 6 }}>
                {t('点左上角「＋ 新建条目」开始，或用「列与分组」先建状态/人员/日期列')}
              </div>
              {isOwner && columns.length === 0 && (
                <button data-quick-columns onClick={addCommonColumns}
                  style={{ marginTop: 14, padding: '8px 18px', borderRadius: 8, border: '1px dashed #4f6ef7',
                    background: 'var(--bg-app)', color: '#4f6ef7', cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
                  <Icon name="sparkle" size={14} color="#4f6ef7" /> {t('一键添加常用列（负责人 / 状态 / 截止日期）')}
                </button>
              )}
            </div>
          )}
          <BoardGrid
            rows={filteredRows}
            columns={gridColumns}
            groups={groups}
            editable={canEditContent}
            isOwner={isOwner}
            sortBy={sortBy}
            sortDir={sortDir}
            onSortChange={onSortChange}
            onOpenItem={onOpenItem}
            onEdit={saveCell}
            onOrderChange={saveOrder}
            onSelectionChange={setSelectedIds}
            clearSignal={clearSignal}
            boardId={boardId}
            filters={tableFilters}
            onFiltersChange={setTableFilters}
            onFilteredRowsChange={(rs) => { filteredRowsRef.current = rs; }}
            onAddColumn={async (name, type, settings) => {
              try {
                await api.addColumn(boardId, name, type, settings);
                await reloadBoard();
                flash(`${t('已添加列')}「${name}」`);
              } catch (e) { flash(`${t('添加列失败：')}${(e as Error).message}`); }
            }}
            onRenameColumn={async (colId, name) => {
              try {
                await api.renameColumn(boardId, colId, name);
                await reloadBoard();
                flash(`${t('已重命名为')}「${name}」`);
              } catch (e) { flash(`${t('重命名失败：')}${(e as Error).message}`); }
            }}
            onChangeColumnType={async (colId, type, settings) => {
              try {
                await api.changeColumnType(boardId, colId, type, settings);
                await reloadBoard();
                flash(`${t('列类型已更改为')}「${type}」`);
              } catch (e) { flash(`${t('更改类型失败：')}${(e as Error).message}`); }
            }}
            onDeleteColumn={async (colId) => {
              try {
                await api.deleteColumn(boardId, colId);
                await reloadBoard();
                flash(t('列已删除'));
              } catch (e) { flash(`${t('删除列失败：')}${(e as Error).message}`); }
            }}
            onDuplicateColumn={async (colId) => {
              try {
                await api.duplicateColumn(boardId, colId);
                await reloadBoard();
                flash(t('列已复制'));
              } catch (e) { flash(`${t('复制列失败：')}${(e as Error).message}`); }
            }}
            onReorderColumn={async (order) => {
              try { await api.reorderColumns(boardId, order); } catch { /* 静默，本地已换序 */ }
            }}
            onAddColumnOption={async (colId, colType, label) => {
              const col = columns.find((c: any) => c.id === colId);
              if (col) await addColumnOption(col, label);
            }}
            onRenameGroup={async (gid, name) => {
              try {
                await api.renameGroup(boardId, gid, name);
                await reloadBoard();
                flash(`${t('分组已重命名为')}「${name}」`);
              } catch (e) { flash(`${t('重命名分组失败：')}${(e as Error).message}`); }
            }}
            onAddGroup={async (name) => {
              try {
                await api.addGroup(boardId, name);
                await reloadBoard();
                flash(`${t('已添加分组')}「${name}」`);
              } catch (e) { flash(`${t('添加分组失败：')}${(e as Error).message}`); }
            }}
            onDeleteGroup={async (gid) => {
              try {
                await api.deleteGroup(boardId, gid);
                await reloadBoard();
                flash(t('分组已删除，条目已移至未分组'));
              } catch (e) { flash(`${t('删除分组失败：')}${(e as Error).message}`); }
            }}
            onDuplicateGroup={async (gid) => {
              try {
                await api.duplicateGroup(boardId, gid);
                await reloadBoard();
                flash(t('分组已复制（含条目）'));
              } catch (e) { flash(`${t('复制分组失败：')}${(e as Error).message}`); }
            }}
            onDuplicateItem={async (itemId) => {
              try {
                await api.duplicateItem(itemId);
                await reloadBoard();
                flash(t('行已复制'));
              } catch (e) { flash(`${t('复制行失败：')}${(e as Error).message}`); }
            }}
            onDeleteItem={async (itemId) => {
              try {
                await api.softDelete([itemId]);
                await reloadBoard();
                flash(t('行已移至回收站'));
              } catch (e) { flash(`${t('删除行失败：')}${(e as Error).message}`); }
            }}
            onMoveItem={async (itemId, groupId) => {
              try {
                await api.updateItem(itemId, { groupId: groupId ?? undefined });
                await reloadBoard();
                flash(t('行已移动'));
              } catch (e) { flash(`${t('移动行失败：')}${(e as Error).message}`); }
            }}
          />
        </>
      )}
    </div>
  );
}

/** 批量编辑弹窗：选列 + 按列类型输入值，应用到所有选中行 */
function BatchEditModal({ columns, onClose, onApply }: {
  columns: any[]; onClose: () => void; onApply: (col: any, value: unknown) => void;
}) {
  const editableCols = columns.filter((c: any) => !['name', 'attachment', 'formula', 'mirror', 'dependency'].includes(c.type));
  const [colId, setColId] = useState('');
  const [value, setValue] = useState('');
  const [users, setUsers] = useState<any[]>([]);
  useEffect(() => { api.listUsers().then((u: any) => setUsers(Array.isArray(u) ? u : [])).catch(() => {}); }, []);
  const col = editableCols.find((c: any) => c.id === colId);

  const apply = () => {
    if (!col) return;
    let v: unknown = value;
    if (col.type === 'number') v = value === '' ? '' : Number(value);
    if (col.type === 'checkbox') v = value === 'true';
    if (col.type === 'people') v = value ? [value] : [];
    if (col.type === 'tags') v = value ? value.split(/[,、;；]/).map((s: string) => s.trim()).filter(Boolean) : [];
    onApply(col, v);
  };

  const canApply = !!col && (col.type === 'checkbox' || col.type === 'people' || col.type === 'tags' || value !== '');

  return (
    <div data-batch-edit-modal onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,18,30,.4)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'var(--bg-surface)', borderRadius: 12, padding: 20, width: 420, maxHeight: '80vh', overflow: 'auto', boxShadow: '0 12px 40px rgba(0,0,0,.25)' }}>
        <b style={{ fontSize: 15 }}>{t('✎ 批量编辑')}</b>
        <div style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '4px 0 14px' }}>{t('将所选行的该列统一改为新值')}</div>
        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>{t('选择列')}</div>
        <select data-batch-edit-col value={colId} onChange={(e) => { setColId(e.target.value); setValue(''); }}
          style={{ width: '100%', padding: '8px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13, marginBottom: 12 }}>
          <option value="">{t('选择列…')}</option>
          {editableCols.map((c: any) => <option key={c.id} value={c.id}>{c.name}（{c.type}）</option>)}
        </select>

        {col && col.type === 'status' && (
          <select data-batch-edit-value value={value} onChange={(e) => setValue(e.target.value)}
            style={{ width: '100%', padding: '8px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13 }}>
            <option value="">{t('— 清空 —')}</option>
            {((col.settings?.labels ?? []) as any[]).filter((l: any) => !((col.settings?.inactiveLabels ?? []) as string[]).includes(l.label))
              .map((l: any) => <option key={l.label} value={l.label}>{l.label}</option>)}
          </select>
        )}
        {col && col.type === 'dropdown' && (
          <select data-batch-edit-value value={value} onChange={(e) => setValue(e.target.value)}
            style={{ width: '100%', padding: '8px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13 }}>
            <option value="">{t('— 清空 —')}</option>
            {((col.settings?.options ?? []) as any[]).map((o: any) => <option key={o.label} value={o.label}>{o.label}</option>)}
          </select>
        )}
        {col && col.type === 'people' && (
          <select data-batch-edit-value value={value} onChange={(e) => setValue(e.target.value)}
            style={{ width: '100%', padding: '8px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13 }}>
            <option value="">{t('— 清空 —')}</option>
            {users.map((u: any) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        )}
        {col && col.type === 'checkbox' && (
          <select data-batch-edit-value value={value} onChange={(e) => setValue(e.target.value)}
            style={{ width: '100%', padding: '8px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13 }}>
            <option value="true">{t('是')}</option>
            <option value="false">{t('否')}</option>
          </select>
        )}
        {col && col.type === 'date' && (
          <input data-batch-edit-value type="date" value={value} onChange={(e) => setValue(e.target.value)}
            style={{ width: '100%', padding: '8px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13 }} />
        )}
        {col && ['text', 'longtext', 'number', 'tags'].includes(col.type) && (
          <input data-batch-edit-value type={col.type === 'number' ? 'number' : 'text'} value={value} onChange={(e) => setValue(e.target.value)}
            placeholder={col.type === 'tags' ? t('逗号/顿号分隔多个标签') : t('输入新值')}
            style={{ width: '100%', padding: '8px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13 }} />
        )}

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
          <button onClick={onClose} style={{ padding: '8px 16px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg-surface)', cursor: 'pointer', fontSize: 13 }}>{t('取消')}</button>
          <button data-batch-edit-apply onClick={apply} disabled={!canApply}
            style={{ padding: '8px 16px', borderRadius: 8, border: 'none', background: canApply ? '#4f6ef7' : '#c3c8d4', color: '#fff', cursor: canApply ? 'pointer' : 'default', fontSize: 13, fontWeight: 600 }}>{t('应用')}</button>
        </div>
      </div>
    </div>
  );
}
