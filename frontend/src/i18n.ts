/**
 * 轻量 i18n — 中文原文即 key，英文走字典；语言存 localStorage
 * 用法：组件内 `const t = useT()`，把硬编码中文改为 `t('中文原文')`
 */
import { create } from 'zustand';

export type Lang = 'zh' | 'en';

/** 英文翻译字典（中文原文 → 英文）。持续扩展。 */
const enDict: Record<string, string> = {
  // —— 通用动作 ——
  '新建': 'New', '删除': 'Delete', '保存': 'Save', '取消': 'Cancel', '确定': 'OK',
  '关闭': 'Close', '搜索': 'Search', '编辑': 'Edit', '复制': 'Duplicate', '导出': 'Export',
  '导入': 'Import', '重命名': 'Rename', '恢复': 'Restore', '归档': 'Archive', '设置': 'Settings',
  '退出': 'Sign out', '返回': 'Back', '添加': 'Add', '刷新': 'Refresh', '加载中': 'Loading',
  '更多': 'More', '全部': 'All', '无': 'None', '是': 'Yes', '否': 'No', '确认': 'Confirm',
  '上一步': 'Back', '下一步': 'Next', '跳过': 'Skip', '完成': 'Done', '继续': 'Continue',
  '查看': 'View', '收起': 'Collapse', '展开': 'Expand', '筛选': 'Filter', '排序': 'Sort',
  '清除': 'Clear', '应用': 'Apply', '重置': 'Reset', '上传': 'Upload', '下载': 'Download',
  '分享': 'Share', '邀请': 'Invite', '成员': 'Members', '负责人': 'Owner', '无名称': 'Untitled',

  // —— 状态 ——
  '待办': 'To Do', '进行中': 'In Progress', '已完成': 'Done', '未设置': 'Not set', '逾期': 'Overdue',

  // —— 视图 ——
  '工作台': 'Workspace', '表格': 'Table', '看板': 'Board', '日历': 'Calendar', '甘特': 'Gantt',
  '分析': 'Insights', '回收站': 'Recycle bin', '视图': 'View',

  // —— 顶部/侧边栏 ——
  '通知': 'Notifications', '个人档案': 'Profile', '存档': 'Archive', '功能设置': 'Settings',
  '退出登录': 'Sign out', '邀请人员': 'Invite', '全局搜索': 'Search', 'AI 助手': 'AI assistant',
  '轻量版工作管理平台': 'Lightweight work management', '一键登录（开发账号）': 'One-click sign in (dev)',
  'SSO 未配置？手动粘贴 token →': 'No SSO? Paste token →', '工作台总览': 'Workspace overview',
  '跨 Board 的全局总览': 'Cross-board overview', '语言': 'Language', '中文': '中文', 'English': 'English',

  // —— 列类型 ——
  '状态': 'Status', '人员': 'People', '日期': 'Date', '数字': 'Number', '文本': 'Text',
  '公式': 'Formula', '附件': 'Attachment', '子任务': 'Subitems', '进度': 'Progress',
  '新建列': 'New column', '列与分组': 'Columns & groups',

  // —— 通知分类 ——
  '提及我的': 'Mentions', '分配与到期': 'Assigned & due', '看板动态': 'Board activity',
  '指派给我': 'Assigned to me', '即将到期': 'Due soon', '自动化': 'Automation', '每日摘要': 'Daily digest',
  '没有未读': 'No unread', '有人 @ 了你': 'Someone mentioned you', '你有新通知': 'You have a new notification',

  // —— 仪表盘 ——
  '仪表盘': 'Dashboard', '新建仪表盘': 'New dashboard', '设为团队共享': 'Share with team',
  '仅个人': 'Private', '团队共享': 'Team shared',

  // —— AI ——
  '哪些任务逾期了？': 'Which tasks are overdue?', '各成员工作负荷如何？': 'How is each member\u2019s workload?',
  '生成本周进展周报': 'Generate this week\u2019s progress report', '可读取看板数据回答逾期 / 负荷等问题': 'Can read board data to answer questions',
  '发消息…': 'Type a message…', '发送': 'Send',

  // —— 搜索 ——
  '搜索条目、Board…（⌘K，↑↓ 选择，回车定位）': 'Search items, boards… (⌘K)', '无结果': 'No results',

  // —— 人员菜单 ——
  '个人菜单': 'Account menu', '当前版本': 'Version', '已接入 WorkBuddy': 'Connected to WorkBuddy',
  '轻量版工作管理平台。更多设置项持续建设中。': 'Lightweight work management. More settings coming soon.',
  '姓名': 'Name', '邮箱': 'Email', '部门': 'Department', '未分配部门': 'No department',
  '存档（已归档 Board）': 'Archive (archived boards)', '回收站（已删条目）': 'Recycle bin (deleted items)',
  '暂无已归档的 Board': 'No archived boards', '回收站是空的': 'Recycle bin is empty', '暂无成员': 'No members yet',
  '邀请链接已复制到剪贴板': 'Invite link copied', '复制失败，请手动复制地址栏链接': 'Copy failed, copy the URL manually',
  '复制邀请链接': 'Copy invite link', '工作区成员': 'Workspace members',
  '同事通过企业 SSO 登录后自动加入工作区。把链接分享给 TA 即可。': 'Colleagues join automatically via SSO. Share this link with them.',
  '已恢复': 'Restored', '恢复失败': 'Restore failed',

  // —— 登录 / 工作台 / 视图 ——
  '登录中…': 'Signing in…', '用 token 登录': 'Sign in with token', '粘贴 JWT token': 'Paste JWT token',
  '收起手动登录': 'Hide manual sign in', '跨': 'Across', '个 Board 的全局总览': 'boards',
  '全部条目': 'All items', '条': 'items', '删除于': 'Deleted',

  // —— 侧边栏 ——
  '工作区': 'Workspace', '未分组': 'Ungrouped', '团队': 'Team', '更多操作': 'More',
  '全员可见': 'Visible to all', '部门内': 'Department', '指定共享': 'Shared', '私有': 'Private',
  '新建 Board / Dashboard / 分组': 'New Board / Dashboard / Folder',
  '新建 Board': 'New board', '新建 Dashboard': 'New dashboard', '新建分组': 'New folder',
  '移动到分组': 'Move to folder', '从分组移除': 'Remove from folder',
  '复制 Board': 'Duplicate board', '重命名 Board': 'Rename board', '删除 Board': 'Delete board',
  '复制 Dashboard': 'Duplicate dashboard', '重命名 Dashboard': 'Rename dashboard', '删除 Dashboard': 'Delete dashboard',
  '删除分组': 'Delete folder', '@提及': '@Mention',
};

/** 语言 store */
interface I18nState {
  lang: Lang;
  setLang: (l: Lang) => void;
}
export const useI18n = create<I18nState>((set) => ({
  lang: (localStorage.getItem('manday_lang') as Lang) || 'zh',
  setLang: (l) => { localStorage.setItem('manday_lang', l); set({ lang: l }); },
}));

/** 翻译函数（非响应式，供事件/工具函数用） */
export function tr(key: string, lang: Lang): string {
  if (lang === 'zh') return key;
  return enDict[key] ?? key;
}

/** React hook：订阅语言，返回翻译函数。lang 变化时组件自动重渲染 */
export function useT(): (key: string) => string {
  const lang = useI18n((s) => s.lang);
  return (key: string) => tr(key, lang);
}

/** 补充/合并字典（供后续批量扩展） */
export function extendDict(entries: Record<string, string>) {
  Object.assign(enDict, entries);
}
