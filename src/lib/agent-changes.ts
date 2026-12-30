import { attachmentLimit } from "./agent-files";

/** Only this display projection travels in chat. Recovery snapshots, native
 * paths and actor information never enter a model prompt or chat response. */
export type AgentChange = {
  id: string;
  tool: string;
  verb?: import("./agent-verbs").AgentVerb;
  label: string;
  pageId?: string;
  viewId?: string;
  tableIndex?: number;
  download?: { size: number; format: string };
  source?: { id: string; title: string };
  undone?: boolean;
  preview?: {
    before: string;
    after: string;
    zh?: {before:string;after:string};
    leading?: string;
    trailing?: string;
    truncated?: boolean;
  };
};

export type AgentRead = {
  name: string;
  title?: string;
  pageId?: string;
  viewId?: string;
};

export type ActivityMeasure = {
  unit: "pages" | "blocks" | "rows" | "databases" | "sources" | "files" | "characters" | "properties" | "messages";
  count: number;
  total?: number;
};

export type AgentActivity = {
  verb?: import("./agent-verbs").AgentVerb;
  elapsedMs?: number;
  measure?: ActivityMeasure;
  unchanged?: boolean;
  name: string;
  state: "started" | "done" | "error";
  label?: string;
  pageId?:string;
  viewId?:string;
};

export type AgentFile = {
  handle: string;
  name: string;
  size: number;
  editable?: boolean;
};

export type AgentStreamEvent =
  | { type: "stage"; stage: import("./agent-progress").LocalStage }
  | { type:"review"; reviewer:import("./codex-routing").Target }
  | { type:"model"; messageId?:string; decision: import("./codex-routing").CodexDecision }
  | { type:"progress"; event: import("./agent-progress").ProgressText }
  | { type: "web"; results: import("./web-sources").WebSource[] }
  | { type: "text"; delta: string }
  | { type: "activity"; event: AgentActivity }
  | { type: "change"; change: AgentChange }
  | { type: "error"; error: string }
  | { type: "end" };

/** A grouped undo only targets edits that are still applied. */
export function agentUndoLabel(changes: readonly AgentChange[], zh: boolean) {
  if (changes.length <= 1) return zh ? "撤销" : "Undo";
  if (changes.some(change => change.undone)) return zh ? "撤销其余更改" : "Undo remaining";
  return zh ? "全部撤销" : "Undo all";
}

export function agentGroup(tool: string) {
  if (tool === "remember_preference") return "memory";
  if (tool === "mark_as_skill") return "skill";
  if (tool.includes("file") || tool === "create_download") return "file";
  if (
    tool.includes("database") ||
    tool.includes("property") ||
    tool.includes("template")
  )
    return "database";
  if (tool.includes("comment")) return "comment";
  if (
    tool.includes("ticket") ||
    tool.includes("cycle") ||
    tool.includes("project")
  )
    return "project";
  return "page";
}

