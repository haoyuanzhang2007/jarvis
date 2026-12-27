/** Display names only. Filters and pagination always use the original event keys. */
const english = new Map(Object.entries({
  role_changed: "changed the role of",
  ownership_transferred: "transferred ownership of",
}));

const chinese = new Map(Object.entries({
  created: "创建", updated: "更新", edited: "编辑", deleted: "删除",
  archived: "移至回收站", trashed: "移至回收站", restored: "恢复",
  resolved: "解决", reopened: "重新打开", shared: "分享", unshared: "取消分享",
  moved: "移动", duplicated: "创建副本", imported: "导入", exported: "导出",
  role_changed: "更改角色", ownership_transferred: "转移所有权",
  left: "退出", removed: "移除", invited: "邀请", renamed: "重命名",
  published: "发布", unpublished: "取消发布", viewed: "查看", added: "添加",
}));

const entities = new Map(Object.entries({
  page: "页面", row: "记录", workspace: "工作区", database: "数据库", comment: "评论",
  ticket: "工单", member: "成员", widget: "小组件", file: "文件", user: "用户",
  task: "任务", label: "标签", block: "区块", favorite: "收藏", view: "视图",
}));

export function auditActionLabel(type: string, locale = "en"): string {
  const segment = type.slice(type.lastIndexOf(".") + 1);
  const labels = locale.startsWith("zh") ? chinese : english;
  return labels.get(segment) ?? segment.replace(/_/g, " ");
}

export function auditEntityLabel(type: string, locale: string): string {
  return locale.startsWith("zh") ? entities.get(type) ?? type : type;
}
