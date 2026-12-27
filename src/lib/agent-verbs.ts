import type { AgentChange } from "./agent-changes";

// The client receives a small action key, never the tool's arguments or a path.
const names = {
  create: ["Created", "已创建"],
  memory: ["Saved memory for", "已保存记忆至"],
  skill: ["Added to skills", "已添加到技能库"],
  import: ["Imported", "已导入"],
  rename: ["Renamed", "已重命名"],
  format: ["Formatted", "已调整排版"],
  appearance: ["Restyled", "已修改样式"],
  edit: ["Edited", "已编辑"],
  selection: ["Edited selection in", "已修改选区"],
  check: ["Completed a task in", "已勾选待办"],
  uncheck: ["Reopened a task in", "已取消勾选"],
  link: ["Linked a page in", "已插入引用"],
  append: ["Appended to", "已追加内容"],
  prepend: ["Added to start of", "已在开头插入"],
  insert: ["Inserted in", "已插入内容"],
  remove: ["Removed from", "已删除内容"],
  replace: ["Replaced text in", "已替换文字"],
  accept_edits: ["Accepted edits in", "已采纳修改"],
  rewrite: ["Rewrote", "已重写"],
  archive: ["Moved to trash", "已移到回收站"],
  restore: ["Restored", "已恢复"],
  move: ["Moved", "已移动"],
  duplicate: ["Duplicated", "已创建副本"],
  comment: ["Commented on", "已添加评论"],
  resolve: ["Resolved a comment on", "已解决评论"],
  react: ["Reacted on", "已添加回应"],
  create_row: ["Added row", "已添加记录"],
  create_view: ["Added view", "已添加视图"],
  update_view: ["Updated view", "已修改视图"],
  add_property: ["Added property", "已添加属性"],
  update_property: ["Updated property", "已修改属性"],
  reorder: ["Reordered", "已调整顺序"],
  favorite: ["Favorited", "已加到收藏"],
  unfavorite: ["Unfavorited", "已取消收藏"],
  follow: ["Followed", "已关注"],
  unfollow: ["Unfollowed", "已取消关注"],
  update: ["Updated", "已更新"],
} as const;

export type AgentVerb = keyof typeof names;
export function changeVerb(
  tool: string,
  input: Record<string, unknown>,
): AgentVerb {
  const op = input.action;
  switch (tool) {
    case "remember_preference":
      return "memory";
    case "mark_as_skill":
      return "skill";
    case "create_download":
    case "create_database_from_table":
    case "create_page":
      return "create";
    case "import_markdown":
      return "import";
    case "insert_attachment":
      return "insert";
    case "format_media":
    case "format_blocks":
      return "format";
    case "update_page":
      return input.title !== undefined
        ? "rename"
        : input.content !== undefined
          ? "edit"
          : "appearance";
    case "append_blocks":
      return "append";
    case "favorite_manage":
      return op === "favorite"
        ? input.enabled === false
          ? "unfavorite"
          : "favorite"
        : input.enabled === false
          ? "unfollow"
          : "follow";
    case "comment_manage":
      return op === "create"
        ? "comment"
        : op === "resolve" && input.resolved !== false
          ? "resolve"
          : op === "react"
            ? "react"
            : "update";
    case "edit_selection":
      return "selection";
    case "transfer_blocks":
      return "move";
    case "insert_page_link":
      return "link";
    case "edit_office_file":
      return "replace";
    case "edit_file_cells":
      return "edit";
    case "edit_local_file":
    case "block_manage":
    case "edit_page":
      switch (op) {
        case "append":
        case "prepend":
          return op;
        case "insert":
        case "insert_before":
        case "insert_after":
          return "insert";
        case "delete":
        case "remove_block":
          return "remove";
        case "set_checked":
          return input.checked ? "check" : "uncheck";
        case "move_block":
          return "reorder";
        case "duplicate_block":
          return "duplicate";
        case "revise_passages":
        case "replace_text":
          return "replace";
        case "replace_all":
        case "replace":
          return "rewrite";
        default:
          return "edit";
      }
    case "ticket_manage":
      if (op === "archive") return "update";
      if (op === "comment") return "comment";
  }
  switch (op) {
    case "create":
    case "archive":
    case "restore":
    case "move":
    case "duplicate":
    case "create_view":
    case "update_view":
    case "add_property":
    case "update_property":
    case "create_row":
      return op;
    case "delete_row":
      return "archive";
    case "duplicate_view":
      return "duplicate";
    case "reorder_rows":
    case "reorder_properties":
      return "reorder";
    default:
      return "update";
  }
}

