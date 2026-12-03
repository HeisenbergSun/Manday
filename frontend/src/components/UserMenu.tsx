/**
 * 右上角人员菜单：头像按钮 + 弹窗（个人档案 / 存档 / 回收站 / 功能设置 / 退出登录）
 * 以及「邀请人员」按钮（带 + 的人物图标）
 * 弹窗均点击外部自动关闭（复用铃铛的 mousedown 判定模式）
 */
import { useEffect, useRef, useState } from 'react';
import { api, clearToken } from '../api';
import { Icon } from './Icons';
import { useToast } from '../store';
import { useT, useI18n } from '../i18n';

/** 通用弹窗外层容器：定位 + 外部点击关闭 */
function useDismiss(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (ref.current && !ref.current.contains(t)) onClose();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [onClose]);
  return ref;
}

/** 头像：有 avatar_url 用图片，否则姓名首字母圆形 */
function Avatar({ name, avatarUrl, size = 30 }: { name: string; avatarUrl?: string; size?: number }) {
  if (avatarUrl) {
    return <img src={avatarUrl} alt={name} style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} />;
  }
  return (
    <div style={{ width: size, height: size, borderRadius: '50%', background: 'linear-gradient(135deg,#4f6ef7,#7b5cf0)',
      color: '#fff', fontSize: size * 0.44, fontWeight: 600, display: 'flex', alignItems: 'center',
      justifyContent: 'center', flexShrink: 0, userSelect: 'none' }}>
      {(name || 'M').slice(0, 1).toUpperCase()}
    </div>
  );
}

interface MeInfo { id: string; name: string; email: string; avatar_url?: string; department?: string; }

