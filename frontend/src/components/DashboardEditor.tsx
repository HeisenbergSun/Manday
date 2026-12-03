/**
 * Dashboard 编辑页 — Monday 式 BI 工作台
 * - 网格布局：widget 可拖拽排序 + 右下角拖拽调整大小（跨列/跨行）
 * - 图表可新增 / 编辑（含切换类型）/ 删除
 * - 支持 11 种图表：数字卡(多指标)/进度/柱/饼/折线/面积/双轴/甘特/表格/排行/动态
 * - 每个 widget 可关联多个 board，跨板按「列名+类型」聚合
 */
import { useEffect, useState, useCallback, useRef } from 'react';
import { api } from '../api';
import { Icon } from './Icons';
import { t } from '../i18n';

const COLORS = ['#579bfc', '#00c875', '#fdab3d', '#e2445c', '#9d3dd7', '#00d1d1', '#ff8a65', '#a25ddc'];

/** 图表颜色主题 */
const THEMES: Record<string, string[]> = {
  default: ['#579bfc', '#00c875', '#fdab3d', '#e2445c', '#9d3dd7', '#00d1d1', '#ff8a65', '#a25ddc'],
  ocean: ['#0ea5e9', '#22d3ee', '#3b82f6', '#6366f1', '#06b6d4', '#0284c7', '#38bdf8', '#7dd3fc'],
  sunset: ['#f97316', '#f43f5e', '#fb7185', '#f59e0b', '#ef4444', '#eab308', '#fdba74', '#fca5a5'],
  forest: ['#22c55e', '#10b981', '#84cc16', '#14b8a6', '#059669', '#65a30d', '#4ade80', '#2dd4bf'],
};
const getColors = (theme?: string) => THEMES[theme ?? 'default'] ?? COLORS;

/** 数字格式化：decimals 为空/未设走默认千分位，设 0/1/2 走固定小数位 */
const fmtNum = (v: any, decimals?: number | '') => {
  const n = Number(v) || 0;
  if (decimals === '' || decimals == null) return n.toLocaleString();
  return n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
};
const WIDGET_TYPES: { type: string; label: string; icon: string; desc: string }[] = [
  { type: 'number', label: t('数字卡'), icon: 'number', desc: t('多 Board 多指标聚合') },
  { type: 'bar', label: t('柱状图'), icon: 'chart', desc: t('跨 Board 分组统计') },
  { type: 'pie', label: t('饼图'), icon: 'pie', desc: t('分组占比') },
  { type: 'line', label: t('折线图'), icon: 'line', desc: t('按日期趋势') },
  { type: 'area', label: t('面积图'), icon: 'line', desc: t('按日期趋势（填充）') },
  { type: 'combo', label: t('双轴图'), icon: 'chart', desc: t('柱 + 线双指标') },
  { type: 'gantt', label: t('甘特图'), icon: 'gantt', desc: t('条目时间条') },
  { type: 'battery', label: t('进度条'), icon: 'progress', desc: t('完成百分比') },
  { type: 'table', label: t('表格'), icon: 'table', desc: t('条目列表') },
  { type: 'rank', label: t('成员排行'), icon: 'users', desc: t('未完成负载') },
  { type: 'activity', label: t('动态流'), icon: 'activity', desc: t('近期操作') },
];

/** 仪表盘模板：一键生成一组 widget（列名按模板约定，创建时绑定用户选定的 board） */
const TEMPLATES: { name: string; icon: string; desc: string; widgets: { type: string; title: string; config: any }[] }[] = [
  {
    name: t('项目总览'), icon: 'dashboard', desc: t('进度 + 状态分布 + 预算 + 甘特 + 表格'),
    widgets: [
      { type: 'battery', title: t('完成进度'), config: {} },
      { type: 'bar', title: t('状态分布'), config: { groupBy: t('状态'), metric: 'count' } },
      { type: 'number', title: t('预算'), config: { column: t('预算'), aggs: ['sum', 'avg', 'count'] } },
      { type: 'gantt', title: t('时间安排'), config: { startColumn: t('开始日期'), endColumn: t('截止日期') } },
      { type: 'table', title: t('条目列表'), config: { limit: 20 } },
    ],
  },
  {
    name: t('团队负载'), icon: 'users', desc: t('成员排行 + 动态 + 逾期'),
    widgets: [
      { type: 'rank', title: t('成员负载排行'), config: {} },
      { type: 'activity', title: t('近期动态'), config: {} },
      { type: 'bar', title: t('状态分布'), config: { groupBy: t('状态'), metric: 'count' } },
    ],
  },
  {
    name: t('销售漏斗'), icon: 'pie', desc: t('按阶段占比 + 金额汇总 + 趋势'),
    widgets: [
      { type: 'pie', title: t('阶段占比'), config: { groupBy: t('阶段') } },
      { type: 'number', title: t('金额'), config: { column: t('金额'), aggs: ['sum', 'avg'] } },
      { type: 'line', title: t('成交趋势'), config: { dateColumn: t('成交日期') } },
    ],
  },
];

interface Widget { id: string; type: string; title: string; config: any; }