export function isAgentVerb(input: unknown): input is AgentVerb {
  return typeof input === "string" && Object.hasOwn(names, input);
}

export function changeName(change: Pick<AgentChange, "tool" | "verb">, zh: boolean) {
  const verb =
    isAgentVerb(change.verb)
      ? change.verb
      : change.tool === "create_page"
        ? "create"
        : change.tool === "import_markdown"
          ? "import"
          : "edit";
  return names[verb][zh ? 1 : 0];
}

const finished: Record<string, [string, string]> = {
  search_web: ["Searched the web", "已搜索网页"],
  search_pages: ["Searched pages", "已搜索页面"],
  read_skill: ["Used a skill", "已使用技能"],
  read_meeting: ["Read meeting notes", "已读取会议记录"],
  read_conversation:["Read chat history","已回查本次对话"],
  read_discussion:["Read discussion","已查看讨论记录"],
  read_discussion_attachment:["Read discussion attachment","已读取讨论附件"],
  get_comments: ["Read comments", "已读取评论"],
  list_attachments: ["Checked attachments", "已查看附件"],
  list_page_versions: ["Reviewed page history", "已查看版本历史"],
  get_page_version: ["Read a previous version", "已读取历史版本"],
  list_templates: ["Checked templates", "已查看模板"],
  get_ticket: ["Read a task", "已读取任务"],
  list_tickets: ["Searched tasks", "已查找任务"],
  list_labels: ["Checked labels", "已查看标签"],
  list_cycles: ["Checked cycles", "已查看迭代"],
  get_project: ["Read a project", "已读取项目"],
  list_projects: ["Searched projects", "已查找项目"],
  get_workspace_info: ["Checked workspace", "已查看工作区"],
  list_members: ["Looked up members", "已查找成员"],
  list_page_permissions: ["Checked page access", "已查看页面权限"],
  export_page: ["Read page content", "已读取页面内容"],
  export_database: ["Read table data", "已读取表格数据"],
  visual_guide: ["Checked interactive visual","已检查交互图示"],
  read_page: ["Read pages", "已读取页面"],
  get_page: ["Read pages", "已读取页面"],
  get_page_tree: ["Browsed pages", "已查看页面层级"],
  get_page_links: ["Checked page links", "已查看页面引用"],
  get_backlinks: ["Checked backlinks", "已查看反向链接"],
  read_file_cells: ["Read cells", "已读取单元格"],
  inspect_image: ["Inspected image", "已查看图片"],
  read_page_attachment: ["Read page attachment", "已读取页面附件"],
  read_local_file: ["Read attachments", "已读取附件"],
  list_local_files: ["Checked attachments", "已查看附件"],
  list_databases: ["Found databases", "已查找数据库"],
  get_database_schema: ["Checked properties", "已查看数据库属性"],
  search_places: ["Looked up a place", "已查找地点"],
  query_database_view: ["Checked the database view", "已查看数据库视图"],
  query_database_rows: ["Searched records", "已查询记录"],
  suggest_edits: ["Proposed edits", "已提出修改建议"],
  list_trash: ["Searched trash", "已查找回收站"],
  list_notifications: ["Checked inbox", "已查看收件箱"],
};

export function completedActivityText(name: string, zh: boolean): string | undefined {
  return finished[name]?.[zh ? 1 : 0];
}

export function activitySummary(activity: string[], zh: boolean) {
  return Array.from(
    new Set(
      activity.map(
        (tool) =>
          completedActivityText(tool, zh) ??
          (zh ? "已查看工作区" : "Checked workspace"),
      ),
    ),
  ).join(" · ");
}
