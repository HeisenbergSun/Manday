/**
 * API 客户端 — 统一封装鉴权与 409 冲突处理
 */
import { t, errText } from './i18n';
const BASE = '/api';
const TOKEN_KEY = 'manday_token';

export function getToken() { return localStorage.getItem(TOKEN_KEY); }
export function setToken(t: string) { localStorage.setItem(TOKEN_KEY, t); }
export function clearToken() { localStorage.removeItem(TOKEN_KEY); }

function authHeaders(): Record<string, string> {
  return getToken() ? { Authorization: `Bearer ${getToken()}` } : {};
}

async function request(path: string, init?: RequestInit) {
  const res = await fetch(BASE + path, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...authHeaders(), ...init?.headers },
    ...init,
  });
  if (res.status === 401) {
    // 会话失效：清 token 回登录页
    clearToken();
    if (location.pathname !== '/login') location.reload();
    throw Object.assign(new Error('UNAUTHORIZED'), { code: 'UNAUTHORIZED' });
  }
  if (res.status === 409) {
    // LWW 冲突：该行已被他人修改，提示刷新（不静默覆盖）
    throw Object.assign(new Error('CONFLICT'), { code: 'CONFLICT' });
  }
  if (!res.ok) {
    // 后端返回错误码（英文），这里统一翻译成当前语言，避免英文界面下中英混杂
    const body = await res.text();
    let msg = body;
    try {
      const j = JSON.parse(body);
      msg = Array.isArray(j.message) ? j.message[0] : (j.message ?? body);
    } catch { /* 非 JSON，原样 */ }
    throw Object.assign(new Error(errText(msg)), { code: msg });
  }
  return res.json();
}