function BarChart({ data, valueKey = 'value', colors = COLORS }: { data: any[]; valueKey?: string; colors?: string[] }) {
  data = Array.isArray(data) ? data : [];
  const mx = Math.max(1, ...data.map((d) => Number(d[valueKey]) || 0));
  // 数值标签：千分位 + 数字越长字号越小 + nowrap 不换行，避免「显示不全」
  const numLabel = (v: any) => {
    const s = (Number(v) || 0).toLocaleString();
    const len = s.length;
    const fs = len > 10 ? 9 : len > 7 ? 10 : 11;
    return <span data-bar-value style={{ fontSize: fs, color: 'var(--text-secondary)', whiteSpace: 'nowrap', lineHeight: 1.2 }} title={s}>{s}</span>;
  };
  return (
    <div style={{ display: 'flex', alignItems: 'stretch', gap: 8, height: 150, padding: '8px 0 2px' }}>
      {data.map((d, i) => (
        <div key={i} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', height: '100%' }}>
          {numLabel(d[valueKey])}
          {/* 柱子区域 flex 填充：柱子高度按 value/mx 百分比随容器动态伸缩 */}
          <div style={{ flex: 1, width: '100%', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
            <div data-bar-bar style={{ width: '100%', maxWidth: 52, height: `${Math.max((Number(d[valueKey]) / mx) * 100, 2)}%`, minHeight: 3, background: colors[i % colors.length], borderRadius: '4px 4px 0 0', transition: 'height .3s' }} />
          </div>
          <span style={{ fontSize: 10, color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%', paddingTop: 4, paddingBottom: 2 }} title={d.label}>{d.label}</span>
        </div>
      ))}
      {data.length === 0 && <span style={{ color: 'var(--text-faint)', fontSize: 12 }}>{t('暂无数据')}</span>}
    </div>
  );
}

function PieChart({ data, colors = COLORS }: { data: { label: string; value: number }[]; colors?: string[] }) {
  data = Array.isArray(data) ? data : [];
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  const R = 42, C = 2 * Math.PI * R;
  let acc = 0;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
      <svg width={110} height={110} viewBox="0 0 110 110">
        <circle cx={55} cy={55} r={R} fill="none" stroke="#eef0f5" strokeWidth={16} />
        {data.map((d, i) => {
          const frac = d.value / total;
          const seg = <circle key={i} cx={55} cy={55} r={R} fill="none" stroke={colors[i % colors.length]} strokeWidth={16} strokeDasharray={`${frac * C} ${C}`} strokeDashoffset={-acc * C} transform="rotate(-90 55 55)" />;
          acc += frac; return seg;
        })}
        <text x={55} y={59} textAnchor="middle" fontSize={16} fontWeight={700} fill="#25272c">{total}</text>
      </svg>
      <div style={{ flex: 1 }}>
        {data.map((d, i) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginBottom: 4 }}>
            <span style={{ width: 9, height: 9, borderRadius: 2, background: colors[i % colors.length], flexShrink: 0 }} />
            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.label}</span>
            <b>{d.value}</b>
            <span style={{ color: 'var(--text-faint)', width: 40, textAlign: 'right' }}>{Math.round((d.value / total) * 100)}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function LineChart({ data, fill = false, colors = COLORS }: { data: { date: string; value: number }[]; fill?: boolean; colors?: string[] }) {
  data = Array.isArray(data) ? data : [];
  const W = 300, H = 110, P = 22;
  const mx = Math.max(1, ...data.map((d) => d.value));
  const step = data.length > 1 ? (W - P * 2) / (data.length - 1) : 0;
  const xy = (i: number) => ({ x: P + i * step, y: H - P - (data[i].value / mx) * (H - P * 2) });
  const pts = data.map((_, i) => `${xy(i).x},${xy(i).y}`).join(' ');
  return (
    <svg width="100%" height={130} viewBox={`0 0 ${W} ${H + 10}`} preserveAspectRatio="none">
      {[0.25, 0.5, 0.75, 1].map((f) => <line key={f} x1={P} x2={W - P} y1={H - P - f * (H - P * 2)} y2={H - P - f * (H - P * 2)} stroke="#eef0f5" strokeWidth={1} />)}
      {data.length > 1 && fill && <polygon points={`${P},${H - P} ${pts} ${W - P},${H - P}`} fill={`${colors[0]}22`} />}
      {data.length > 1 && <polyline points={pts} fill="none" stroke={colors[0]} strokeWidth={2} />}
      {data.map((d, i) => <circle key={i} cx={xy(i).x} cy={xy(i).y} r={3} fill={colors[0]} />)}
    </svg>
  );
}

function ComboChart({ data, colors = COLORS }: { data: { label: string; bar: number; line: number }[]; colors?: string[] }) {
  data = Array.isArray(data) ? data : [];
  const W = 300, H = 110, P = 22;
  const mxB = Math.max(1, ...data.map((d) => d.bar));
  const mxL = Math.max(1, ...data.map((d) => d.line));
  const step = data.length > 1 ? (W - P * 2) / data.length : 0;
  const bw = Math.min(20, step * 0.5);
  const xy = (i: number) => ({ x: P + step * i + step / 2, y: H - P - (data[i].line / mxL) * (H - P * 2) });
  const pts = data.map((_, i) => `${xy(i).x},${xy(i).y}`).join(' ');
  return (
    <svg width="100%" height={130} viewBox={`0 0 ${W} ${H + 10}`} preserveAspectRatio="none">
      {data.map((d, i) => {
        const bx = P + step * i + (step - bw) / 2;
        const bh = (d.bar / mxB) * (H - P * 2);
        return <rect key={i} x={bx} y={H - P - bh} width={bw} height={bh} rx={2} fill={colors[0]} />;
      })}
      {data.length > 1 && <polyline points={pts} fill="none" stroke={colors[3] ?? colors[0]} strokeWidth={2} />}
      {data.map((d, i) => <circle key={i} cx={xy(i).x} cy={xy(i).y} r={3} fill={colors[3] ?? colors[0]} />)}
    </svg>
  );
}

function GanttChart({ data, onOpenItem, colors = COLORS }: { data: { id: string; name: string; board: string; start: string; end: string }[]; onOpenItem?: (id: string) => void; colors?: string[] }) {
  data = Array.isArray(data) ? data : [];
  const days = data.map((d) => ({ s: new Date(d.start).getTime(), e: new Date(d.end).getTime() }));
  const min = Math.min(...days.map((d) => d.s), Date.now() - 7 * 86400000);
  const max = Math.max(...days.map((d) => d.e), Date.now() + 7 * 86400000);
  const span = Math.max(1, max - min);
  const DAY = 86400000;
  return (
    <div>
      {data.map((d, i) => (
        <div key={d.id} onClick={() => onOpenItem?.(d.id)} title={t('点击打开条目详情')}
          style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 5, cursor: 'pointer' }}>
          <span style={{ width: 90, fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.name}</span>
          <div style={{ flex: 1, height: 12, background: '#f0f1f5', borderRadius: 6, position: 'relative' }}>
            <div style={{ position: 'absolute', left: `${((days[i].s - min) / span) * 100}%`, width: `${Math.max(((days[i].e - days[i].s) / span) * 100, 3)}%`, height: '100%', background: colors[i % colors.length], borderRadius: 6 }} />
          </div>
          <span style={{ fontSize: 10, color: 'var(--text-faint)', width: 60, textAlign: 'right' }}>{d.start?.slice(5)}</span>
        </div>
      ))}
      {data.length === 0 && <span style={{ color: 'var(--text-faint)', fontSize: 12 }}>{t('暂无数据')}</span>}
    </div>
  );
}

function WidgetCard({ dashboardId, widget, onDelete, onEdit, onDuplicate, onResize, onResizePreview, onOpenItem }: {
  dashboardId: string; widget: Widget; onDelete: () => void; onEdit: () => void; onDuplicate?: () => void;
  onResize: (w: number, h: number) => void; onResizePreview?: (w: number, h: number) => void; onOpenItem?: (id: string) => void;
}) {
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState('');
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    let alive = true;
    setData(null); setErr(''); // type/config 变化时先清空，避免旧数据喂给新图表组件
    api.widgetData(dashboardId, widget.id).then((d) => { if (alive) setData(d); }).catch((e) => { if (alive) setErr((e as Error).message); });
    return () => { alive = false; };
  }, [dashboardId, widget.id, widget.type, JSON.stringify(widget.config)]);

  const title = widget.title || WIDGET_TYPES.find((t) => t.type === widget.type)?.label || widget.type;
  const boardIds = widget.config?.boardIds ?? [];
  const colors = getColors(widget.config?.theme);

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    const startX = e.clientX, startY = e.clientY;
    const startW = widget.config?.w ?? 2, startH = widget.config?.h ?? 2;
    let latest = { w: startW, h: startH };
    const onMove = (ev: MouseEvent) => {
      const w = Math.max(1, Math.min(6, startW + Math.round((ev.clientX - startX) / 80)));
      const h = Math.max(1, Math.min(4, startH + Math.round((ev.clientY - startY) / 60)));
      latest = { w, h };
      setSize({ w, h });
      onResizePreview?.(w, h);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      onResize(latest.w, latest.h);
      setSize(null);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div data-widget={widget.type} style={{ height: '100%', boxSizing: 'border-box', background: 'var(--bg-surface)', borderRadius: 12, border: '1px solid var(--border)', boxShadow: '0 1px 3px rgba(20,30,70,.06), 0 1px 2px rgba(20,30,70,.04)', padding: 14, display: 'flex', flexDirection: 'column', position: 'relative', zIndex: 0, overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <b style={{ fontSize: 13, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</b>
        <span style={{ fontSize: 11, color: 'var(--text-faint)', whiteSpace: 'nowrap' }}>{boardIds.length ? `${boardIds.length} ${t('板')}` : ''}</span>
        <span onClick={onEdit} title={t('编辑')} data-widget-edit style={{ cursor: 'pointer', color: '#4f6ef7', display: 'inline-flex' }}><Icon name="pencil" size={14} /></span>
        {onDuplicate && <span onClick={onDuplicate} title={t('复制')} data-widget-dup style={{ cursor: 'pointer', color: 'var(--text-secondary)', display: 'inline-flex' }}><Icon name="copy" size={14} /></span>}
        <span onClick={onDelete} title={t('删除')} style={{ cursor: 'pointer', color: '#e2445c', fontSize: 13 }}>✕</span>
      </div>
      <div style={{ flex: 1, overflow: 'hidden', position: 'relative', zIndex: 0 }}>
        {err && <span style={{ color: '#e2445c', fontSize: 12 }}>{t('加载失败')}</span>}
        {!data && !err && <span style={{ color: 'var(--text-faint)', fontSize: 12 }}>{t('加载中…')}</span>}
        {data && widget.type === 'number' && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            {(Array.isArray(data.items) ? data.items : [{ label: t('合计'), value: data.value }]).map((it: any) => (
              <div key={it.label}>
                <div style={{ fontSize: 26, fontWeight: 800, color: colors[0] }}>{fmtNum(it.value, widget.config?.decimals)}</div>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{it.label}</div>
              </div>
            ))}
          </div>
        )}
        {data && widget.type === 'battery' && (
          <div>{data.map((b: any) => (
            <div key={b.id} style={{ marginBottom: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 3 }}><b>{b.name}</b><span style={{ color: 'var(--text-secondary)' }}>{b.percent}%</span></div>
              <div style={{ height: 8, background: '#eef0f5', borderRadius: 4 }}><div style={{ width: `${b.percent}%`, height: '100%', borderRadius: 4, background: b.percent >= 80 ? '#00c875' : b.percent >= 40 ? '#579bfc' : '#fdab3d' }} /></div>
            </div>
          ))}</div>
        )}
        {data && widget.type === 'bar' && <BarChart data={data} colors={colors} />}
        {data && widget.type === 'pie' && <PieChart data={data} colors={colors} />}
        {data && widget.type === 'line' && <LineChart data={data} colors={colors} />}
        {data && widget.type === 'area' && <LineChart data={data} fill colors={colors} />}
        {data && widget.type === 'combo' && <ComboChart data={data} colors={colors} />}
        {data && widget.type === 'gantt' && <GanttChart data={data} onOpenItem={onOpenItem} colors={colors} />}
        {data && widget.type === 'table' && (
          <div>{data.map((r: any) => (
            <div key={r.id} onClick={() => onOpenItem?.(r.id)} title={t('点击打开条目详情')}
              style={{ display: 'flex', gap: 8, fontSize: 12, padding: '4px 0', borderBottom: '1px solid #f5f6fa', cursor: 'pointer' }}>
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
              <span style={{ color: 'var(--text-faint)', fontSize: 11 }}>{r.board}</span>
            </div>
          ))}</div>
        )}
        {data && widget.type === 'rank' && (
          <div>{data.map((r: any, i: number) => (
            <div key={r.name} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, marginBottom: 4 }}>
              <span style={{ color: 'var(--text-faint)', width: 16 }}>{i + 1}</span><b style={{ flex: 1 }}>{r.name}</b><span style={{ color: 'var(--text-secondary)' }}>{r.cnt} {t('条')}</span>
            </div>
          ))}</div>
        )}
        {data && widget.type === 'activity' && (
          <div>{data.map((a: any, i: number) => (
            <div key={i} style={{ fontSize: 12, marginBottom: 5, display: 'flex', gap: 5 }}>
              <b>{a.actor}</b><span style={{ color: 'var(--text-secondary)' }}>{a.action.replace(/item\.|board\./g, '')}</span>
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.target}</span>
            </div>
          ))}</div>
        )}
      </div>
      {/* 右下角调整大小手柄（SVG 图标，避免字体缺字形显示成方框；z-index 限制在卡片内） */}
      <span onMouseDown={startResize} draggable={false} title={t('拖动调整大小')} data-widget-resize
        style={{ position: 'absolute', right: 4, bottom: 4, width: 18, height: 18, cursor: 'nwse-resize',
          background: '#f2f4fa', border: '1px solid #c3c8d4', borderRadius: 5, display: 'flex',
          alignItems: 'center', justifyContent: 'center', zIndex: 2, touchAction: 'none' }}>
        <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
          <path d="M1 10 L10 1 M5 10 L10 5 M9 10 L10 9" stroke="#7a7f8c" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </span>
      {/* 调整大小时的尺寸提示 */}
      {size && (
        <div style={{ position: 'absolute', right: 28, bottom: 6, background: '#3a3f4d', color: '#fff',
          borderRadius: 6, padding: '2px 8px', fontSize: 11, zIndex: 3, pointerEvents: 'none' }}>
          {size.w} × {size.h}
        </div>
      )}
    </div>
  );
}

export function DashboardEditor({ dashboardId, onBack, onOpenItem }: { dashboardId: string; onBack: () => void; onOpenItem?: (id: string) => void }) {
  const [dash, setDash] = useState<{ id: string; name: string; widgets: Widget[] } | null>(null);
  const [boards, setBoards] = useState<any[]>([]);
  const [editing, setEditing] = useState<Widget | null | 'new'>(null);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [err, setErr] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [dashName, setDashName] = useState('');
  const [resizePreview, setResizePreview] = useState<{ id: string; w: number; h: number } | null>(null);
  const slotRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const load = useCallback(() => {
    api.getDashboard(dashboardId).then((d) => setDash(d)).catch((e) => setErr((e as Error).message));
  }, [dashboardId]);
  useEffect(() => { load(); api.getBoards().then((d) => setBoards(Array.isArray(d) ? d : [])).catch(() => {}); }, [load]);

  const applyTemplate = async (template: { widgets: { type: string; title: string; config: any }[] }, boardId: string) => {
    for (const w of template.widgets) {
      const config = { ...w.config };
      if (boardId) config.boardIds = [boardId];
      await api.addWidget(dashboardId, { type: w.type, title: w.title, config }).catch(() => {});
    }
    setTemplateOpen(false);
    load();
  };

  const removeWidget = async (wid: string) => {
    if (!confirm(t('删除这个图表？'))) return;
    await api.deleteWidget(dashboardId, wid).catch(() => {});
    load();
  };

  const duplicateWidget = async (wid: string) => {
    await api.duplicateWidget(dashboardId, wid).catch(() => {});
    load();
  };

  const saveWidget = async (type: string, title: string, config: any) => {
    if (editing === 'new') await api.addWidget(dashboardId, { type, title, config }).catch((e) => alert(`${t('添加失败：')}${(e as Error).message}`));
    else if (editing && typeof editing === 'object') await api.updateWidget(dashboardId, editing.id, { type, title, config }).catch((e) => alert(`${t('保存失败：')}${(e as Error).message}`));
    setEditing(null); load();
  };

  const resizeWidget = async (w: Widget, nw: number, nh: number) => {
    setResizePreview(null);
    await api.updateWidget(dashboardId, w.id, { config: { ...w.config, w: nw, h: nh } }).catch(() => {});
    load();
  };

  // 计算调整大小预览虚线框的像素位置（锚定 widget 左上角，按格子尺寸等比换算）
  const GAP = 14;
  const previewBox = (() => {
    if (!resizePreview) return null;
    const el = slotRefs.current[resizePreview.id];
    const wgt = dash?.widgets.find((x) => x.id === resizePreview.id);
    const oldW = wgt?.config?.w ?? 2, oldH = wgt?.config?.h ?? 2;
    if (!el || !el.offsetWidth || !el.offsetHeight) return null;
    const cellW = (el.offsetWidth - (oldW - 1) * GAP) / oldW;
    const cellH = (el.offsetHeight - (oldH - 1) * GAP) / oldH;
    return {
      left: el.offsetLeft,
      top: el.offsetTop,
      width: cellW * resizePreview.w + (resizePreview.w - 1) * GAP,
      height: cellH * resizePreview.h + (resizePreview.h - 1) * GAP,
      w: resizePreview.w,
      h: resizePreview.h,
    };
  })();

  const dropWidget = async (fromId: string, toId: string) => {
    const list = dash?.widgets ?? [];
    const from = list.findIndex((x) => x.id === fromId);
    const to = list.findIndex((x) => x.id === toId);
    if (from < 0 || to < 0 || from === to) return;
    const next = [...list];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setDash((d) => d ? { ...d, widgets: next } : d);
    await api.reorderWidgets(dashboardId, next.map((x) => x.id)).catch(() => {});
  };

  const startRename = () => { setDashName(dash?.name ?? ''); setRenaming(true); };
  const commitRename = async () => {
    setRenaming(false);
    const name = dashName.trim();
    if (!name || name === dash?.name) return;
    await api.renameDashboard(dashboardId, name).catch(() => {});
    load();
  };

  return (
    <div style={{ padding: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <button onClick={onBack} style={{ border: 'none', background: 'none', cursor: 'pointer', fontSize: 14, color: 'var(--text-secondary)' }}>←</button>
        {renaming ? (
          <input data-dash-rename-input autoFocus value={dashName} onChange={(e) => setDashName(e.target.value)} onBlur={commitRename}
            onKeyDown={(e) => { if (e.key === 'Enter') commitRename(); if (e.key === 'Escape') setRenaming(false); }}
            style={{ fontSize: 17, fontWeight: 700, padding: '3px 8px', borderRadius: 8, border: '1px solid #4f6ef7', outline: 'none', color: 'var(--text-primary)' }} />
        ) : (
          <b data-dash-rename onClick={startRename} title={t('点击重命名')}
            style={{ fontSize: 17, display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'text' }}>
            <Icon name="dashboard" size={18} color="#4f6ef7" />{dash?.name ?? t('仪表盘')}
            <Icon name="pencil" size={13} color="#a0a4b1" />
          </b>
        )}
        <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{dash?.widgets.length ?? 0} {t('个图表 · 拖拽排序 · 右下角调整大小')}</span>
        <button data-add-widget onClick={() => setEditing('new')}
          style={{ marginLeft: 'auto', padding: '8px 16px', borderRadius: 8, border: 'none', background: '#4f6ef7', color: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
          {t('＋ 添加图表')}
        </button>
      </div>
      {err && <div style={{ color: '#e2445c', fontSize: 12, marginBottom: 10 }}>{err}</div>}
      {dash?.widgets.length === 0 && (
        <div style={{ padding: 60, textAlign: 'center', color: 'var(--text-secondary)', fontSize: 14 }}>
          {t('还没有图表——点「＋ 添加图表」手动搭建，或')}
          <button data-template-trigger onClick={() => setTemplateOpen(true)}
            style={{ border: 'none', background: 'none', color: '#4f6ef7', cursor: 'pointer', fontSize: 14, fontWeight: 600, textDecoration: 'underline' }}>
            {t('从模板快速创建')}
          </button>
        </div>
      )}
      <div data-dash-grid style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gridAutoRows: 104, gap: 14, position: 'relative' }}>
        {(dash?.widgets ?? []).map((w) => (
          <div key={w.id} data-widget-slot draggable ref={(el) => { slotRefs.current[w.id] = el; }}
            onDragStart={(e) => {
              // 拖拽源是 resize 手柄时，取消排序拖拽，让 resize 的 mousemove 正常触发
              if ((e.target as HTMLElement).closest('[data-widget-resize]')) { e.preventDefault(); return; }
              e.dataTransfer.setData('text/plain', w.id);
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); dropWidget(e.dataTransfer.getData('text/plain'), w.id); }}
            style={{ gridColumn: `span ${w.config?.w ?? 2}`, gridRow: `span ${w.config?.h ?? 2}`, minWidth: 0, overflow: 'hidden' }}>
            <WidgetCard dashboardId={dashboardId} widget={w}
              onDelete={() => removeWidget(w.id)} onEdit={() => setEditing(w)} onDuplicate={() => duplicateWidget(w.id)}
              onResize={(nw, nh) => resizeWidget(w, nw, nh)}
              onResizePreview={(nw, nh) => setResizePreview({ id: w.id, w: nw, h: nh })}
              onOpenItem={onOpenItem} />
          </div>
        ))}
        {/* 调整大小预览虚线框：锚定左上角，实时显示将要覆盖的格子范围 */}
        {previewBox && (
          <div data-resize-preview style={{
            position: 'absolute', left: previewBox.left, top: previewBox.top,
            width: previewBox.width, height: previewBox.height, boxSizing: 'border-box',
            border: '2px dashed #4f6ef7', borderRadius: 12, background: 'rgba(79,110,247,0.06)',
            pointerEvents: 'none', zIndex: 5, display: 'flex', alignItems: 'flex-end', justifyContent: 'flex-end', padding: 6,
          }}>
            <span style={{ background: '#4f6ef7', color: '#fff', borderRadius: 6, padding: '1px 7px', fontSize: 11, fontWeight: 600 }}>
              {previewBox.w} × {previewBox.h}
            </span>
          </div>
        )}
      </div>
      {editing && (
        <WidgetConfigModal boards={boards} initial={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)} onSave={saveWidget} />
      )}
      {templateOpen && (
        <TemplateModal boards={boards} onClose={() => setTemplateOpen(false)} onCreate={applyTemplate} />
      )}
    </div>
  );
}

/** 模板选择弹窗：选模板 + 绑定数据源 board，批量生成 widget */
function TemplateModal({ boards, onClose, onCreate }: {
  boards: any[]; onClose: () => void; onCreate: (t: { widgets: { type: string; title: string; config: any }[] }, boardId: string) => void;
}) {
  const [boardId, setBoardId] = useState('');
  return (
    <div data-template-modal onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,18,30,.4)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 560, maxHeight: '88vh', overflow: 'auto', background: 'var(--bg-surface)', borderRadius: 14, padding: 22 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <b style={{ fontSize: 15 }}>{t('从模板创建')}</b>
          <button onClick={onClose} style={{ border: 'none', background: 'none', cursor: 'pointer', fontSize: 16 }}>✕</button>
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>{t('数据源 Board（模板图表将绑定到这个 Board）')}</div>
        <select value={boardId} onChange={(e) => setBoardId(e.target.value)}
          style={{ width: '100%', padding: '9px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13, marginBottom: 16 }}>
          <option value="">{t('选择 Board…')}</option>
          {boards.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        {TEMPLATES.map((tpl) => (
          <div key={tpl.name} data-template={tpl.name} onClick={() => { if (boardId) onCreate(tpl, boardId); }}
            style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 14, border: '1px solid var(--border)', borderRadius: 10, cursor: boardId ? 'pointer' : 'not-allowed', marginBottom: 10, opacity: boardId ? 1 : 0.55 }}>
            <Icon name={tpl.icon} size={22} color="#4f6ef7" />
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 14, fontWeight: 600 }}>{tpl.name}</div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{tpl.desc}</div>
            </div>
            <span style={{ color: '#4f6ef7', fontSize: 13 }}>{t('创建 →')}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** 编辑弹窗内的实时预览：根据 type + data 渲染对应图表 */
function PreviewPane({ type, data, loading, error, decimals, theme }: { type: string; data: any; loading: boolean; error: string; decimals?: number | ''; theme?: string }) {
  const arr = (d: any) => Array.isArray(d) ? d : [];
  const colors = getColors(theme);
  if (!type) return <div style={{ color: 'var(--text-faint)', fontSize: 12, textAlign: 'center', padding: 18 }}>{t('选择图表类型后实时预览')}</div>;
  if (loading) return <div style={{ color: 'var(--text-faint)', fontSize: 12, textAlign: 'center', padding: 18 }}>{t('预览加载中…')}</div>;
  if (error) return <div style={{ color: 'var(--text-faint)', fontSize: 12, textAlign: 'center', padding: 18 }}>{t('暂无可预览数据')}</div>;
  if (type === 'number') return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
      {(Array.isArray(data?.items) ? data.items : [{ label: t('合计'), value: data?.value }]).map((it: any) => (
        <div key={it.label}>
          <div style={{ fontSize: 22, fontWeight: 800, color: colors[0] }}>{fmtNum(it.value, decimals)}</div>
          <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{it.label}</div>
        </div>
      ))}
    </div>
  );
  if (type === 'battery') return <div>{arr(data).map((b: any) => (
    <div key={b.id} style={{ marginBottom: 7 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 3 }}><b>{b.name}</b><span style={{ color: 'var(--text-secondary)' }}>{b.percent}%</span></div>
      <div style={{ height: 8, background: '#eef0f5', borderRadius: 4 }}><div style={{ width: `${b.percent}%`, height: '100%', borderRadius: 4, background: b.percent >= 80 ? '#00c875' : b.percent >= 40 ? '#579bfc' : '#fdab3d' }} /></div>
    </div>
  ))}</div>;
  if (type === 'bar') return <BarChart data={data} colors={colors} />;
  if (type === 'pie') return <PieChart data={data} colors={colors} />;
  if (type === 'line') return <LineChart data={data} colors={colors} />;
  if (type === 'area') return <LineChart data={data} fill colors={colors} />;
  if (type === 'combo') return <ComboChart data={data} colors={colors} />;
  if (type === 'gantt') return <GanttChart data={data} colors={colors} />;
  if (type === 'table') return <div>{arr(data).map((r: any) => (
    <div key={r.id} style={{ display: 'flex', gap: 8, fontSize: 12, padding: '3px 0', borderBottom: '1px solid #f5f6fa' }}>
      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
      <span style={{ color: 'var(--text-faint)', fontSize: 11 }}>{r.board}</span>
    </div>
  ))}</div>;
  if (type === 'rank') return <div>{arr(data).map((r: any, i: number) => (
    <div key={r.name} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, marginBottom: 3 }}>
      <span style={{ color: 'var(--text-faint)', width: 16 }}>{i + 1}</span><b style={{ flex: 1 }}>{r.name}</b><span style={{ color: 'var(--text-secondary)' }}>{r.cnt} {t('条')}</span>
    </div>
  ))}</div>;
  if (type === 'activity') return <div>{arr(data).map((a: any, i: number) => (
    <div key={i} style={{ fontSize: 12, marginBottom: 4, display: 'flex', gap: 5 }}>
      <b>{a.actor}</b><span style={{ color: 'var(--text-secondary)' }}>{a.action?.replace(/item\.|board\./g, '')}</span>
      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.target}</span>
    </div>
  ))}</div>;
  return <div style={{ color: 'var(--text-faint)', fontSize: 12, textAlign: 'center', padding: 18 }}>{t('暂无可预览数据')}</div>;
}