export function agentActivityText(name: string, zh: boolean) {
  const labels: Record<string, [string, string]> = {
    search_web: ["Searching the web", "正在搜索网页"],
    remember_preference: ["Saving memory", "正在保存记忆"],
    mark_as_skill: ["Adding to skills", "正在添加到技能库"],
    read_skill: ["Reading skill", "正在读取技能"],
    read_meeting: ["Reading meeting notes", "正在读取会议记录"],
    read_conversation:["Reading chat history","正在回查本次对话"],
    read_discussion:["Reading discussion","正在查看讨论记录"],
    get_comments: ["Reading comments", "正在读取评论"],
    inspect_image: ["Looking at image", "正在查看图片"],
    insert_attachment: ["Adding attachment to page", "正在将附件插入页面"],
    read_discussion_attachment:["Reading discussion attachment","正在读取讨论附件"],
    read_page_attachment: ["Reading page attachment", "正在读取页面附件"],
    format_media: ["Formatting media", "正在调整媒体格式"],
    list_attachments: ["Checking attachments", "正在查看附件"],
    list_page_versions: ["Checking page history", "正在查看版本历史"],
    list_templates: ["Finding templates", "正在查找模板"],
    template_manage: ["Editing a template", "正在编辑模板"],
    list_notifications: ["Checking inbox", "正在查看收件箱"],
    notification_manage: ["Updating inbox", "正在更新收件箱"],
    favorite_manage: ["Updating page preferences", "正在更新页面偏好"],
    list_trash: ["Looking in trash", "正在查找回收站"],
    get_ticket: ["Reading a task", "正在读取任务"],
    list_tickets: ["Looking up tasks", "正在查找任务"],
    cycle_manage: ["Updating cycles", "正在更新迭代"],
    project_manage: ["Updating a project", "正在更新项目"],
    list_projects: ["Finding projects", "正在查找项目"],
    search_pages: ["Searching pages", "正在搜索页面"],
    get_page: ["Reading page", "正在读取页面"],
    visual_guide: ["Checking interactive visual","正在检查交互图示"],
    read_page: ["Reading page", "正在读取页面"],
    get_page_tree: ["Browsing the workspace", "正在浏览工作区"],
    get_page_links: ["Checking page links", "正在查看页面引用"],
    get_backlinks: ["Checking backlinks", "正在查找反向链接"],
    list_databases: ["Finding databases", "正在查找数据库"],
    get_database_schema: ["Reading database properties", "正在读取数据库属性"],
    search_places: ["Looking up a place", "正在查找地点"],
    query_database_view: ["Reading a database view", "正在读取数据库视图"],
    query_database_rows: ["Looking up records", "正在查询记录"],
    create_page: ["Creating page", "正在创建页面"],
    create_download: ["Preparing a file", "正在生成文件"],
    create_database_from_table: ["Creating database", "正在创建数据库"],
    import_markdown: ["Importing Markdown", "正在导入 Markdown"],
    update_page: ["Updating page", "正在更新页面"],
    format_blocks: ["Formatting blocks", "正在调整内容块排版"],
    edit_page: ["Editing page", "正在编辑页面"],
    suggest_edits: ["Proposing edits", "正在整理修改建议"],
    edit_selection: ["Editing selection", "正在修改选中内容"],
    transfer_blocks: ["Moving blocks", "正在移动内容块"],
    insert_page_link: ["Linking pages", "正在关联页面"],
    page_lifecycle: ["Organizing pages", "正在整理页面"],
    block_manage: ["Editing blocks", "正在编辑内容块"],
    append_blocks: ["Adding blocks", "正在添加内容块"],
    database_manage: ["Editing database", "正在编辑数据库"],
    update_property_value: ["Updating properties", "正在更新属性"],
    comment_manage: ["Updating comments", "正在更新评论"],
    ticket_manage: ["Updating tasks", "正在更新任务"],
    read_local_file: ["Reading file", "正在读取文件"],
    read_file_cells: ["Reading spreadsheet cells", "正在读取单元格"],
    edit_file_cells: ["Updating spreadsheet cells", "正在更新单元格"],
    edit_office_file: ["Editing text", "正在修改文档文字"],
    edit_local_file: ["Editing file", "正在编辑文件"],
    list_local_files: ["Finding attached files", "正在查找所选文件"],
  };
  return (
    labels[name]?.[zh ? 1 : 0] ??
    (zh ? "正在处理工作区内容" : "Working in your workspace")
  );
}

/** Keep only display values from the native event. The backend independently
 * verifies the ticket, its workspace, expiry and file identity. */
export function nativeSelection(payload: unknown) {
  const value =
    payload && typeof payload === "object"
      ? (payload as { files?: unknown; skipped?: unknown })
      : {};
  const files: AgentFile[] = [];
  const input = Array.isArray(value.files) ? value.files : [];
  for (const item of input.slice(0, 5)) {
    if (!item || typeof item !== "object") continue;
    const { handle, name, size } = item;
    if (
      typeof handle !== "string" ||
      !/^[a-f0-9]{64}$/.test(handle) ||
      files.some((entry) => entry.handle === handle)
    )
      continue;
    if (
      typeof name !== "string" ||
      !name ||
      name.length > 255 ||
      /[\\/\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(name)
    )
      continue;
    if (!Number.isSafeInteger(size) || size < 0 || size > attachmentLimit(name))
      continue;
    files.push({
      handle,
      name,
      size,
      ...(typeof item.editable === "boolean"
        ? { editable: item.editable }
        : {}),
    });
  }
  return {
    files,
    skipped: input.length > files.length || Boolean(value.skipped),
  };
}
