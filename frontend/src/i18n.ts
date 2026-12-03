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

  // —— 列类型 ——
  '勾选': 'Checkbox', '多选': 'Dropdown', '镜像': 'Mirror', '前置': 'Dependency',
  '前置任务': 'Dependency', '星级': 'Rating', '标签': 'Tags', '长文本': 'Long text',
  '所有人可编辑': 'Everyone can edit', '仅负责人编辑': 'Owner only edit',
  '所有人可见': 'Everyone can view', '仅负责人可见': 'Owner only view',

  // —— 筛选 ——
  '是今天': 'Today', '本周': 'This week', '本月': 'This month', '过去 7 天': 'Last 7 days',
  '过去 30 天': 'Last 30 days', '已过期': 'Past', '未到期': 'Future', '时间段内': 'In range',
  '等于': 'Equals', '不等于': 'Not equals', '大于': 'Greater than', '小于': 'Less than',
  '范围内': 'In range', '包含': 'Contains', '不包含': 'Not contains', '为空': 'Is empty', '非空': 'Is not empty',
  '筛选条件': 'Filters', '添加条件': 'Add filter', '清除全部': 'Clear all', '— 选择 —': '— Select —',
  '还没有筛选条件，点下方添加': 'No filters yet, add one below', '数值': 'Number', '值': 'Value', '从': 'From', '到': 'To',
  '全部成员': 'All members', '搜索此 Board 的条目…': 'Search items in this board…',

  // —— 角色 / 成员 ——
  '可编辑': 'Editor', '只读': 'Viewer', '访客': 'Guest',
  '成员与权限': 'Members & permissions', '添加成员': 'Add member', '选择公司内成员…': 'Select a member…',
  '（负责人）': ' (Owner)', '移除': 'Remove', '已添加成员': 'Member added', '已移除成员': 'Member removed',
  '添加失败': 'Add failed', '移除失败': 'Remove failed', '改角色失败': 'Change role failed',
  '已改为': 'Changed to',

  // —— 视图管理 ——
  '已保存视图': 'Saved views', '保存当前排序为新视图': 'Save current sort as a view', '视图名': 'View name',
  '保存视图': 'Save view', '删除视图': 'Delete view', '解锁': 'Unlock', '锁定（仅负责人可改配置）': 'Lock (owner-only config)',
  '设为我的默认视图': 'Set as my default view', '点击应用视图': 'Apply view',
  '还没有保存的视图——先点表头排序，再起个名字保存': 'No saved views — sort columns, then name and save',
  '一键套用预设视图集（表格/看板/日历/甘特/Workload/分析）': 'Apply preset view set (Table/Board/Calendar/Gantt/Workload/Insights)',
  '当前排序': 'Current sort', '降序': 'Desc', '升序': 'Asc', '未排序': 'Unsorted',
  '已套用预设视图集': 'Preset views applied', '套用预设视图集失败': 'Failed to apply presets',
  '该视图已被负责人锁定，配置不可修改': 'View is locked by owner',
  '保存视图失败': 'Save view failed', '已删除视图': 'View deleted',
  '已设为我的默认视图': 'Set as default view', '设置失败': 'Set failed', '操作失败': 'Operation failed',
  '已锁定（仅负责人可改）': 'Locked (owner only)', '已解锁': 'Unlocked',

  // —— 条目 / 列 / 分组操作 ——
  '新条目': 'New item', '新建条目': 'New item', '创建中…': 'Creating…', '导入中…': 'Importing…',
  '已新建条目，单击"条目"单元格重命名': 'Item created — click the name cell to rename',
  '新建失败': 'Create failed', '已新建条目': 'Item created',
  '先勾选要删除的行（左侧复选框）': 'Select rows first (left checkbox)',
  '把选中的': 'Move the selected', '行移入回收站？': 'rows to recycle bin?',
  '已移入回收站': 'moved to recycle bin',
  '新增列': 'New column', '列名': 'Column name', '现有列': 'Existing columns', '新增分组': 'New group',
  '分组名（看板列）': 'Group name (board column)', '已添加列': 'Column added', '添加列失败': 'Add column failed',
  '已添加分组': 'Group added', '添加分组失败': 'Add group failed',
  '删除列': 'Delete column', '已删除列': 'Column deleted', '删除列失败': 'Delete column failed',
  '列已删除': 'Column deleted', '列已复制': 'Column duplicated', '复制列失败': 'Duplicate column failed',
  '分组已重命名': 'Group renamed', '重命名分组失败': 'Rename group failed', '已重命名': 'Renamed',
  '分组已删除，条目已移至未分组': 'Group deleted, items moved to ungrouped', '删除分组失败': 'Delete group failed',
  '分组已复制（含条目）': 'Group duplicated (with items)', '复制分组失败': 'Duplicate group failed',
  '行已复制': 'Row duplicated', '复制行失败': 'Duplicate row failed', '行已移至回收站': 'Row moved to recycle bin',
  '删除行失败': 'Delete row failed', '行已移动': 'Row moved', '移动行失败': 'Move row failed',
  '已添加常用列：负责人 / 状态 / 截止日期': 'Common columns added: Owner / Status / Due date',
  '一键添加常用列（负责人 / 状态 / 截止日期）': 'Add common columns (Owner / Status / Due date)',
  '截止日期': 'Due date',
  '删除列「': 'Delete column "', '」？该列所有数据会一并删除，不可恢复。': '"? All data will be deleted.',
  '列级权限：谁可以编辑这一列（与限制查看互斥）': 'Column permission: who can edit this column',
  '列级权限：谁可以看这一列（与限制编辑互斥）': 'Column permission: who can view this column',
  '分组（双击名称重命名）': 'Groups (double-click to rename)', '删除分组（条目会变为无分组）': 'Delete group',
  '重命名分组': 'Rename group', '双击重命名': 'Double-click to rename',
  '已限制为仅负责人编辑': 'Restricted to owner edit', '已限制为仅负责人可见': 'Restricted to owner view',
  '已解除限制': 'Restriction removed', '修改列权限失败': 'Update column permission failed',
  '该行已被他人修改，已自动合并保存': 'Row changed by others, merged', '该行已被他人修改，正在加载最新内容…': 'Row changed by others, reloading…',
  '该列仅负责人（owner）可编辑': 'This column is owner-only', '保存失败': 'Save failed',
  '该列': 'This column', '已同步': 'Synced', '个选中行': 'selected rows',
  '排序已保存': 'Sort saved', '排序保存失败': 'Sort save failed',
  '重命名标签': 'Rename label', '重命名选项': 'Rename option', '点击换色': 'Click to recolor',
  '已停用，点恢复': 'Disabled, click to restore', '点击停用标签 · 双击重命名 · 点色块换色 · Shift+点设完成': 'Click to disable · double-click rename · click color · shift+click set done',
  '仅负责人可修改标签': 'Owner-only labels', '预置选项（双击重命名 · 点击 × 删除）': 'Preset options (double-click rename · × delete)',
  '预置选项': 'Preset options', '＋ 新标签': '+ New label', '＋ 新选项': '+ New option',
  '已恢复标签': 'Label restored', '已停用标签': 'Label disabled', '修改标签失败': 'Update label failed',
  '至少保留一个完成语义标签': 'Keep at least one done label', '不再算作': 'no longer counts as', '已设为': 'set as', '完成状态': 'done',
  '选项': 'Option', '已存在': 'already exists', '已添加选项': 'Option added', '添加选项失败': 'Add option failed',
  '删除选项': 'Delete option', '已删除选项': 'Option deleted', '删除选项失败': 'Delete option failed',
  '重命名失败': 'Rename failed', '改色失败': 'Recolor failed', '修改失败': 'Update failed',
  '示例': 'Example', '条示例条目？': 'sample items?',
  '已删除': 'Deleted', '示例条目': 'sample items', '批量改状态': 'Batch set status', '批量编辑': 'Batch edit',
  '成功': 'success', '失败': 'failed', '条目': 'Item', '名称': 'Name', '任务': 'Task',

  // —— 导入导出 ——
  '导出 Excel': 'Export Excel', '（筛选后）': ' (filtered)', '导入 Excel': 'Import Excel',
  '已导出 Excel': 'Exported to Excel', '导入失败：表格无数据行': 'Import failed: no data rows',
  '导入失败': 'Import failed', '导入完成：成功': 'Import done: ', '确认导入': 'Confirm import', '行': 'rows',
  '导入预览': 'Import preview', '列映射': 'Column mapping', '→ 条目名': '→ Item name', '→ 新建列': '→ New column',
  '→ 忽略（无匹配列）': '→ Ignore (no match)', '前 5 行样例': 'First 5 rows sample',
  '（空行/无条目名）': '(empty row/no name)', '逗号/顿号分隔多个标签': 'Comma/、 separated tags',
  '输入新值': 'Enter new value',

  // —— 空状态 / 批量 ——
  '这个 Board 还没有条目': 'This board has no items yet',
  '点左上角「＋ 新建条目」开始，或用「列与分组」先建状态/人员/日期列': 'Click "+ New item" to start, or add Status/People/Date columns first',
  '已选': 'selected', '改状态…': 'Set status…', '选择列': 'Select column', '选择列…': 'Select column…',
  '— 清空 —': '— Clear —',
  '将所选行的该列统一改为新值': 'Set the column to a new value for selected rows',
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