function WidgetConfigModal({ boards, initial, onClose, onSave }: {
  boards: any[]; initial: Widget | null; onClose: () => void; onSave: (type: string, title: string, config: any) => void;
}) {
  const isEdit = !!initial;
  const [type, setType] = useState<string>(initial?.type ?? '');
  const [title, setTitle] = useState(initial?.title ?? '');
  const [boardIds, setBoardIds] = useState<string[]>(initial?.config?.boardIds ?? []);
  const [groupBy, setGroupBy] = useState(initial?.config?.groupBy ?? '');
  const [metric, setMetric] = useState<'count' | 'sum' | 'avg'>(initial?.config?.metric ?? 'count');
  const [metricColumn, setMetricColumn] = useState(initial?.config?.metricColumn ?? '');
  const [column, setColumn] = useState(initial?.config?.column ?? '');
  const [aggs, setAggs] = useState<string[]>(initial?.config?.aggs ?? ['sum']);
  const [dateColumn, setDateColumn] = useState(initial?.config?.dateColumn ?? '');
  const [startColumn, setStartColumn] = useState(initial?.config?.startColumn ?? '');
  const [endColumn, setEndColumn] = useState(initial?.config?.endColumn ?? '');
  const [limit, setLimit] = useState(initial?.config?.limit ?? 20);
  const [decimals, setDecimals] = useState<number | ''>(initial?.config?.decimals ?? '');
  const [theme, setTheme] = useState<string>(initial?.config?.theme ?? 'default');
  const [colNames, setColNames] = useState<{ cat: string[]; num: string[]; date: string[] }>({ cat: [], num: [], date: [] });
  const [preview, setPreview] = useState<any>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewErr, setPreviewErr] = useState('');

  useEffect(() => {
    if (!boardIds.length) { setColNames({ cat: [], num: [], date: [] }); return; }
    let alive = true;
    Promise.all(boardIds.map((id) => api.getBoard(id).catch(() => null))).then((list) => {
      if (!alive) return;
      const cat = new Set<string>(), num = new Set<string>(), date = new Set<string>();
      for (const d of list) for (const c of (d?.columns ?? [])) {
        if (['status', 'dropdown', 'tags', 'people', 'text'].includes(c.type)) cat.add(c.name);
        else if (c.type === 'number') num.add(c.name);
        else if (c.type === 'date') date.add(c.name);
      }
      setColNames({ cat: [...cat], num: [...num], date: [...date] });
    }).catch(() => {});
    return () => { alive = false; };
  }, [JSON.stringify(boardIds)]);

  const toggleBoard = (id: string) => setBoardIds((s) => s.includes(id) ? s.filter((x) => x !== id) : [...s, id]);
  const toggleAgg = (a: string) => setAggs((s) => s.includes(a) ? s.filter((x) => x !== a) : [...s, a]);

  const needsBoard = ['number', 'battery', 'bar', 'pie', 'line', 'area', 'combo', 'gantt', 'table'].includes(type);
  const canSave = type && (['rank', 'activity'].includes(type) || boardIds.length)
    && (type !== 'number' || column)
    && (type !== 'bar' || groupBy) && (type !== 'bar' || metric !== 'sum' || metricColumn)
    && (type !== 'pie' || groupBy) && (type !== 'pie' || metric !== 'sum' || metricColumn)
    && (type !== 'combo' || (groupBy && metricColumn))
    && (type !== 'line' && type !== 'area' || dateColumn)
    && (type !== 'line' && type !== 'area' || metric === 'count' || metricColumn)
    && (type !== 'gantt' || startColumn);

  const buildConfig = () => {
    const cfg: any = { boardIds };
    if (type === 'number') { cfg.column = column; cfg.aggs = aggs; cfg.decimals = decimals; }
    if (type === 'bar') { cfg.groupBy = groupBy; cfg.metric = metric; if (metric === 'sum') cfg.metricColumn = metricColumn; cfg.limit = limit; }
    if (type === 'pie') { cfg.groupBy = groupBy; cfg.metric = metric; if (metric === 'sum') cfg.metricColumn = metricColumn; cfg.limit = limit; }
    if (type === 'line' || type === 'area') { cfg.dateColumn = dateColumn; cfg.metric = metric; if (metric !== 'count') cfg.metricColumn = metricColumn; }
    if (type === 'combo') { cfg.groupBy = groupBy; cfg.metricColumn = metricColumn; cfg.limit = limit; }
    if (type === 'gantt') { cfg.startColumn = startColumn; cfg.endColumn = endColumn; }
    if (type === 'table') cfg.limit = limit;
    if (['number', 'bar', 'pie', 'line', 'area', 'combo', 'gantt'].includes(type)) cfg.theme = theme;
    return cfg;
  };

  // 实时预览：配置变化后防抖取数
  useEffect(() => {
    setPreview(null); setPreviewErr('');
    if (!type || !canSave) { setPreviewLoading(false); return; }
    setPreviewLoading(true);
    const t = setTimeout(() => {
      api.previewWidget(type, buildConfig())
        .then((d) => { setPreview(d); setPreviewErr(''); })
        .catch(() => { setPreview(null); setPreviewErr('no-data'); })
        .finally(() => setPreviewLoading(false));
    }, 350);
    return () => clearTimeout(t);
  }, [type, JSON.stringify(boardIds), groupBy, metric, metricColumn, column, JSON.stringify(aggs), dateColumn, startColumn, endColumn, limit, decimals, theme]);

  const select = (v: string, onChange: (s: string) => void, opts: string[], placeholder: string) => (
    <select value={v} onChange={(e) => onChange(e.target.value)} style={{ width: '100%', padding: '8px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13 }}>
      <option value="">{placeholder}</option>
      {opts.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );
  const field = (label: string, el: React.ReactNode) => (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>{label}</div>
      {el}
    </div>
  );

  return (
    <div data-widget-modal onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,18,30,.4)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 640, maxHeight: '88vh', overflow: 'auto', background: 'var(--bg-surface)', borderRadius: 14, padding: 22 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <b style={{ fontSize: 15 }}>{isEdit ? t('编辑图表') : t('添加图表')}</b>
          <button onClick={onClose} style={{ border: 'none', background: 'none', cursor: 'pointer', fontSize: 16 }}>✕</button>
        </div>

        {/* 类型选择：新建与编辑均可切换 */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 8, marginBottom: 16 }}>
          {WIDGET_TYPES.map((t) => (
            <div key={t.type} data-widget-type={t.type} onClick={() => setType(t.type)}
              style={{ padding: 10, border: type === t.type ? '2px solid #4f6ef7' : '1px solid var(--border)', borderRadius: 10, cursor: 'pointer', textAlign: 'center', background: type === t.type ? '#eef1fe' : '#fafbfd' }}>
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 2 }}><Icon name={t.icon} size={20} color={type === t.type ? '#4f6ef7' : '#5a6072'} /></div>
              <div style={{ fontSize: 11, fontWeight: 600, marginTop: 4 }}>{t.label}</div>
            </div>
          ))}
        </div>

        {field(t('标题'), <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('可选')} style={{ width: '100%', padding: '8px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13 }} />)}

        {needsBoard && field(t('数据源 Board（可多选，跨 Board 按同名列聚合）'), (
          <div style={{ maxHeight: 150, overflow: 'auto', border: '1px solid var(--border)', borderRadius: 8, padding: 6 }}>
            {boards.map((b) => (
              <label key={b.id} data-board-option={b.name} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 8px', fontSize: 13, cursor: 'pointer', borderRadius: 6 }}>
                <input type="checkbox" checked={boardIds.includes(b.id)} onChange={() => toggleBoard(b.id)} />
                <span>{b.name}</span>
              </label>
            ))}
            {boards.length === 0 && <span style={{ color: 'var(--text-faint)', fontSize: 12, padding: 6 }}>{t('暂无 Board')}</span>}
          </div>
        ))}

        {type === 'number' && (
          <>
            {field(t('数值列'), select(column, setColumn, colNames.num, t('数值列（跨板同名）')))}
            {field(t('指标（多选）'), (
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {['sum', 'avg', 'count', 'min', 'max'].map((a) => (
                  <label key={a} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 13, cursor: 'pointer' }}>
                    <input type="checkbox" checked={aggs.includes(a)} onChange={() => toggleAgg(a)} />
                    {({ sum: t('合计'), avg: t('平均'), count: t('计数'), min: t('最小'), max: t('最大') } as any)[a]}
                  </label>
                ))}
              </div>
            ))}
            {field(t('小数位'), select(String(decimals), (s) => setDecimals(s === '' ? '' : Number(s)), ['0', '1', '2'], t('自动')))}
          </>
        )}

        {type === 'bar' && (
          <>
            {field(t('分组列'), select(groupBy, setGroupBy, colNames.cat, t('分组列（状态/多选/人员等）')))}
            <div style={{ display: 'flex', gap: 8 }}>
              <div style={{ flex: 1 }}>{field(t('指标'), select(metric as string, (s) => setMetric(s as any), ['count', 'sum'], t('指标')))}</div>
              {metric === 'sum' && <div style={{ flex: 1 }}>{field(t('数值列'), select(metricColumn, setMetricColumn, colNames.num, t('数值列')))}</div>}
            </div>
            {field(t('显示条数（Top N）'), select(String(limit), (s) => setLimit(Number(s)), ['5', '10', '20', '30', '50'], t('条数')))}
          </>
        )}

        {type === 'pie' && (
          <>
            {field(t('分组列'), select(groupBy, setGroupBy, colNames.cat, t('分组列')))}
            <div style={{ display: 'flex', gap: 8 }}>
              <div style={{ flex: 1 }}>{field(t('指标'), select(metric, (s) => setMetric(s as any), ['count', 'sum'], t('指标')))}</div>
              {metric === 'sum' && <div style={{ flex: 1 }}>{field(t('数值列'), select(metricColumn, setMetricColumn, colNames.num, t('数值列')))}</div>}
            </div>
            {field(t('显示条数（Top N）'), select(String(limit), (s) => setLimit(Number(s)), ['5', '10', '20', '30', '50'], t('条数')))}
          </>
        )}

        {(type === 'line' || type === 'area') && (
          <>
            {field(t('日期列'), select(dateColumn, setDateColumn, colNames.date, t('日期列（跨板同名）')))}
            <div style={{ display: 'flex', gap: 8 }}>
              <div style={{ flex: 1 }}>{field(t('聚合方式'), select(metric, (s) => setMetric(s as any), ['count', 'sum', 'avg'], t('聚合方式')))}</div>
              {metric !== 'count' && <div style={{ flex: 1 }}>{field(t('数值列'), select(metricColumn, setMetricColumn, colNames.num, t('数值列')))}</div>}
            </div>
          </>
        )}

        {type === 'combo' && (
          <>
            {field(t('分组列（柱）'), select(groupBy, setGroupBy, colNames.cat, t('分组列')))}
            {field(t('数值列（线）'), select(metricColumn, setMetricColumn, colNames.num, t('数值列')))}
            {field(t('显示条数（Top N）'), select(String(limit), (s) => setLimit(Number(s)), ['5', '10', '20', '30', '50'], t('条数')))}
          </>
        )}

        {type === 'gantt' && (
          <>
            {field(t('开始日期列'), select(startColumn, setStartColumn, colNames.date, t('开始日期列')))}
            {field(t('结束日期列（可选）'), select(endColumn, setEndColumn, colNames.date, t('结束日期列')))}
          </>
        )}

        {type === 'table' && field(t('显示条数'), select(String(limit), (s) => setLimit(Number(s)), ['10', '20', '50'], t('条数')))}

        {['number', 'bar', 'pie', 'line', 'area', 'combo', 'gantt'].includes(type) && field(t('颜色主题'), (
          <select data-widget-theme value={theme} onChange={(e) => setTheme(e.target.value)} style={{ width: '100%', padding: '8px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13 }}>
            <option value="default">{t('默认蓝')}</option>
            <option value="ocean">{t('海洋蓝')}</option>
            <option value="sunset">{t('日落橙')}</option>
            <option value="forest">{t('森林绿')}</option>
          </select>
        ))}

        {type && (
          <div data-widget-preview style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12, background: 'var(--bg-app)', marginTop: 4 }}>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8, fontWeight: 600 }}>{t('实时预览')}</div>
            <PreviewPane type={type} data={preview} loading={previewLoading} error={previewErr} decimals={decimals} theme={theme} />
          </div>
        )}

        <button data-widget-save disabled={!canSave}
          onClick={() => onSave(type, title.trim() || WIDGET_TYPES.find((t) => t.type === type)?.label || '', buildConfig())}
          style={{ marginTop: 18, width: '100%', padding: 11, borderRadius: 9, border: 'none', background: canSave ? '#4f6ef7' : '#c3c8d4', color: '#fff', cursor: canSave ? 'pointer' : 'default', fontSize: 14, fontWeight: 600 }}>
          {isEdit ? t('保存') : t('添加')}
        </button>
      </div>
    </div>
  );
}