export const api = {
  /** 开发登录（后端 DEV_LOGIN=true 时可用）：一键获取演示账号 JWT */
  devLogin: async () => {
    const j = await request('/auth/dev-login', { method: 'POST' });
    setToken(j.token);
    localStorage.setItem('userId', j.user.id);
    return j.user as { id: string; name: string; email: string };
  },
  /** 手动粘贴 token 登录（SSO 未配置时的备用通道） */
  loginWithToken: (token: string) => { setToken(token); },

  getBoards: () => request('/boards'),
  getBoard: (boardId: string) => request(`/boards/${boardId}`),
  renameBoard: (boardId: string, name: string) => request(`/boards/${boardId}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  duplicateBoard: (boardId: string) => request(`/boards/${boardId}/duplicate`, { method: 'POST' }),
  deleteBoard: (boardId: string) => request(`/boards/${boardId}`, { method: 'DELETE' }),
  reorderBoards: (order: string[]) => request(`/boards/reorder`, { method: 'POST', body: JSON.stringify({ order }) }),
  reorderWorkspace: (items: { type: string; id: string }[]) => request(`/boards/workspace-reorder`, { method: 'POST', body: JSON.stringify({ items }) }),
  reorderColumns: (boardId: string, order: string[]) => request(`/boards/${boardId}/columns/reorder`, { method: 'POST', body: JSON.stringify({ order }) }),
  // 工作区自定义分组
  listFolders: () => request('/board-folders'),
  createFolder: (name: string) => request('/board-folders', { method: 'POST', body: JSON.stringify({ name }) }),
  renameFolder: (folderId: string, name: string) => request(`/board-folders/${folderId}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  reorderFolders: (order: string[]) => request('/board-folders/reorder', { method: 'POST', body: JSON.stringify({ order }) }),
  deleteFolder: (folderId: string) => request(`/board-folders/${folderId}`, { method: 'DELETE' }),
  addBoardToFolder: (folderId: string, boardId: string) => request(`/board-folders/${folderId}/boards`, { method: 'POST', body: JSON.stringify({ boardId }) }),
  removeBoardFromFolder: (folderId: string, boardId: string) => request(`/board-folders/${folderId}/boards/${boardId}`, { method: 'DELETE' }),
  addDashboardToFolder: (folderId: string, dashboardId: string) => request(`/board-folders/${folderId}/dashboards`, { method: 'POST', body: JSON.stringify({ dashboardId }) }),
  removeDashboardFromFolder: (folderId: string, dashboardId: string) => request(`/board-folders/${folderId}/dashboards/${dashboardId}`, { method: 'DELETE' }),
  createItem: (boardId: string, name: string, groupId?: string) =>
    request(`/boards/${boardId}/items`, { method: 'POST', body: JSON.stringify({ name, groupId }) }),
  updateItem: (itemId: string, patch: { name?: string; groupId?: string; done?: boolean }) =>
    request(`/items/${itemId}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  addSubitem: (itemId: string, name: string) =>
    request(`/items/${itemId}/subitems`, { method: 'POST', body: JSON.stringify({ name }) }),
  reorderItems: (orders: { id: string; position: number }[]) =>
    request(`/items/reorder`, { method: 'POST', body: JSON.stringify({ orders }) }),
  listMembers: (boardId: string) => request(`/boards/${boardId}/members`),
  addMember: (boardId: string, userId: string, role: string) =>
    request(`/boards/${boardId}/members`, { method: 'POST', body: JSON.stringify({ userId, role }) }),
  removeMember: (boardId: string, memberId: string) =>
    request(`/boards/${boardId}/members/${memberId}`, { method: 'DELETE' }),
  listUsers: () => request(`/users`),
  me: () => request('/users/me'),
  archiveBoard: (boardId: string) => request(`/boards/${boardId}/archive`, { method: 'POST' }),
  unarchiveBoard: (boardId: string) => request(`/boards/${boardId}/unarchive`, { method: 'POST' }),
  listArchivedBoards: () => request('/boards/archived'),
  globalTrash: () => request('/boards/global-trash'),
  recycleBin: (boardId: string) => request(`/boards/${boardId}/recycle-bin`),
  restoreItems: (boardId: string, itemIds: string[]) =>
    request(`/boards/${boardId}/restore`, { method: 'POST', body: JSON.stringify({ itemIds }) }),
  addColumn: (boardId: string, name: string, type: string, settings?: any) =>
    request(`/boards/${boardId}/columns`, { method: 'POST', body: JSON.stringify({ name, type, settings }) }),
  renameColumn: (boardId: string, colId: string, name: string) =>
    request(`/boards/${boardId}/columns/${colId}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  updateColumnSettings: (boardId: string, colId: string, settings: unknown) =>
    request(`/boards/${boardId}/columns/${colId}`, { method: 'PATCH', body: JSON.stringify({ settings }) }),
  changeColumnType: (boardId: string, colId: string, type: string, settings?: any) =>
    request(`/boards/${boardId}/columns/${colId}`, { method: 'PATCH', body: JSON.stringify({ type, settings }) }),
  duplicateColumn: (boardId: string, colId: string) =>
    request(`/boards/${boardId}/columns/${colId}/duplicate`, { method: 'POST' }),
  deleteColumn: (boardId: string, colId: string) =>
    request(`/boards/${boardId}/columns/${colId}`, { method: 'DELETE' }),
  addGroup: (boardId: string, name: string) =>
    request(`/boards/${boardId}/groups`, { method: 'POST', body: JSON.stringify({ name }) }),
  renameGroup: (boardId: string, gid: string, name: string) =>
    request(`/boards/${boardId}/groups/${gid}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  deleteGroup: (boardId: string, gid: string) =>
    request(`/boards/${boardId}/groups/${gid}`, { method: 'DELETE' }),
  duplicateGroup: (boardId: string, gid: string) =>
    request(`/boards/${boardId}/groups/${gid}/duplicate`, { method: 'POST' }),
  // 视图（P1-3）
  listViews: (boardId: string) => request(`/boards/${boardId}/views`),
  // 附件（P3-2）：multipart 上传不走 JSON request
  uploadAttachment: async (itemId: string, columnId: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('columnId', columnId);
    const res = await fetch(BASE + `/items/${itemId}/attachments`, {
      method: 'POST', credentials: 'include', headers: { ...authHeaders() }, body: fd,
    });
    if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
    return res.json();
  },
  listAttachments: (boardId: string, itemId: string) => request(`/boards/${boardId}/items/${itemId}/attachments`),
  deleteAttachment: (id: string) => request(`/attachments/${id}`, { method: 'DELETE' }),
  /** blob 下载（JWT 走 header，浏览器 <a> 无法带）→ 触发浏览器保存 */
  downloadAttachment: async (id: string, fileName: string) => {
    const blob = await api.attachmentBlob(id);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  },
  /** #66 取附件原始 blob（图片 lightbox 预览用） */
  attachmentBlob: async (id: string) => {
    const res = await fetch(BASE + `/attachments/${id}/file`, { credentials: 'include', headers: { ...authHeaders() } });
    if (!res.ok) throw new Error(`${res.status}`);
    return res.blob();
  },
  createView: (boardId: string, name: string, viewType: string, config: unknown) =>
    request(`/boards/${boardId}/views`, { method: 'POST', body: JSON.stringify({ name, viewType, config }) }),
  updateView: (boardId: string, viewId: string, patch: { name?: string; viewType?: string; config?: unknown }) =>
    request(`/boards/${boardId}/views/${viewId}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteView: (boardId: string, viewId: string) =>
    request(`/boards/${boardId}/views/${viewId}`, { method: 'DELETE' }),
  lockView: (boardId: string, viewId: string, locked: boolean) =>
    request(`/boards/${boardId}/views/${viewId}/${locked ? 'lock' : 'unlock'}`, { method: 'POST' }),
  // 用户偏好（P1-4）
  getPrefs: (boardId: string) => request(`/boards/${boardId}/prefs`),
  putPrefs: (boardId: string, patch: { defaultView?: string; viewId?: string | null; prefs?: unknown }) =>
    request(`/boards/${boardId}/prefs`, { method: 'PUT', body: JSON.stringify(patch) }),
  // 自动化（P1-9）
  autoList: (boardId: string) => request(`/boards/${boardId}/automations`),
  autoCreate: (boardId: string, dto: { trigger: unknown; action: unknown; name?: string; source?: string }) =>
    request(`/boards/${boardId}/automations`, { method: 'POST', body: JSON.stringify(dto) }),
  autoRemove: (boardId: string, autoId: string) =>
    request(`/boards/${boardId}/automations/${autoId}`, { method: 'DELETE' }),
  item: (itemId: string) => request(`/items/${itemId}`),
  itemUpdates: (itemId: string) => request(`/items/${itemId}/updates`),
  itemSubitems: (itemId: string) => request(`/items/${itemId}/subitems`),
  itemHistory: (itemId: string) => request(`/items/${itemId}/history`),
  addItemUpdate: (itemId: string, body: string) =>
    request(`/items/${itemId}/updates`, { method: 'POST', body: JSON.stringify({ body }) }),
  updateCell: (itemId: string, columnId: string, value: unknown, version: number) =>
    request(`/items/${itemId}/cell`, {
      method: 'PATCH',
      body: JSON.stringify({ columnId, value, version }),
    }),
  batchUpdate: (changes: { itemId: string; columnId: string; value: unknown }[]) =>
    request('/items/batch', { method: 'POST', body: JSON.stringify({ changes }) }),
  softDelete: (itemIds: string[]) =>
    request('/items/soft-delete', { method: 'POST', body: JSON.stringify({ itemIds }) }),
  duplicateItem: (itemId: string) =>
    request(`/items/${itemId}/duplicate`, { method: 'POST' }),
  importExcel: (boardId: string, formData: FormData) =>
    fetch(`${BASE}/boards/${boardId}/import`, {
      method: 'POST', body: formData, credentials: 'include', headers: authHeaders(),
    }),

  // ---- Dashboard 预置组件（跨 Board 聚合）----
  dashboardBattery: (boardIds: string[]) =>
    request(`/dashboards/battery?boardIds=${boardIds.join(',')}`),
  dashboardStatusDist: (boardIds: string[]) =>
    request(`/dashboards/status-dist?boardIds=${boardIds.join(',')}`),
  dashboardNumbers: (boardIds: string[]) =>
    request(`/dashboards/numbers?boardIds=${boardIds.join(',')}`),
  dashboardOverdue: () => request('/dashboards/overdue'),
  dashboardWorkloadRank: () => request('/dashboards/workload-rank'),
  dashboardActivity: () => request('/dashboards/activity'),

  // ---- 自定义 Dashboard（BI）----
  listDashboards: () => request('/dashboards'),
  createDashboard: (name: string, scope: 'personal' | 'team' = 'personal') => request('/dashboards', { method: 'POST', body: JSON.stringify({ name, scope }) }),
  getOrCreateBoardDashboard: (boardId: string) => request(`/dashboards/board/${boardId}`, { method: 'POST' }),
  reorderDashboards: (order: string[]) => request('/dashboards/reorder', { method: 'POST', body: JSON.stringify({ order }) }),
  renameDashboard: (id: string, name: string) => request(`/dashboards/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  duplicateDashboard: (id: string) => request(`/dashboards/${id}/duplicate`, { method: 'POST' }),
  deleteDashboard: (id: string) => request(`/dashboards/${id}`, { method: 'DELETE' }),
  getDashboard: (id: string) => request(`/dashboards/${id}`),
  addWidget: (dashboardId: string, dto: { type: string; title?: string; config?: any }) =>
    request(`/dashboards/${dashboardId}/widgets`, { method: 'POST', body: JSON.stringify(dto) }),
  updateWidget: (dashboardId: string, widgetId: string, patch: { title?: string; type?: string; config?: any }) =>
    request(`/dashboards/${dashboardId}/widgets/${widgetId}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  reorderWidgets: (dashboardId: string, order: string[]) =>
    request(`/dashboards/${dashboardId}/widgets/reorder`, { method: 'POST', body: JSON.stringify({ order }) }),
  deleteWidget: (dashboardId: string, widgetId: string) =>
    request(`/dashboards/${dashboardId}/widgets/${widgetId}`, { method: 'DELETE' }),
  duplicateWidget: (dashboardId: string, widgetId: string) =>
    request(`/dashboards/${dashboardId}/widgets/${widgetId}/duplicate`, { method: 'POST' }),
  widgetData: (dashboardId: string, widgetId: string) => request(`/dashboards/${dashboardId}/widgets/${widgetId}/data`),
  previewWidget: (type: string, config: any) =>
    request('/dashboards/preview', { method: 'POST', body: JSON.stringify({ type, config }) }),

  // ---- 通知 / 搜索 ----
  unread: () => request('/notifications/unread'),
  listNotifications: () => request('/notifications'),
  markRead: (ids?: string[]) => request('/notifications/read', { method: 'POST', body: JSON.stringify({ ids }) }),
  search: (q: string) => request(`/search?q=${encodeURIComponent(q)}`),

  // ---- 模板中心 ----
  templates: () => request('/templates'),
  instantiateTemplate: (key: string, name: string, withSamples = false) =>
    request(`/templates/${key}/instantiate`, { method: 'POST', body: JSON.stringify({ name, withSamples }) }),

  // ---- AI（WorkBuddy 企业版网关，SSE）----
  aiConfirmTool: (toolCallId: string) =>
    request('/ai/tool/confirm', { method: 'POST', body: JSON.stringify({ toolCallId }) }),
};

/** AI 流式对话：返回 SSE reader，前端逐段渲染 */
export async function aiChatStream(boardId: string | undefined, message: string) {
  const res = await fetch(`${BASE}/ai/chat/stream`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ boardId, message }),
  });
  if (!res.ok || !res.body) {
    throw new Error(`AI ${t('服务不可用')}（${res.status}）`);
  }
  return res.body.getReader();
}