/** 弹窗内顶部返回条 */
function PanelHeader({ title, onBack }: { title: string; onBack: () => void }) {
  const t = useT();
  return (
    <div style={{ display: 'flex', alignItems: 'center', padding: '8px 10px 6px', borderBottom: '1px solid var(--border-soft)' }}>
      <button onClick={onBack} data-menu-back style={{ border: 'none', background: 'none', cursor: 'pointer', padding: '2px 6px', fontSize: 14, color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <Icon name="back" size={14} /> {t('返回')}
      </button>
      <b style={{ fontSize: 13, marginLeft: 8 }}>{title}</b>
    </div>
  );
}

/** 邀请人员：复制邀请链接 + 公司成员列表 */
export function InviteButton() {
  const [open, setOpen] = useState(false);
  const [users, setUsers] = useState<any[]>([]);
  const toast = useToast((s) => s.toast);
  const ref = useDismiss(() => setOpen(false));
  const t = useT();

  useEffect(() => {
    if (!open) return;
    api.listUsers().then((u) => setUsers(Array.isArray(u) ? u : [])).catch(() => {});
  }, [open]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(location.origin + '/');
      toast(t('邀请链接已复制到剪贴板'), 'success');
    } catch {
      toast(t('复制失败，请手动复制地址栏链接'), 'error');
    }
  };

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button data-invite-btn onClick={() => setOpen(!open)} title={t('邀请人员')}
        style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 5, display: 'inline-flex', alignItems: 'center' }}>
        <Icon name="userPlus" size={19} color="#5a6072" />
      </button>
      {open && (
        <div data-invite-popover style={{ position: 'absolute', right: 0, top: 34, width: 320, background: 'var(--bg-surface)',
          border: '1px solid var(--border)', borderRadius: 12, boxShadow: '0 8px 28px rgba(20,30,70,.15)', zIndex: 60 }}>
          <div style={{ padding: '12px 14px 6px', fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Icon name="userPlus" size={16} color="#4f6ef7" /> {t('邀请人员')}
          </div>
          <div style={{ padding: '0 14px 8px', fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            {t('同事通过企业 SSO 登录后自动加入工作区。把链接分享给 TA 即可。')}
          </div>
          <div style={{ padding: '8px 14px' }}>
            <button onClick={copyLink} data-copy-invite style={{ width: '100%', padding: '8px 12px', borderRadius: 8,
              border: '1px solid var(--border)', background: 'var(--bg-app)', cursor: 'pointer', fontSize: 13, color: '#4f6ef7', fontWeight: 500 }}>
              {t('复制邀请链接')}
            </button>
          </div>
          <div style={{ padding: '6px 14px', fontSize: 11, fontWeight: 700, color: 'var(--text-faint)' }}>{t('工作区成员')}（{users.length}）</div>
          <div style={{ maxHeight: 200, overflowY: 'auto', paddingBottom: 8 }}>
            {users.length === 0 && <div style={{ padding: '12px 14px', color: 'var(--text-faint)', fontSize: 12 }}>{t('暂无成员')}</div>}
            {users.map((u) => (
              <div key={u.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 14px', fontSize: 13 }}>
                <Avatar name={u.name} size={26} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-faint)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.email}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

type Panel = 'menu' | 'profile' | 'archive' | 'trash' | 'settings';

/** 人员头像菜单：个人档案 / 存档 / 回收站 / 功能设置 / 退出登录 */
export function UserMenu({ onLogout }: { onLogout: () => void }) {
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<Panel>('menu');
  const [me, setMe] = useState<MeInfo | null>(null);
  const toast = useToast((s) => s.toast);
  const ref = useDismiss(() => { setOpen(false); setPanel('menu'); });
  const t = useT();
  const lang = useI18n((s) => s.lang);
  const setLang = useI18n((s) => s.setLang);
  const [theme, setTheme] = useState<string>(localStorage.getItem('manday_theme') || 'light');
  const applyTheme = (th: string) => {
    setTheme(th);
    localStorage.setItem('manday_theme', th);
    document.documentElement.dataset.theme = th;
  };

  useEffect(() => {
    if (!open) return;
    api.me().then((m) => setMe(m ?? null)).catch(() => {});
  }, [open]);

  // 存档
  const [archived, setArchived] = useState<any[]>([]);
  useEffect(() => { if (panel === 'archive') api.listArchivedBoards().then((a) => setArchived(Array.isArray(a) ? a : [])).catch(() => {}); }, [panel]);
  // 回收站
  const [trash, setTrash] = useState<any[]>([]);
  useEffect(() => { if (panel === 'trash') api.globalTrash().then((t) => setTrash(Array.isArray(t) ? t : [])).catch(() => {}); }, [panel]);

  const unarchive = async (b: any) => {
    try { await api.unarchiveBoard(b.id); setArchived((a) => a.filter((x) => x.id !== b.id)); toast(`${t('已恢复')}「${b.name}」`, 'success'); }
    catch (e) { toast(`${t('恢复失败：')}${(e as Error).message}`, 'error'); }
  };
  const restore = async (t: any) => {
    try { await api.restoreItems(t.board_id, [t.id]); setTrash((a) => a.filter((x) => x.id !== t.id)); toast(`${t('已恢复')}「${t.name}」`, 'success'); }
    catch (e) { toast(`${t('恢复失败：')}${(e as Error).message}`, 'error'); }
  };

  const menuItem = (key: Panel, icon: string, label: string) => (
    <button key={key} data-menu-item={key} onClick={() => setPanel(key)}
      style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '9px 14px', border: 'none',
        background: 'none', cursor: 'pointer', fontSize: 13, color: 'var(--text-body)', textAlign: 'left', borderRadius: 0 }}>
      <Icon name={icon} size={16} color="#5a6072" />
      {label}
    </button>
  );

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button data-user-menu-btn onClick={() => setOpen(!open)} title={t('个人菜单')}
        style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 5, display: 'inline-flex', alignItems: 'center' }}>
        <Avatar name={me?.name ?? ''} avatarUrl={me?.avatar_url} size={30} />
      </button>

      {open && (
        <div data-user-popover style={{ position: 'absolute', right: 0, top: 40, width: 300, background: 'var(--bg-surface)',
          border: '1px solid var(--border)', borderRadius: 12, boxShadow: '0 8px 28px rgba(20,30,70,.15)', zIndex: 60, overflow: 'hidden' }}>
          {panel === 'menu' && (
            <>
              {/* 用户信息卡 */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 16px', borderBottom: '1px solid var(--border-soft)' }}>
                <Avatar name={me?.name ?? ''} avatarUrl={me?.avatar_url} size={40} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{me?.name ?? '…'}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-faint)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{me?.email ?? ''}</div>
                </div>
              </div>
              {menuItem('profile', 'user', t('个人档案'))}
              {menuItem('archive', 'archive', t('存档'))}
              {menuItem('trash', 'trash', t('回收站'))}
              {menuItem('settings', 'settings', t('功能设置'))}
              <div style={{ borderTop: '1px solid var(--border-soft)', margin: '4px 0' }} />
              <button data-menu-item="logout" onClick={onLogout}
                style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '9px 14px', border: 'none',
                  background: 'none', cursor: 'pointer', fontSize: 13, color: '#e2445c', textAlign: 'left' }}>
                <Icon name="logout" size={16} color="#e2445c" />
                {t('退出登录')}
              </button>
            </>
          )}

          {panel === 'profile' && (
            <>
              <PanelHeader title={t('个人档案')} onBack={() => setPanel('menu')} />
              <div style={{ padding: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 16 }}>
                  <Avatar name={me?.name ?? ''} avatarUrl={me?.avatar_url} size={56} />
                  <div>
                    <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>{me?.name ?? '—'}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{me?.department ?? t('未分配部门')}</div>
                  </div>
                </div>
                {[
                  [t('姓名'), me?.name ?? '—'],
                  [t('邮箱'), me?.email ?? '—'],
                  [t('部门'), me?.department ?? t('未分配部门')],
                ].map(([k, v]) => (
                  <div key={k} style={{ display: 'flex', justifyContent: 'space-between', padding: '9px 0', borderBottom: '1px solid var(--border-soft)', fontSize: 13 }}>
                    <span style={{ color: 'var(--text-faint)' }}>{k}</span>
                    <span style={{ color: 'var(--text-body)', fontWeight: 500 }}>{v}</span>
                  </div>
                ))}
              </div>
            </>
          )}

          {panel === 'archive' && (
            <>
              <PanelHeader title={t('存档（已归档 Board）')} onBack={() => setPanel('menu')} />
              <div style={{ maxHeight: 320, overflowY: 'auto' }}>
                {archived.length === 0 && <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-faint)', fontSize: 13 }}>{t('暂无已归档的 Board')}</div>}
                {archived.map((b) => (
                  <div key={b.id} data-archived-row={b.name} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid var(--border-soft)' }}>
                    <Icon name="board" size={15} color="#7a7f8c" />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-faint)' }}>{b.department_name ?? '—'}</div>
                    </div>
                    <button onClick={() => unarchive(b)} data-unarchive-btn style={{ padding: '5px 10px', borderRadius: 7, border: '1px solid var(--border)', background: 'var(--bg-surface)', cursor: 'pointer', fontSize: 12, color: '#4f6ef7' }}>{t('恢复')}</button>
                  </div>
                ))}
              </div>
            </>
          )}

          {panel === 'trash' && (
            <>
              <PanelHeader title={t('回收站（已删条目）')} onBack={() => setPanel('menu')} />
              <div style={{ maxHeight: 320, overflowY: 'auto' }}>
                {trash.length === 0 && <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-faint)', fontSize: 13 }}>{t('回收站是空的')}</div>}
                {trash.map((t) => (
                  <div key={t.id} data-trash-row={t.name} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid var(--border-soft)' }}>
                    <Icon name="trash" size={14} color="#a0a4b1" />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-faint)' }}>{t.board_name} · {t.deleted_at ? new Date(t.deleted_at).toLocaleDateString('zh-CN') : ''}</div>
                    </div>
                    <button onClick={() => restore(t)} data-restore-btn style={{ padding: '5px 10px', borderRadius: 7, border: '1px solid var(--border)', background: 'var(--bg-surface)', cursor: 'pointer', fontSize: 12, color: '#4f6ef7' }}>{t('恢复')}</button>
                  </div>
                ))}
              </div>
            </>
          )}

          {panel === 'settings' && (
            <>
              <PanelHeader title={t('功能设置')} onBack={() => setPanel('menu')} />
              <div style={{ padding: 16, fontSize: 13, color: 'var(--text-body)', lineHeight: 1.8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--border-soft)' }}>
                  <span style={{ color: 'var(--text-faint)' }}>{t('语言')}</span>
                  <span style={{ display: 'inline-flex', gap: 4 }}>
                    {(['zh', 'en'] as const).map((l) => (
                      <button key={l} data-lang={l} onClick={() => { setLang(l); location.reload(); }}
                        style={{ padding: '4px 12px', borderRadius: 7, border: '1px solid ' + (lang === l ? '#4f6ef7' : '#e6e8ef'),
                          background: lang === l ? '#eef1fe' : '#fff', cursor: 'pointer', fontSize: 12,
                          color: lang === l ? '#4f6ef7' : '#33333f', fontWeight: lang === l ? 600 : 400 }}>
                        {l === 'zh' ? t('中文') : 'English'}
                      </button>
                    ))}
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--border-soft)' }}>
                  <span style={{ color: 'var(--text-faint)' }}>{t('主题')}</span>
                  <span style={{ display: 'inline-flex', gap: 4 }}>
                    {(['light', 'dark'] as const).map((th) => (
                      <button key={th} data-theme-opt={th} onClick={() => applyTheme(th)}
                        style={{ padding: '4px 12px', borderRadius: 7, border: '1px solid ' + (theme === th ? 'var(--primary)' : 'var(--border)'),
                          background: theme === th ? 'var(--primary-soft)' : 'var(--bg-surface)', cursor: 'pointer', fontSize: 12,
                          color: theme === th ? 'var(--primary)' : 'var(--text-body)', fontWeight: theme === th ? 600 : 400 }}>
                        {th === 'light' ? t('浅色') : t('深色')}
                      </button>
                    ))}
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--border-soft)' }}>
                  <span style={{ color: 'var(--text-faint)' }}>{t('当前版本')}</span>
                  <span>Manday v0.1.0</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--border-soft)' }}>
                  <span style={{ color: 'var(--text-faint)' }}>{t('AI 助手')}</span>
                  <span>{t('已接入 WorkBuddy')}</span>
                </div>
                <div style={{ padding: '10px 0', fontSize: 12, color: 'var(--text-faint)' }}>
                  {t('轻量版工作管理平台。更多设置项持续建设中。')}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** 全局搜索按钮：触发 Cmd+K 面板 */
export function SearchButton() {
  const t = useT();
  return (
    <button data-search-btn onClick={() => window.dispatchEvent(new Event('manday:open-search'))} title={t('全局搜索（⌘K）')}
      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 5, display: 'inline-flex', alignItems: 'center' }}>
      <Icon name="search" size={19} color="#5a6072" />
    </button>
  );
}

/** 退出登录（供 App 复用） */
export function logout() {
  clearToken();
  localStorage.removeItem('userId');
  location.reload();
}