/** 全局翻译函数（读取当前语言，语言切换后整页刷新即全量生效）。深层组件用 `import { t }` 直接用，无需 hook */
export function t(key: string): string {
  return tr(key, useI18n.getState().lang);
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

// 批量补全脚本迁移出的词条
extendDict({
  ' · 前置任务未完成，阻塞中': ' · Blocked by unfinished dependency',
  ' · 已完成': ' · Done', ' · 已逾期': ' · Overdue',
  'Board 名称': 'Board name', 'Dashboard 名称': 'Dashboard name',
  '{列名} 引用列，支持 + - * / 比较(> < = !=) IF/AND/OR/SWITCH CONCATENATE/DAYS/FORMAT_DATE SUM/AVG/COUNT/ROUND/ABS': '{Column} reference, supports + - * / compare(> < = !=) IF/AND/OR/SWITCH CONCATENATE/DAYS/FORMAT_DATE SUM/AVG/COUNT/ROUND/ABS',
  '— 未分配 —': '— Unassigned —', '— 未设置 —': '— Not set —', '— 未评分 —': '— Unrated —',
  '— 清除前置 —': '— Clear dependency —', '— 清除状态 —': '— Clear status —', '— 清除负责人 —': '— Clear owner —', '— 清除镜像 —': '— Clear mirror —',
  '✎ 批量编辑': '✎ Batch edit', '✓ 添加': '✓ Add',
  '一': 'One', '二': 'Two', '三': 'Three', '四': 'Four', '五': 'Five', '六': 'Six',
  '中文原文': 'Chinese', '为你选好了模板': 'Templates ready for you', '主题': 'Theme',
  '事项': 'Item', '事项名称': 'Item name', '产品需求管理': 'Product requirements',
  '仅负责人可编辑': 'Owner only edit', '今天': 'Today', '从 ': 'from ', '从模板创建': 'Create from template',
  '任务名': 'Task name', '任务名称': 'Task name', '你们团队大概多少人？': 'How many people are on your team?',
  '信息': 'Info', '修改了单元格': 'changed a cell', '修改字段': 'Update field',
  '全局搜索（⌘K）': 'Global search (⌘K)', '内容': 'Content', '写更新，@ 提及同事…': 'Write an update, @mention…',
  '冻结列': 'Freeze column', '取消冻结': 'Unfreeze', '已冻结': 'Frozen',
  '分组列': 'Group column', '分组列（柱）': 'Group column (bar)', '分组占比': 'Group share',
  '创建': 'Create', '创建了条目': 'created an item', '创建并开始': 'Create & start', '创建自动化': 'Create automation',
  '删除了条目': 'deleted an item', '删除行': 'Delete row', '删除这个图表？': 'Delete this chart?',
  '加载中…': 'Loading…', '加载分析…': 'Loading insights…', '加载失败': 'Load failed',
  '动态': 'Updates', '动态流': 'Activity', '勾选了子任务': 'checked a subitem', '历史': 'History',
  '双轴图': 'Dual axis', '发布': 'Publish', '可选': 'Optional', '合计': 'Total', '团队负载': 'Team workload',
  '填写了单元格': 'filled a cell', '复制分组': 'Duplicate group', '复制行': 'Duplicate row',
  '天时，': ' days, ', '字段': 'Field', '完成百分比': 'Percent complete', '完成进度': 'Progress',
  '实时预览': 'Live preview', '小数位': 'Decimal places', '就': ' on ', '已': '',
  '已删除自动化': 'Automation deleted', '已勾选': 'Checked', '市场活动': 'Marketing campaign', '平均': 'Average',
  '建议从模板开始，保持团队结构一致 · 可附带示例数据快速上手': 'Start from a template for consistency · optional sample data',
  '开始日期': 'Start date', '开始日期列': 'Start date column', '当': 'When', '恢复了条目': 'restored an item',
  '成交日期': 'Close date', '成交趋势': 'Deal trend',
  '成员排行': 'Member ranking', '成员排行 + 动态 + 逾期': 'Ranking + activity + overdue',
  '成员负载': 'Member workload', '成员负载排行': 'Workload ranking', '成员负载排行（未完成条目）': 'Workload ranking (open items)',
  '我的第一个看板': 'My first board', '我的第一个项目': 'My first project', '打开详情': 'Open details',
  '折叠列': 'Collapse column', '折线图': 'Line chart', '拖动调整大小': 'Drag to resize', '拖拽排序': 'Drag to sort',
  '招聘管线': 'Hiring pipeline', '指标': 'Metric', '指标（多选）': 'Metrics (multi)',
  '按列分桶…': 'Group by column…', '按日期趋势': 'Trend by date', '按日期趋势（填充）': 'Trend by date (area)',
  '按阶段占比 + 金额汇总 + 趋势': 'Stage share + amount + trend', '改为': 'changed to',
  '数值列': 'Number column', '数值列（线）': 'Number column (line)', '数值列（跨板同名）': 'Number column (cross-board)',
  '数字卡': 'Number card', '新分组名称': 'New folder name', '新建分组名称': 'New folder name',
  '新建子任务，回车添加': 'New subitem, Enter to add', '新条目创建': 'item created', '新条目被创建': 'an item was created',
  '无值': 'No value', '无匹配成员': 'No matching member', '无条目': 'No items', '日': 'Day',
  '日期列': 'Date column', '日期列（跨板同名）': 'Date column (cross-board)', '日落橙': 'Sunset orange',
  '时间安排': 'Schedule', '时，': ' hours, ', '显示条数': 'Show count',
  '暂无分配记录': 'No assignments', '暂无动态': 'No updates', '暂无变更记录': 'No history',
  '暂无可预览数据': 'No preview data', '暂无子任务': 'No subitems', '暂无数据': 'No data',
  '最大': 'Max', '最小': 'Min', '有变更': 'Has changes',
  '未勾选': 'Unchecked', '未完成': 'Open', '未完成负载': 'Open workload', '未开始': 'Not started',
  '条数': 'count', '条目列表': 'Item list', '条目名': 'Item name', '条目名称': 'Item name',
  '条目截止日期临近': 'item due soon', '条目时间条': 'item bar', '条目状态变为': 'item status changed to',
  '柱 + 线双指标': 'Bar + line dual', '柱状图': 'Bar chart', '标题': 'Title', '森林绿': 'Forest green',
  '模板加载中…': 'Loading templates…', '汇总 · 点击列底部切换': 'Summary · click column footer to switch',
  '没有匹配筛选条件的行——调整筛选或清除条件': 'No rows match filters — adjust or clear',
  '没有可用数据': 'No data available', '没有逾期任务': 'No overdue tasks', '海洋蓝': 'Ocean blue',
  '添加了列': 'added a column', '添加了子任务': 'added a subitem', '添加图表': 'Add chart', '添加新列': 'Add column',
  '点击下载': 'Click to download', '点击切换：无 → 求和 → 均值 → 计数 → 最小 → 最大': 'Click to switch: None → Sum → Avg → Count → Min → Max',
  '点击打开条目详情': 'Click to open item', '点击排序 · 右边缘拖拽调宽': 'Click to sort · drag right edge to resize',
  '点击排序 · 右键列菜单 · 拖拽换序 · 右边缘拖拽调宽': 'Click sort · right-click menu · drag reorder · drag edge resize',
  '点击重命名': 'Click to rename', '点击预览': 'Click to preview',
  '状态分布': 'Status distribution', '状态计数': 'Status count', '甘特图': 'Gantt chart', '甘特视图': 'Gantt view',
  '用一句话创建自动化': 'Create automation in one sentence', '确认执行': 'Confirm & run', '示例：': 'Example: ',
  '移动分组': 'Move group', '移动到分组：': 'Move to folder: ', '移动失败，已回滚': 'Move failed, rolled back',
  '系统': 'System', '绑定「按状态」使用的状态列': 'Status column for "by status"',
  '结束日期列': 'End date column', '结束日期列（可选）': 'End date column (optional)', '编辑图表': 'Edit chart',
  '聚合方式': 'Aggregation', '自动': 'Auto', '自动化已创建': 'Automation created', '被指派给我': 'assigned to me',
  '计数': 'Count', '设为': 'Set as', '该列仅负责人可见': 'This column is owner-only',
  '请选择目标分组': 'Select target group', '请选择要修改的列': 'Select column to update', '跳过，稍后再说': 'Skip for now',
  '输入公式（如 {数字} * 2）': 'Enter formula (e.g. {Number} * 2)', '近期动态': 'Recent activity', '近期操作': 'Recent actions',
  '还没有动态，写下第一条吧': 'No updates yet, write the first', '还没有条目分配人员': 'No items assigned',
  '还没有条目设置了日期': 'No items with dates', '还没有自动化——用上面的句子创建一个': 'No automations — create one above',
  '这一天没有条目': 'No items on this day', '进度 + 状态分布 + 预算 + 甘特 + 表格': 'Progress + status + budget + Gantt + table',
  '进度条': 'Progress bar', '连接看板…': 'Connect board…', '选择一个列来按其值分桶': 'Select a column to group by',
  '选择值…': 'Select value…', '选择图表类型后实时预览': 'Select chart type for live preview', '选择新类型…': 'Select new type…',
  '逗号分隔多个标签': 'Comma separated tags', '通知相关负责人': 'Notify assignee', '通知负责人': 'Notify owner',
  '重命名了列': 'renamed a column', '重命名了条目': 'renamed an item', '金额': 'Amount', '销售漏斗': 'Sales funnel',
  '问我任何关于这个 Board 的问题…（Enter 发送，Shift+Enter 换行）': 'Ask me anything about this board… (Enter to send)',
  '阶段': 'Stage', '阶段占比': 'Stage share', '阻塞': 'Blocked', '需求池': 'Backlog',
  '面积图': 'Area chart', '项目总览': 'Project overview', '预算': 'Budget', '预览加载中…': 'Loading preview…',
  '颜色主题': 'Color theme', '饼图': 'Pie chart', '默认蓝': 'Default blue',
  '（升序）': ' (asc)', '（当前值）': ' (current)', '（无名称）': ' (untitled)', '（未分配）': ' (unassigned)', '（降序）': ' (desc)',
  '＋ 新建选项（回车添加）': '+ New option (Enter to add)',
});

// 批量补全（第二轮：模板字符串拆分 + 行内 JSX 产生的词条）
extendDict({
  ' · ⤴ 阻塞中': ' · ⤴ Blocked', '(空行/无条目名)': '(empty row/no name)', '+ 新建分组': '+ New group',
  '1-10 人': '1-10 people', '11-50 人': '11-50 people', '51-200 人': '51-200 people',
  '3 个问题帮你搭好第一个看板（约 30 秒）': '3 questions to set up your first board (~30s)',
  'AI 操作': 'AI action', 'AI 正在查询…': 'AI is searching…', 'Token 用户': 'Token user', '⧉ 视图': '⧉ Views',
  '不会被删除。': 'will not be deleted.', '个分组': 'groups',
  '个图表 · 拖拽排序 · 右下角调整大小': 'charts · drag to sort · resize from corner',
  '仅看板负责人可修改结构（列/分组）；你可以编辑条目内容': 'Only the owner can change structure; you can edit items',
  '从模板快速创建': 'Create from template', '会回到': 'will return to', '你们主要用它做什么？': 'What do you mainly use it for?',
  '保存失败：': 'Save failed: ', '保存视图失败：': 'Save view failed: ', '修改': 'Update',
  '修改列权限失败：': 'Update permission failed: ', '修改失败：': 'Update failed: ', '修改标签失败：': 'Update label failed: ',
  '共': 'Total', '内置列结构 + 分组 + 5 条示例条目——进来看一眼就懂怎么用': 'Built-in columns + groups + 5 sample items',
  '分组内条目将移至未分组。': 'Items will move to ungrouped.', '分组内的': 'in the folder',
  '分组列（状态/多选/人员等）': 'Group column (status/dropdown/people)', '分组已重命名为': 'Group renamed to',
  '列': 'Column', '列展示': 'column view', '列已隐藏': 'Column hidden', '列类型已更改为': 'Column type changed to',
  '列统计': 'column stats', '创建 →': 'Create →', '创建失败：': 'Create failed: ', '创建子任务失败：': 'Create subitem failed: ',
  '创建未返回 Board ID': 'Create did not return board ID', '删除分组失败：': 'Delete group failed: ',
  '删除列失败：': 'Delete column failed: ', '删除失败：': 'Delete failed: ', '删除自动化': 'Delete automation',
  '删除行失败：': 'Delete row failed: ', '删除选项失败：': 'Delete option failed: ', '前置：': 'Dependency: ',
  '加载失败：': 'Load failed: ', '去看板视图把条目拖进去': 'drag items into it in board view',
  '可从回收站恢复。': 'Recoverable from recycle bin.', '可在审计日志追溯并撤销': 'traceable in audit log',
  '各 Board 进度': 'Board progress', '周视图': 'Week view', '团队规模：': 'Team size: ',
  '复制分组失败：': 'Duplicate group failed: ', '复制列': 'Duplicate column', '复制列失败：': 'Duplicate column failed: ',
  '复制失败：': 'Duplicate failed: ', '复制行失败：': 'Duplicate row failed: ', '多 Board 多指标聚合': 'Multi-board metrics',
  '天': 'days', '导入失败：': 'Import failed: ', '导入预览 —': 'Import preview —', '工作量': 'Workload',
  '已使用该选项的单元格会保留原值，但无法再选择。': 'Cells using it keep the value but can no longer select it.',
  '已导出': 'Exported', '已执行': 'Executed', '已显示': 'Showing', '已更新为': 'updated to', '已满（': 'full (',
  '已移动到': 'moved to', '已移至': 'moved to', '已设为我的默认视图：': 'Set as default view: ',
  '已逾期': 'Overdue', '已重命名为': 'renamed to', '年': 'year', '待确认': 'Pending confirmation', '总数': 'Total',
  '恢复失败：': 'Restore failed: ', '截止前': 'days before due', '执行失败：': 'Execution failed: ',
  '批量改状态：成功': 'Batch status: success', '拖动平移': 'drag to move', '拖拽卡片切换列': 'drag cards to switch column',
  '拖拽条目到此处': 'drag items here', '拖拽条目可改日期': 'drag items to change date',
  '拖条平移/边缘拉伸改日期': 'drag to move / stretch edges to change date', '招聘 / HR 流程': 'Recruiting / HR',
  '按「': 'By "', '按分组': 'By group', '按此列排序': 'Sort by this column', '按此列筛选': 'Filter by this column',
  '按状态（': 'By status (', '排序保存失败：': 'Sort save failed: ', '操作失败：': 'Operation failed: ',
  '改名失败：': 'Rename failed: ', '改色失败：': 'Recolor failed: ', '改角色失败：': 'Change role failed: ',
  '数据源 Board（可多选，跨 Board 按同名列聚合）': 'Source boards (multi, aggregate by same column)',
  '数据源 Board（模板图表将绑定到这个 Board）': 'Source board (template charts bind here)',
  '新 Board': 'New board', '新建分组失败：': 'New group failed: ', '新建失败：': 'Create failed: ',
  '新条目创建 →': 'Item created →', '无法拖入': 'cannot drop here', '旧数据保留）': 'old data kept)',
  '显示条数（Top N）': 'Show count (Top N)', '显示隐藏列': 'Show hidden columns', '暂无 Board': 'No boards',
  '更改列类型（当前：': 'Change column type (current: ', '更改类型失败：': 'Change type failed: ',
  '更新了': 'updated', '更新失败：': 'Update failed: ', '月': 'month', '月视图': 'Month view',
  '有人在评论里 @人': 'Someone mentioned in comments', '服务不可用': 'Service unavailable',
  '本 Board 的自动化': 'Automations for this board', '条…': 'more…', '条示例': 'sample items', '条示例条目': 'sample items',
  '条示例条目？（可在回收站找回）': 'sample items? (recoverable from recycle bin)', '条）': 'items)',
  '板': 'board', '模板创建未返回 Board ID': 'Template create did not return board ID', '模板加载失败：': 'Template load failed: ',
  '欢迎来到 Manday': 'Welcome to Manday', '步': 'step', '添加分组失败：': 'Add group failed: ',
  '添加列失败：': 'Add column failed: ', '添加失败：': 'Add failed: ', '添加选项失败：': 'Add option failed: ',
  '清除选择': 'Clear selection', '灰色已完成': 'gray done', '点击 ◀ 折叠列': 'click ◀ to collapse',
  '状态列标签：点一下停用（旧数据保留），再点恢复；带 ✓ 边框的是「完成」语义标签': 'Status labels: click to disable, click again to restore; ✓ border = done',
  '状态列：': 'Status column: ', '状态变为': 'status changed to', '移入回收站': 'Move to recycle bin',
  '移动到': 'Move to', '移动行失败：': 'Move row failed: ', '移除成员': 'Remove member', '移除成员失败：': 'Remove member failed: ',
  '第': 'Step', '筛选后': 'filtered', '红色已逾期': 'red overdue', '组内条目将变为无分组。': 'Items will become ungrouped.',
  '行数据 · 确认后写入当前看板': 'rows · confirm to write to this board', '行，滚动加载更多…': 'rows, scroll to load more…',
  '被 @提及': 'mentioned', '被 @提及 →': 'mentioned →',
  '规则由后台异步执行（触发 → 匹配 → 动作），全部动作记录在审计日志': 'Rules run asynchronously (trigger → match → action), logged in audit',
  '设为团队共享 Dashboard？\n\n点「确定」= 团队共享（部门成员可见可编辑）\n点「取消」= 仅个人': 'Share dashboard with team?\n\nOK = team (dept can view/edit)\nCancel = private',
  '设置失败：': 'Set failed: ', '该仪表盘及其图表将被永久删除。': 'This dashboard and its charts will be permanently deleted.',
  '该列所有数据会一并删除，不可恢复。': 'All data in this column will be deleted.',
  '该看板及其所有条目、列、分组将被永久删除，无法恢复。': 'This board and all its items, columns, groups will be permanently deleted.',
  '请求失败：': 'Request failed: ', '超出 WIP 限制': 'Over WIP limit', '跨 Board 分组统计': 'Cross-board group stats',
  '跨 Board 逾期任务': 'Cross-board overdue tasks', '边缘拉伸改日期）': 'stretch edges to change date)',
  '运营 / 市场活动': 'Operations / marketing', '还有': 'more',
  '还没有图表——点「＋ 添加图表」手动搭建，或': 'No charts yet — click "+ Add chart", or',
  '还没有条目——点「＋ 新建条目」开始（快捷键：↑↓ 导航 · Enter 打开 · Space 勾选 · Esc 清除）': 'No items — click "+ New item" (↑↓ navigate · Enter open · Space check · Esc clear)',
  '这个 Board 没有状态列——句子里的「状态」先用通用标签，请先去表格视图加状态列': 'This board has no status column — add one in table view first',
  '这个 Board 还没有人员列——去表格视图添加一个「人员」列即可统计工作量': 'No people column — add one in table view to track workload',
  '这个 Board 还没有可编辑的列': 'This board has no editable columns',
  '这个 Board 还没有日期列——去表格视图添加一个「日期」列，条目就能以甘特图展示时间安排': 'No date column — add one to show Gantt',
  '这个 Board 还没有日期列——去表格视图添加一个「日期」列，条目就能按截止日期显示在日历上': 'No date column — add one to show calendar',
  '选择 Board…': 'Select board…', '重命名分组失败：': 'Rename group failed: ', '重命名列': 'Rename column',
  '重命名失败：': 'Rename failed: ', '重置列宽': 'Reset column width',
  '锁定后仅负责人可改配置 · ★ 设为我的默认视图（只影响自己）': 'Locked · ★ Set as my default view',
  '镜像自：': 'Mirror from: ', '附带示例数据（5 条样例条目，随时可一键删除）': 'With sample data (5 items)',
  '隐藏列': 'Hide column', '项目管理 / 任务跟踪': 'Project management / task tracking',
  '黄色虚线⤴被前置阻塞': 'yellow dashed ⤴ blocked', '（✕ 删除 · 编辑/查看权限二选一）': '(✕ delete · edit/view permission)',
  '（写操作需要你确认）': '(write requires your confirmation)', '（点击任意处关闭）': '(click anywhere to close)',
  '＋ 添加图表': '+ Add chart', '＋ 添加条件': '+ Add filter',
});

/** 后端错误码 → 中英文（后端 throw 英文错误码，前端按当前语言翻译） */
const errDict: Record<string, { zh: string; en: string }> = {
  'OWNER_ONLY': { zh: '仅看板负责人可操作', en: 'Owner only' },
  'OWNER_ONLY_RENAME': { zh: '仅看板负责人可重命名', en: 'Only the owner can rename' },
  'OWNER_ONLY_ARCHIVE': { zh: '仅看板负责人可归档', en: 'Only the owner can archive' },
  'EDITOR_OR_ABOVE': { zh: '仅编辑者及以上可操作视图', en: 'Editor or above required' },
  'NO_BOARD_ACCESS': { zh: '无权访问该看板', en: 'No access to this board' },
  'NO_BOARD_READ': { zh: '无权限复制此看板', en: 'No permission to duplicate this board' },
  'NO_ADD_COLUMN': { zh: '无权限添加列', en: 'No permission to add column' },
  'FORBIDDEN_COLUMN': { zh: '该列仅负责人可编辑', en: 'This column is owner-only' },
  'FORMULA_READONLY': { zh: '公式列为只读，不可手动填写', en: 'Formula column is read-only' },
  'ATTACHMENT_MANAGED': { zh: '附件列由上传/删除维护，不可直接填写', en: 'Attachment column is managed by upload' },
  'VIEW_NOT_FOUND': { zh: '视图不存在', en: 'View not found' },
  'VIEW_NAME_EXISTS': { zh: '同名视图已存在', en: 'A view with this name already exists' },
  'EDIT_VIEW_EXCLUSIVE': { zh: '限制查看与限制编辑互斥，请二选一', en: 'Restrict view and edit are exclusive' },
  'NO_CONNECT_READ': { zh: '对被连接看板无查看权限', en: 'No view access to the connected board' },
  'ITEM_NOT_FOUND': { zh: '条目不存在', en: 'Item not found' },
  'ATTACHMENT_NOT_FOUND': { zh: '附件不存在', en: 'Attachment not found' },
  'FILE_MISSING': { zh: '文件已丢失', en: 'File is missing' },
  'FILE_REQUIRED': { zh: '缺少文件', en: 'File is required' },
  'FILE_TOO_LARGE': { zh: '文件超过 20MB 限制', en: 'File exceeds 20MB limit' },
  'NO_UPLOAD_PERMISSION': { zh: '无上传权限', en: 'No upload permission' },
  'NO_DOWNLOAD_PERMISSION': { zh: '无下载权限', en: 'No download permission' },
  'OWNER_OR_UPLOADER_ONLY': { zh: '仅上传者或负责人可删除', en: 'Only uploader or owner can delete' },
  'ATTACHMENT_COLUMN_REQUIRED': { zh: 'columnId 必须指向附件列', en: 'columnId must point to an attachment column' },
  'DEV_LOGIN_DISABLED': { zh: '开发登录未开启', en: 'Dev login is disabled' },
  'INVALID_CONFIRM': { zh: '无效或已过期的确认请求，请重新发起', en: 'Invalid or expired confirmation, please retry' },
  'NOT_ALLOWED_CONFIRM': { zh: '无权确认该操作', en: 'Not allowed to confirm this action' },
  'CONFIRM_EXPIRED': { zh: '确认请求已过期（超过 10 分钟），请重新发起', en: 'Confirmation expired (over 10 min), please retry' },
  'LOST_EDIT_PERMISSION': { zh: '你已失去对该看板的编辑权限', en: 'You lost edit access to this board' },
};

/** 翻译后端错误码/消息：命中字典返回对应语言，否则原样返回 */
export function errText(code: string): string {
  const e = errDict[code];
  if (!e) return code;
  return useI18n.getState().lang === 'zh' ? e.zh : e.en;
}

extendDict({ '查看全部': 'View all', '通知中心': 'Notifications', '暂无通知': 'No notifications', '主题': 'Theme', '浅色': 'Light', '深色': 'Dark' });
