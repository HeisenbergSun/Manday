/**
 * 通知铃铛 + 全局搜索（Cmd+K 面板雏形）
 */
import { useEffect, useState, useRef } from 'react';
import { api } from '../api';
import { Icon } from './Icons';
import { useT } from '../i18n';

export function NotificationBell() {
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<any[]>([]);
  const [centerOpen, setCenterOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const t = useT();

  useEffect(() => {
    const load = async () => {
      try {
        const r: any = await api.unread();
        setCount(Number(r?.count) || 0);
        setItems(Array.isArray(r?.items) ? r.items : []);
      } catch { /* 接口未就绪/未登录时不打扰用户 */ }
    };
    load();
    const t = setInterval(load, 60_000);        // 未读轮询兜底；实时推送走 WS
    return () => clearInterval(t);
  }, []);

  // 点击铃铛/弹窗外部区域时自动关闭弹窗
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (rootRef.current && !rootRef.current.contains(t)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // 点击通知项：跳转到对应条目（payload 含 itemId + boardId）
  const openItem = (n: any) => {
    const p = n.payload ?? {};
    if (!p.itemId) return;
    setOpen(false);
    window.dispatchEvent(new CustomEvent('manday:open-item', { detail: { boardId: p.boardId, itemId: p.itemId } }));
  };

  return (
    <div ref={rootRef} style={{ position: 'relative' }}>
      <button data-bell onClick={() => {
        const next = !open;
        setOpen(next);
        if (next && count > 0) { api.markRead().then(() => setCount(0)).catch(() => {}); }
      }} style={{
        position: 'relative', background: 'none', border: 'none', cursor: 'pointer', padding: 5, display: 'inline-flex', alignItems: 'center' }}>
        <Icon name="bell" size={19} color="#5a6072" />
        {count > 0 && <span data-bell-dot style={{
          position: 'absolute', top: 3, right: 2, width: 7, height: 7, borderRadius: '50%',
          background: '#e2445c', border: '1.5px solid #fff' }} />}
      </button>
      {open && (
        <div data-notif-popover style={{ position: 'absolute', right: 0, top: 34, width: 300, background: 'var(--bg-surface)',
          border: '1px solid var(--border)', borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,.12)', zIndex: 60,
          maxHeight: 420, overflowY: 'auto' }}>
          <div style={{ padding: '10px 14px', fontWeight: 600, fontSize: 13, borderBottom: '1px solid var(--border)' }}>{t('通知')}</div>
          {items.length === 0 && <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-secondary)', fontSize: 13 }}>{t('没有未读')}</div>}
          {/* 统一落点三分区（P0-9）：提及我的 / 分配与到期 / 看板动态 */}
          {([
            ['mention', t('提及我的'), ['mention']],
            ['assign', t('分配与到期'), ['assign', 'due']],
            ['board', t('看板动态'), ['automation', 'daily_digest']],
          ] as [string, string, string[]][]).map(([key, title, types]) => {
            const list = items.filter((n) => types.includes(n.type));
            if (!list.length) return null;
            return (
              <div key={key}>
                <div style={{ padding: '7px 14px 3px', fontSize: 11, fontWeight: 700, color: 'var(--text-faint)' }}>{title}</div>
                {list.map((n: any) => (
                  <div key={n.id} onClick={() => openItem(n)} data-notif-item={n.type}
                    style={{ padding: '8px 14px', fontSize: 12, borderBottom: '1px solid var(--border-soft)', cursor: 'pointer' }}>
                    <b>{({ mention: t('@提及'), assign: t('指派给我'), due: t('即将到期'), automation: t('自动化'), daily_digest: t('每日摘要') } as Record<string, string>)[n.type] ?? n.type}</b>
                    <span style={{ color: 'var(--text-secondary)', marginLeft: 6 }}>{new Date(n.created_at).toLocaleDateString('zh-CN')}</span>
                  </div>
                ))}
              </div>
            );
          })}
          <div onClick={() => { setOpen(false); setCenterOpen(true); }} data-notif-view-all
            style={{ padding: '10px 14px', textAlign: 'center', fontSize: 12, color: '#4f6ef7', cursor: 'pointer', borderTop: '1px solid var(--border-soft)', fontWeight: 600 }}>
            {t('查看全部')}
          </div>
        </div>
      )}
      <NotificationCenter open={centerOpen} onClose={() => setCenterOpen(false)} />
    </div>
  );
}

/** 通知中心：全部通知（含已读），点击跳转对应条目 */
export function NotificationCenter({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [items, setItems] = useState<any[]>([]);
  const t = useT();
  useEffect(() => {
    if (!open) return;
    api.listNotifications().then((r: any) => setItems(Array.isArray(r?.items) ? r.items : [])).catch(() => {});
  }, [open]);
  const openItem = (n: any) => {
    const p = n.payload ?? {};
    if (!p.itemId) return;
    onClose();
    window.dispatchEvent(new CustomEvent('manday:open-item', { detail: { boardId: p.boardId, itemId: p.itemId } }));
  };
  if (!open) return null;
  const TYPE_LABEL: Record<string, string> = { mention: t('@提及'), assign: t('指派给我'), due: t('即将到期'), automation: t('自动化'), daily_digest: t('每日摘要') };
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.35)', zIndex: 110, display: 'flex', justifyContent: 'center', paddingTop: 80 }}>
      <div onClick={(e) => e.stopPropagation()} data-notif-center style={{ width: 560, background: 'var(--bg-surface)', borderRadius: 12, boxShadow: '0 16px 48px rgba(0,0,0,.2)', display: 'flex', flexDirection: 'column', maxHeight: '72vh' }}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '14px 18px', borderBottom: '1px solid var(--border)' }}>
          <b style={{ fontSize: 15 }}>{t('通知中心')}</b>
          <button onClick={onClose} style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', color: 'var(--text-secondary)', fontSize: 18, lineHeight: 1 }}>✕</button>
        </div>
        <div style={{ overflowY: 'auto', flex: 1 }}>
          {items.length === 0 && <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-faint)', fontSize: 13 }}>{t('暂无通知')}</div>}
          {items.map((n: any) => (
            <div key={n.id} onClick={() => openItem(n)} data-notif-center-item={n.type}
              style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 18px', borderBottom: '1px solid var(--border-soft)', cursor: 'pointer', background: n.read_at ? 'transparent' : '#f7f9ff' }}>
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: n.read_at ? 'transparent' : '#4f6ef7', flexShrink: 0 }} />
              <b style={{ fontSize: 13 }}>{TYPE_LABEL[n.type] ?? n.type}</b>
              <span style={{ color: 'var(--text-secondary)', fontSize: 12, marginLeft: 'auto' }}>{new Date(n.created_at).toLocaleString('zh-CN')}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Cmd+K 全局搜索（P0 标题模糊） */
export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<any[]>([]);
  const [selected, setSelected] = useState(0);
  const timer = useRef<any>();
  const t = useT();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); setOpen(!open); }
      if (e.key === 'Escape') setOpen(false);
    };
    const onOpenSearch = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('manday:open-search', onOpenSearch);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('manday:open-search', onOpenSearch);
    };
  }, [open]);

  useEffect(() => {
    clearTimeout(timer.current);
    if (!q) { setResults([]); setSelected(0); return; }
    timer.current = setTimeout(async () => {
      try {
        const r: any = await api.search(q);
        setResults(Array.isArray(r) ? r : Array.isArray(r?.items) ? r.items : []);
        setSelected(0);
      } catch { setResults([]); }
    }, 200);   // 200ms debounce
  }, [q]);

  /** 选中某条结果 → 定位：切换到该看板 + 打开条目详情 */
  const openItem = (r: any) => {
    setOpen(false);
    setQ('');
    setResults([]);
    window.dispatchEvent(new CustomEvent('manday:open-item', {
      detail: { boardId: r.board_id, boardName: r.board_name, itemId: r.id, itemName: r.name },
    }));
  };

  if (!open) return null;
  return (
    <div onClick={() => setOpen(false)} style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,.35)', zIndex: 100,
      display: 'flex', justifyContent: 'center', paddingTop: 120 }}>
      <div onClick={(e) => e.stopPropagation()} style={{
        width: 520, background: 'var(--bg-surface)', borderRadius: 12, boxShadow: '0 16px 48px rgba(0,0,0,.2)',
        overflow: 'hidden', height: 'fit-content' }}>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setSelected((s) => Math.min(s + 1, results.length - 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setSelected((s) => Math.max(s - 1, 0)); }
            else if (e.key === 'Enter') { e.preventDefault(); const r = results[selected]; if (r) openItem(r); }
          }}
          placeholder={t('搜索条目、Board…（⌘K，↑↓ 选择，回车定位）')}
          style={{ width: '100%', border: 'none', outline: 'none', padding: '16px 18px', fontSize: 15 }} />
        {results.map((r, i) => (
          <div key={r.id} onClick={() => openItem(r)} onMouseEnter={() => setSelected(i)}
            data-search-result={r.name}
            style={{ padding: '10px 18px', fontSize: 13, borderTop: '1px solid var(--border-soft)', cursor: 'pointer',
              background: i === selected ? '#eef1fe' : 'transparent' }}>
            <b>{r.name}</b>
            <span style={{ color: 'var(--text-secondary)', marginLeft: 8, fontSize: 12 }}>{r.board_name}</span>
          </div>
        ))}
        {q && results.length === 0 && <div style={{ padding: 20, color: 'var(--text-secondary)', fontSize: 13, textAlign: 'center' }}>{t('无结果')}</div>}
      </div>
    </div>
  );
}
