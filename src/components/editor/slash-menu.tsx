"use client";

import { JarvisMark } from "@/components/brand/jarvis-mark";
import { recentCodeLanguage } from "@/lib/code-languages";
import { SlashPreview } from "./slash-preview";
import { chartCommands, desktopSlashRows, providerCommands, slashTitles } from "./slash-catalogue";
import { XPostMark } from "@/components/x-post/mark";
import {ChatImportDialog} from "@/components/chat-import";
import { rememberPaint } from "./repeat-paint";
import { blockShortcut } from "@/lib/block-type-keys";
import { shortcutText, useIsMac } from "@/lib/use-is-mac";
import { applyBlockType,digitForBlock } from "./turn-block";
import { consumeSlash } from "./slash-history";
import { insertedTable } from "./table-navigation";
import { separateEdit } from "./edit-history";
import { dismissTrigger, triggerDismissed } from "./dismissed-trigger";
import { isHistoryTransaction } from "@tiptap/pm/history";
import type { Transaction } from "@tiptap/pm/state";
import { prepareTransform } from "./toggle-edit";
import { VIEW_TYPES, ViewIcon, type ViewTypeName } from "../database/view-kinds";
import {useEditorSkills,type EditorSkill} from "./skill-commands";
import {slashSkillLine} from "@/lib/chat-skills";
import { desktopLabel } from "@/lib/desktop-locale";
import {
  useCallback,
  useId,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from "react";
import { createPortal, flushSync } from "react-dom";
import { COMMAND_WINDOW_THRESHOLD, commandGroups, commandRows } from "@/lib/command-window";
import { type Editor } from "@tiptap/react";
import {
  Bookmark as BookmarkIcon,
  AudioLines,
  CodeXml, PanelsTopLeft, Spline, ChartNoAxesCombined, ChartColumn, ChartBar, ChartLine, ChartPie, Hash, AtSign, Globe, Paperclip, File, PanelTop, Blocks,
  CalendarDays,
  Clock3,
  Database,

  Languages,
  Link2,
  MessageCircle,
  Type,
  ChevronRight,
  Columns2,
  Columns3,
  Columns4,
  Compass,
  Copy,
  CornerUpRight,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  ImagePlus,
  Layers,
  Lightbulb,
  List,
  ListOrdered,
  ListTodo,
  ListTree,
  Map as MapIcon,
  Minus,
  MousePointerClick,
  Quote,
  NotebookPen,
  Smile,
  Trash2,
  Radical, SquareSigma,
  Sparkles,
  SquareCode,
  Table as TableIcon,
  Video,
  Workflow
} from "lucide-react";
import { cn } from "@/lib/utils";
import { applyBlockAction } from "./block-command-keys";
import { useFloatingHost } from "@/components/ui/floating-layer";
import { Z } from "@/lib/design-tokens";
import type { AttachmentKind } from "./media-insert";
import { useCaretListbox, useCaretMenu } from "./use-caret-menu";
import { Kbd } from "@/components/ui/kbd";
import { EmptyState } from "@/components/ui/empty-state";
import { TOGGLE_LEVELS, convertibleLabels, formatHeading, colorTextBlock } from "./block-format";
import { nextSlashItem, SLASH_ALIASES, slashTrigger, slashMode } from "@/lib/slash-trigger";
import { sendChatPrompt } from "@/components/topbar/chat-bridge";
import { BLOCK_COLOR_CATALOGUE } from "./extensions/block-colors";
import { requestMove } from "./transfer-editor";
import { EQUATION_EVENT, OPEN_BLOCK_PICKER } from "@/lib/editor-events";
import { MERMAID_TEMPLATES } from "@/lib/diagrams/mermaid-policy";
import { starterUmlDiagram } from "@/lib/diagrams/uml";
import { PLANTUML_TEMPLATES } from "@/lib/diagrams/plantuml-policy";
import { t } from "@/lib/i18n";
import { ASK_AI_SUMMARIZE_PROMPT } from "@/lib/ask-ai-block";
import { BLOCK_TYPES } from "@/lib/block-conversion";
import {
  filterCommands,
  rankCommands,
  type SlashCommand,
} from "@/lib/slash-commands";

/* ---------------------------------------------------------------------------
   Slash menu
   ------------------------------------------------------------------------- */

type I18nKey = Parameters<typeof t>[1];

/** A section the menu can render. `recent` is a synthetic, recency-only slot. */
export type SlashGroupId =
  | "more"
  | "recent"
  | "suggested"
  | "inline"
  | "embeds"
  | "basic"
  | "media"
  | "database"
  | "ai"
  | "colors"
  | "turn"
  | "matches"
  | "skills"
  | "advanced";

/**
 * Section order, in display order. `recent` is always first when it has rows;
 * the rest is the canonical block taxonomy (Notion's Basic / Media / Database /
 * Advanced), so a searched list never reorders itself between keystrokes.
 */
export const SLASH_GROUP_ORDER: readonly SlashGroupId[] = [
  "recent",
  "basic",
  "media",
  "database",
  "advanced",
  "ai",
  "inline",
  "embeds",
  "colors",
];

/**
 * Section headings. English literals awaiting catalogue keys: the i18n
 * catalogue (`src/lib/i18n.ts`) is owned by another slice, so the new section
 * names ship as literals — the same documented fallback the rich-block rows
 * use for their labels.
 */
export const SLASH_GROUP_LABELS: Record<SlashGroupId, string> = {
  recent: "Recently used",
  suggested: "Suggested",
  inline: "Inline",
  embeds: "Embeds",
  basic: "Basic blocks",
  ai: "Jarvis",
  colors: "Color",
  matches: "Filtered results",
  turn: "Turn into",
  skills: "Skills",
  media: "Media",
  database: "Database",
  advanced: "Advanced blocks",
  more: "More blocks",
};

/** Footer key-hint strings (also awaiting catalogue keys). */
export const SLASH_FOOTER_HINTS = {
  navigate: "Navigate",
  select: "Select",
  dismiss: "Dismiss",
} as const;

/** How many habitually-picked rows precede the full catalogue. */
export const SLASH_RECENT_LIMIT = 3;
/** Design bounds used to resolve the slash menu's collision-aware placement. */
export const SLASH_MENU_WIDTH = 324;
export const SLASH_MENU_MAX_HEIGHT = 300;
// Match the fixed option, section title and divider in workspace.css.
const SLASH_ROW = 33;
const SLASH_GROUP = { heading: 34, padding: 0, gap: 11 };
const SLASH_BUFFER = 6 * SLASH_ROW;

/** The presentation shape the surface renders (icons are opaque React nodes). */
export type SlashMenuItem = {
  label: string;
  itemKey?:string;
  group?: SlashGroupId;
  labelKey?: I18nKey;
  hint: string;
  hintKey?: I18nKey;
  icon: React.ReactNode;
  /** Shortcut hint rendered as a right-aligned `Kbd` when present. */
  shortcut?: string;
};


type SlashItem = SlashMenuItem & {
  keywords: string;
  group: Exclude<SlashGroupId, "recent">;
  run?: (chain: ReturnType<Editor["chain"]>) => void;
  importChat?:boolean;
  action?: (locale: string) => void;
  file?: AttachmentKind;
  create?: "PAGE" | "DATABASE";
  customPage?:boolean;
  layout?: ViewTypeName;
  writing?: boolean;
  skill?:EditorSkill;
  edit?: "duplicate" | "delete" | "transfer";
};

/** Slash metadata for a graph type: a {@link SlashItem} minus the injected action. */
type BlockTypeItem = Omit<SlashItem, "action">;

/**
 * The conversion-graph block types the menu can insert. The graph is complete
 * (every block converts into every other, `allowedTargets` reaches all of
 * `BLOCK_TYPES`), so the only exclusions are graph types with no editor
 * adapter. `pullQuote` is the sole one: the editor models it as a `blockquote`
 * variant (`size: "large"`) with no insertion command and no i18n label, so an
 * entry would silently no-op — the same call `block-context-menu.tsx` makes for
 * its "turn into" submenu. It returns here once it gains a command and a label.
 *
 * Keying the table off `BLOCK_TYPES` is the sync guarantee: adding a type to
 * the conversion graph is a `tsc` error here until it is either given an entry
 * (and so reaches the menu through {@link blockItem}) or added to the `Exclude`.
 */
type SlashBlockType = Exclude<(typeof BLOCK_TYPES)[number], "pullQuote">;

/** Insertion command for each insertable graph block type, keyed by type. */
const BLOCK_TYPE_ITEMS: Record<SlashBlockType, BlockTypeItem> = {
  paragraph: { label: "Text", labelKey: "blockText", hint: "Plain paragraph", hintKey: "paragraphHint", icon: <Type className="h-4 w-4" />, keywords: "text paragraph body", group: "basic" },
  h1: { label: "Heading 1", labelKey: "blockHeading1", hint: "Large heading", hintKey: "heading1Hint", icon: <Heading1 className="h-4 w-4" />, keywords: "h1 title", group: "basic" },
  h2: { label: "Heading 2", labelKey: "blockHeading2", hint: "Medium heading", hintKey: "heading2Hint", icon: <Heading2 className="h-4 w-4" />, keywords: "h2 subtitle", group: "basic" },
  h3: { label: "Heading 3", labelKey: "blockHeading3", hint: "Small heading", hintKey: "heading3Hint", icon: <Heading3 className="h-4 w-4" />, keywords: "h3", group: "basic" },
  h4: { label: "Heading 4", labelKey: "blockHeading4", hint: "Extra small heading", hintKey: "heading4Hint", icon: <Heading4 className="h-4 w-4" />, keywords: "h4 small", group: "basic", run: (c) => c.command(formatHeading(4)).run() },
  h5: { label: "Heading 5", labelKey: "blockHeading5", hint: "Tiny heading", hintKey: "heading5Hint", icon: <Heading5 className="h-4 w-4" />, keywords: "h5 tiny", group: "basic", run: (c) => c.command(formatHeading(5)).run() },
  h6: { label: "Heading 6", labelKey: "blockHeading6", hint: "Smallest heading", hintKey: "heading6Hint", icon: <Heading6 className="h-4 w-4" />, keywords: "h6 smallest", group: "basic", run: (c) => c.command(formatHeading(6)).run() },
  bulletedList: { label: "Bulleted list", labelKey: "blockBulletedList", hint: "Unordered list", hintKey: "bulletedListHint", icon: <List className="h-4 w-4" />, keywords: "bullet ul list", group: "basic" },
  numberedList: { label: "Numbered list", labelKey: "blockNumberedList", hint: "Ordered list", hintKey: "numberedListHint", icon: <ListOrdered className="h-4 w-4" />, keywords: "number ol list", group: "basic" },
  todoList: { label: "To-do list", labelKey: "blockTodoList", hint: "Checklist", hintKey: "todoListHint", icon: <ListTodo className="h-4 w-4" />, keywords: "todo task checkbox", group: "basic" },
  toggle: { label: "Toggle", labelKey: "blockToggle", hint: "Collapsible block", hintKey: "toggleHint", icon: <ChevronRight className="h-4 w-4" />, keywords: "toggle collapse fold", group: "basic" },
  quote: { label: "Quote", labelKey: "blockQuote", hint: "Capture a quote", hintKey: "quoteHint", icon: <Quote className="h-4 w-4" />, keywords: "quote blockquote", group: "basic", run: (c) => c.toggleBlockquote().run() },
  callout: { label: "Callout", labelKey: "blockCallout", hint: "Emphasised box", hintKey: "calloutHint", icon: <Lightbulb className="h-4 w-4" />, keywords: "callout note info", group: "basic", run: (c) => c.setCallout({ emoji: "💡" }).run() },
  code: { label: "Code", labelKey: "code", hint: "Code block", hintKey: "codeBlockHint", icon: <SquareCode className="h-4 w-4" />, keywords: "code snippet", group: "basic" },
};

/** Look an insertable graph type's command up by type. */
const blockItem = (type: SlashBlockType): SlashItem => BLOCK_TYPE_ITEMS[type];

/**
 * The menu, in shipped order. Block-type rows are sourced from the graph table
 * above ({@link blockItem}); the inline rows are blocks the conversion matrix
 * does not model (the h4–h6 levels and the embedded/atomic nodes), kept verbatim
 * so their commands and the catalog order the ranker sees are unchanged.
 *
 * `group` places a row in one of the four sections. The ranker still returns a
 * flat list; {@link buildSlashRows} is what buckets it.
 */
const SLASH_ITEMS: SlashItem[] = [
  blockItem("paragraph"),
  blockItem("h1"),
  blockItem("h2"),
  blockItem("h3"),
  blockItem("h4"),
  blockItem("bulletedList"),
  blockItem("numberedList"),
  blockItem("todoList"),
  blockItem("toggle"),
  { label: "Page", icon: <File />, hint: "Create a subpage inside this page", keywords: "page child subpage new", group: "basic", create: "PAGE" },
  blockItem("callout"),
  blockItem("quote"),
  { label: "Table", labelKey: "blockTable", hint: "3×3 table", hintKey: "tableHint", icon: <TableIcon className="h-4 w-4" />, keywords: "table grid rows", group: "basic",
    run: c => c.insertTable({ rows: 3, cols: 3, withHeaderRow: false }).command(({ tr }) => {
      separateEdit(tr).setMeta(insertedTable, true);
      return true;
    }).run() },
  { label: "Divider", labelKey: "blockDivider", hint: "Visual separator", hintKey: "dividerHint", icon: <Minus />, keywords: "divider hr separator line", shortcut: "---", group: "basic", run: (c) => c.setHorizontalRule().run() },
  { label: "Link to page", hint: "Choose an existing page or mention", icon: <Link2 />, keywords: "link to page mention reference", shortcut: "@", group: "basic", run: (c) => c.insertContent("@").run() },
  ...(["h5", "h6"] as const).map((type) => ({ ...blockItem(type), group: "advanced" as const })),
  { label: "Date", hint: "Choose a date to mention", icon: <CalendarDays />, keywords: "date today reminder remind 日历 日期 今天 提醒", group: "inline", run: (c) => c.setMeta("latent:date-mention", true).insertContent("@").run() },
  { label: "Time", hint: "Insert the local time", icon: <Clock3 />, keywords: "time now", group: "inline", run: (c) => c.insertContent(new Date().toLocaleTimeString(undefined, { timeStyle: "short" })).run() },
  { label: "Emoji", icon: <Smile />, hint: "Insert an emoji at the cursor", keywords: "emoji smiley symbol emoticon", group: "inline", run:c=>c.setMeta("latent:inline-emoji",true).insertContent(":").run() },
  { label: "Database - Inline", hint: "Add a database inside the page", icon: <Database/>, keywords: "database db inline embed 嵌入 内联 行内数据库", group:"database",create:"DATABASE",layout:"TABLE" },
  { label: "Database", hint: "Create a full-page database", icon: <Database />, keywords: "database db new full page", group: "database", create: "DATABASE" },
  ...VIEW_TYPES.map(({type, label}): SlashItem => ({
    label: label + " view", hint: "Create a database with this layout", icon: <ViewIcon type={type} />,
    keywords: "database db view " + label + (type === "BOARD" ? " kanban" : type === "CUSTOM" ? " custom 自定义视图" : type === "DASHBOARD" ? " components 仪表盘" : ""),
    group: "database", create: "DATABASE", layout: type,
  })),
  ...chartCommands.map(({label,kind}):SlashItem=>{
    const Icon = {vertical:ChartColumn,bar:ChartBar,line:ChartLine,donut:ChartPie,number:Hash,pie:ChartPie}[kind];
    return {label, icon:<Icon/>,hint:"Create a chart from a new or existing data source",
      group:"database",keywords:"chart database plot graph "+kind,
      run:c=>c.setLinkedDatabase({inline:true,initialView:"CHART",initialChart:kind}).run()};
  }),
  { label:"Mention an agent", icon:<AtSign/>, hint:"Ask a workspace agent for help",keywords:"mention agent @ 助手 代理 提及",group:"inline",run:c=>c.insertContent("@").run() },
  { label:"Mention a page or data source", icon:<FileText/>, hint:"Link to an existing page or data source",keywords:"mention page source reference [[ 提及 引用",group:"inline",run:c=>c.insertContent("[[").run() },
  {label:"Custom page",hint:"Build a full-page tool",icon:<PanelTop/>,keywords:"custom page tool app interactive 自定义页面",create:"PAGE",customPage:true,group:"advanced"},
  {label:"Custom block",hint:"Build a custom interface on this page",icon:<Blocks/>,keywords:"custom block code app interactive 自定义区块",group:"advanced",run:c=>c.insertVisual("html","","block").run()},
  { label: "Tabs", hint: "Organize content in tabs", icon: <PanelsTopLeft />, keywords: "tab tabs panels sections 标签页 选项卡 分栏内容", group: "advanced", run: c => c.insertTabs().run() },
  { label: "Columns · 2", hint: "Two side-by-side columns", icon: <Columns2 className="h-4 w-4" />, keywords: "columns layout grid two side by side", group: "advanced", run: (c) => c.setColumns(2).run() },
  { label: "Columns · 3", hint: "Three side-by-side columns", icon: <Columns3 className="h-4 w-4" />, keywords: "columns layout grid three side by side", group: "advanced", run: (c) => c.setColumns(3).run() },
  { label: "Columns · 4", hint: "Four side-by-side columns", icon: <Columns4 className="h-4 w-4" />, keywords: "columns layout grid four side by side", group: "advanced", run: (c) => c.setColumns(4).run() },
  { label: "Columns · 5", hint: "Five side-by-side columns", icon: <Columns4 />, keywords: "columns layout grid five side by side", group: "advanced", run: c => c.setColumns(5).run() },
  ...TOGGLE_LEVELS.map((level): SlashItem => ({
    label: "Toggle heading " + level, hint: "Collapsible section heading",
    icon: <span className="flex items-center"><ChevronRight/><span className="text-xs font-semibold">{level}</span></span>,
    keywords: "toggle header heading " + level + " collapsible", group: "advanced",
    run: c => c.command(formatHeading(level, true)).run()
  })),
  ...MERMAID_TEMPLATES.map((template) => ({
    label: template.id === "class" || template.id === "sequence" || template.id === "state"
      ? `UML ${template.label}`
      : template.id === "flowchart"
        ? "Mermaid diagram"
        : "Mermaid " + template.label.replace(/ diagram$/i, "") + " diagram",
    hint: template.description,
    icon: <Workflow className="h-4 w-4" />,
    keywords: `mermaid diagram uml ${template.id} ${template.label}`,
    group: "advanced" as const,
    run: (c: ReturnType<Editor["chain"]>) =>
      c
        .insertContent({
          type: "codeBlock",
          attrs: { language: "mermaid" },
          content: [{ type: "text", text: template.source }],
        })
        .run(),
  })),
  ...PLANTUML_TEMPLATES.map((template) => ({
    label: `PlantUML ${template.label}`,
    hint: "Server-free PlantUML",
    icon: <Workflow className="h-4 w-4" />,
    keywords: `plantuml puml uml ${template.id} ${template.label}`,
    group: "advanced" as const,
    run: (c: ReturnType<Editor["chain"]>) =>
      c.insertContent({
        type: "codeBlock",
        attrs: { language: "plantuml" },
        content: [{ type: "text", text: template.source }],
      }).run(),
  })),
  { label: "Visual UML canvas", hint: "Drag-and-drop class, actor and use-case diagrams", icon: <Workflow className="h-4 w-4" />, keywords: "uml visual diagram class actor usecase canvas drag drop figma", group: "advanced", run: (c) => c.insertContent({ type: "umlDiagram", attrs: { data: starterUmlDiagram() } }).run() },
  { label: "Image", labelKey: "blockImage", hint: "Upload or embed", hintKey: "imageHint", icon: <ImagePlus className="h-4 w-4" />, keywords: "image picture photo upload file", group: "media", file: "Image" },
  { label: "Video", hint: "Upload or embed", hintKey: "imageHint", icon: <Video />, keywords: "video movie upload youtube vimeo 视频 影片", group: "media", file: "Video" },
  { label: "Audio", hint: "Upload or embed", hintKey: "imageHint", icon: <AudioLines />, keywords: "audio sound voice upload 录音 音频", group: "media", file: "Audio" },
  { ...blockItem("code"), group: "media" },
  { label: "File", hint: "Upload or embed", hintKey: "imageHint", icon: <Paperclip />, keywords: "file attachment upload 文件 附件", group: "media", file: "File" },
  { label: "Bookmark", labelKey: "blockBookmark", hint: "Link preview card", hintKey: "bookmarkHint", icon: <BookmarkIcon className="h-4 w-4" />, keywords: "bookmark link card url", group: "media", run: (c) => c.setBookmark().run() },
  { label: "Embed", labelKey: "blockEmbed", hint: "YouTube, Vimeo, Figma…", hintKey: "embedHint", icon: <Video className="h-4 w-4" />, keywords: "embed video iframe youtube vimeo", group: "embeds", run: (c) => c.setEmbed().run() },
  { label: "Interactive visual",hint:"Add an interactive chart, lesson or animation",icon:<PanelsTopLeft/>,keywords:"interactive visual intelligent ui openui playground chart graph simulation drawing 交互 可视化 图表 画图 动画 模拟",group:"media",run:c=>c.insertVisual("openui").run() },
  { label: "Database chart",hint:"Link a live chart to a database",icon:<ChartNoAxesCombined/>,keywords:"custom block database live chart graph plot dashboard data linked bar line pie 自定义区块 数据库 图表 数据源 联动 看板 折线图 柱状图",group:"media",run:c=>c.insertVisual("database").run() },
  ...providerCommands.map(([label,provider,terms]):SlashItem=>({
    label,hint:"Connect a public link",keywords:"embed "+terms,group:"embeds",
    icon:<span className="slash-provider" data-provider={provider}><Globe/></span>,
    run:c=>c.setEmbed({provider}).run(),
  })),
  { label: "HTML",hint:"Embed local HTML and canvas",icon:<CodeXml/>,keywords:"html web script embed css javascript canvas 交互式 网页 代码 嵌入",group:"embeds",run:c=>c.insertVisual("html").run() },
  { label: "SVG",hint:"Embed a vector drawing",icon:<Spline/>,keywords:"svg vector drawing illustration draw 矢量 图示 绘图",group:"media",run:c=>c.insertVisual("svg").run() },
  { label: "PDF preview", hint: "Embed an inline PDF viewer", icon: <FileText className="h-4 w-4" />, keywords: "pdf document file preview embed viewer attachment", group: "embeds", file: "PDF" },
  { label: "Map", labelKey: "mapBlock", hint: "Embed a map for a place", icon: <MapIcon className="h-4 w-4" />, keywords: "map location place geo coordinates address directions 地图块 经纬度 坐标", group: "embeds", run: (c) => c.setMapBlock().run() },
  { label: "Breadcrumb", labelKey: "blockBreadcrumb", hint: "Parent page trail", hintKey: "breadcrumbHint", icon: <Compass className="h-4 w-4" />, keywords: "breadcrumb path trail navigation", group: "advanced", run: (c) => c.setBreadcrumb().run() },
  { label: "Move to", hint: "Move this block to another page", icon: <CornerUpRight />, keywords: "moveto move to page 移动到 跨页", group: "advanced", edit: "transfer" },
  { label: "Duplicate", labelKey: "duplicate", hint: "Duplicate this block", icon: <Copy />, keywords: "duplicate clone copy block", group: "advanced", edit: "duplicate" },
  { label: "Delete", labelKey: "delete", hint: "Delete this block", icon: <Trash2 />, keywords: "delete remove block", group: "advanced", edit: "delete" },
  { label: "Synced block", labelKey: "blockSyncedBlock", hint: "Mirror the block above", hintKey: "syncedBlockHint", icon: <Layers className="h-4 w-4" />, keywords: "synced block mirror reference transclusion duplicate", group: "advanced", run: (c) => c.insertSyncedBlock().run() },
  { label: "Synced view", labelKey: "blockSyncedView", hint: "Mirror another page", hintKey: "syncedViewHint", icon: <Layers className="h-4 w-4" />, keywords: "synced view transclusion mirror page", group: "database", run: (c) => c.setPageEmbed().run() },
  { label: "Linked database", labelKey: "blockLinkedDatabase", hint: "Embed a database", hintKey: "linkedDatabaseHint", icon: <Layers className="h-4 w-4" />, keywords: "linked database embed view", group: "database", run: (c) => c.setLinkedDatabase().run() },
  { label: "Calendar", hint: "Month calendar with local events", icon: <CalendarDays className="h-4 w-4" />, keywords: "calendar calender month date event schedule agenda", group: "database", run: (c) => c.setCalendarBlock().run() },
  { label: "Template button", labelKey: "blockTemplateButton", hint: "Insert a template", hintKey: "templateButtonHint", icon: <Copy className="h-4 w-4" />, keywords: "template button snippet meeting tasks", group: "database", run: (c) => c.setTemplateButton({ templateId: "meeting" }).run() },
  { label: "Button", labelKey: "blockButton", hint: "Run an action on click", hintKey: "buttonHint", icon: <MousePointerClick className="h-4 w-4" />, keywords: "button action click run open link template notify", group: "advanced", run: (c) => c.setButton({}).run() },
  { label: "AI Meeting Notes", hint: "Transcribe and summarize a meeting", shortcut: "⇧⌘Y", icon: <NotebookPen />, keywords: "ai meet meeting notes notetaker transcript transcribe recording 会议记录 会议纪要 转写 转录 录音 开会", group: "ai", run: (c) => c.insertMeetingNotes().run() },
  { label: "Ask AI", hint: "Write or edit here with AI", icon: <JarvisMark small className="size-5" />, keywords: "jarvis ai ask assistant generate write", group: "ai", writing: true },
  { label: "AI block", hint: "Save a prompt and refresh its answer", icon: <Sparkles />, keywords: "ai ask block", group: "ai", run: (c) => c.setAskAi({}).run() },
  { label:"X post", hint:"Insert a public post with its images", icon:<XPostMark/>, keywords:"x xpost twitter tweet import 推特 推文 帖子 导入", group:"embeds", run:c=>c.setXPost().run() },
  { label:"Import from ChatGPT", hint:"Paste a conversation or open an export",icon:<MessageCircle/>,keywords:"chatgpt chat gpt import share paste conversations 聊天 对话 导入 迁移 分享",group:"ai",importChat:true },
  { label: "AI chat", hint: "Open a new conversation in the side panel", icon: <MessageCircle />, keywords: "chat assistant", group: "ai", action: () => sendChatPrompt("") },
  { label: "Brainstorm", hint: "Draft ideas with AI", icon: <Lightbulb />, keywords: "ai write brainstorm ideas", group: "ai", action: locale => sendChatPrompt(desktopLabel(locale, "Brainstorm ideas based on this page. ")) },
  { label: "Translate", hint: "Translate this page into another language", icon: <Languages />, keywords: "ai translate language", group: "ai", action: locale => sendChatPrompt(desktopLabel(locale, "Translate this page into ")) },
  { label: "Summarize page", labelKey: "askSummarizePage", hint: "Let AI summarize this page", icon: <Sparkles className="h-4 w-4" />, keywords: "ai summarize summary recap page", group: "ai", run: (c) => c.setAskAi({ mode: "summarize", prompt: ASK_AI_SUMMARIZE_PROMPT }).run() },
  {
    label: "Equation",
    labelKey: "blockEquation",
    hint: "Block math",
    hintKey: "equationHint",
    icon: <SquareSigma className="h-4 w-4" />,
    keywords: "equation math latex katex",
    group: "advanced",
    // Run the shared chain first: it deletes the block-math query and focuses
    // the now-empty paragraph. The equation then replaces that paragraph.
    run: (chain) => {
      chain.run();
      window.dispatchEvent(new CustomEvent(EQUATION_EVENT, { detail: { kind: "block" } }));
    },
  },
  { label: "Table of contents", labelKey: "blockTableOfContents", hint: "Outline of headings", hintKey: "tocHint", icon: <ListTree className="h-4 w-4" />, keywords: "toc outline contents", group: "basic", run: (c) => c.setTableOfContents().run() },
  {
    label: "LaTeX document",
    hint: "Typeset a document with XeTeX on this computer",
    icon: <FileText className="h-4 w-4" />,
    keywords: "tex latex document xelatex tikz pgfplots 论文 文档 排版 本地编译 数学",
    group: "advanced",
    action: () => window.dispatchEvent(new CustomEvent(EQUATION_EVENT, {
      detail: { kind: "block", selectAll:true, latex: [
        "\\documentclass[12pt]{article}", "\\usepackage{amsmath,amssymb}",
        "\\begin{document}", "\\[", "  \\int_0^\\pi \\sin x\\,dx = 2", "\\]", "\\end{document}",
      ].join("\n") },
    })),
  },
  { label: "Inline equation", hint: "Add math in the middle of a sentence", icon: <Radical />, keywords: "inline math formula latex", group: "advanced", action: () => window.dispatchEvent(new CustomEvent(EQUATION_EVENT, { detail: { kind: "inline" } })) },
  ...BLOCK_COLOR_CATALOGUE.flatMap(({ label, hue, tint }): SlashItem[] => [
    {
      label, group: "colors", keywords: "color text",
      hint: hue ? "Apply color to this block" : "Reset text color",
      icon: <Type style={{ color: hue ? "var(--tag-" + hue + "-fg)" : undefined }} />,
      run: c => { if(c.command(colorTextBlock(hue)).run())rememberPaint("text",hue); },
    },
    {
      label: label + " background", group: "colors", keywords: "color block bg background",
      hint: hue ? "Change this block’s background" : "Reset block background",
      icon: <span className="grid size-5 place-items-center rounded-sm border border-border" style={{ background: tint }}>A</span>,
      run: (c) => c.command(({ tr, state }) => {
        const { $from } = tr.selection;
        for (let depth = $from.depth; depth > 0; depth--) {
          const node = $from.node(depth);
          if (!("blockColor" in node.attrs)) continue;
          tr.setNodeMarkup($from.before(depth), state.schema.nodes[node.type.name], { ...node.attrs, blockColor: hue });
          rememberPaint("background",hue);
          return true;
        }
        return false;
      }).run(),
    },
  ]),
];

/** Catalogue consumed by `@/lib/slash-commands`; ids reuse the stable English label. */
export const SLASH_COMMANDS: SlashCommand[] = SLASH_ITEMS.map((item) => ({
  id: item.label,
  title: item.label,
  // Preserve complete display names as phrases in addition to individual
  // shortcuts. For example, "toggle list" never matches the id "Toggle".
  keywords: Array.from(new Set([
    ...[item.keywords, SLASH_ALIASES[item.label] ?? ""].join(" ").split(/\s+/),
    slashTitles[item.label] ?? "",
    desktopLabel("zh", item.label),
    desktopLabel("zh", slashTitles[item.label] ?? item.label),
  ].filter(Boolean))),
  group: item.group,
}));

/* ---------------------------------------------------------------------------
   Pure model: grouping + fuzzy highlight
   ------------------------------------------------------------------------- */

/** One row fed to the surface: a sticky section heading, or an item by id. */
export type SlashRow =
  | { kind: "header"; group: SlashGroupId }
  | { kind: "item"; id: string; index: number };

/** Minimal shape {@link buildSlashRows} needs: an id and its section. */
export type SlashRowEntry = { id: string; group: string };

const GROUP_ORDER_SET = new Set<string>(SLASH_GROUP_ORDER);

function normalizedQuery(query: string): string {
  return query.trim().replace(/^\//, "");
}

/** The macOS Pinyin IME inserts syllable boundaries (ca'l, shu'qian).
 * Strip them for local matching only, never from the editable document. */
export function previewSlashQuery(prefix: string, marked: string) {
  return prefix + marked.replace(/([a-z])['’](?=[a-z])/gi, "$1");
}

/**
 * Bucket ranked commands into rows.
 *
 * With an empty query and a non-empty `recentIds`, the first
 * {@link SLASH_RECENT_LIMIT} remembered commands (in recency order, still
 * present in `entries`) form a `recent` section, and the remainder fall into
 * their canonical sections — no row is ever duplicated. While searching, the
 * recency section is dropped and only the match sections render.
 *
 * Item order inside a section follows `entries` (the ranker's order), and the
 * flat `index` counts every emitted item so keyboard navigation stays linear.
 */
export function buildSlashRows(
  entries: readonly SlashRowEntry[],
  {
    query = "",
    recentIds = [],
    recentLimit = SLASH_RECENT_LIMIT,
  }: { query?: string; recentIds?: readonly string[]; recentLimit?: number } = {},
): SlashRow[] {
  const rows: SlashRow[] = [];
  const seen = new Set<string>();
  let index = 0;
  const pushItem = (id: string) => {
    rows.push({ kind: "item", id, index });
    index += 1;
  };

  const searching = normalizedQuery(query).length > 0;
  // A sorted search is one flat list. Re-bucketing would move keyword
  // matches above exact matches from a different section.
  if (searching) {
    if (entries.length) rows.push({ kind: "header", group: slashMode(normalizedQuery(query)).group ?? "matches" });
    for (const entry of entries) pushItem(entry.id);
    return rows;
  }
  if (recentLimit > 0 && recentIds.length > 0) {
    const pool = new Map(entries.map((entry) => [entry.id, entry]));
    const recent: SlashRowEntry[] = [];
    for (const id of recentIds) {
      const entry = pool.get(id);
      if (entry && !seen.has(id)) {
        recent.push(entry);
        seen.add(id);
      }
      if (recent.length >= recentLimit) break;
    }
    if (recent.length > 0) {
      rows.push({ kind: "header", group: "recent" });
      for (const entry of recent) pushItem(entry.id);
    }
  }

  const buckets = new Map<SlashGroupId, SlashRowEntry[]>();
  for (const entry of entries) {
    if (seen.has(entry.id)) continue;
    const group: SlashGroupId = GROUP_ORDER_SET.has(entry.group)
      ? (entry.group as SlashGroupId)
      : "advanced";
    const bucket = buckets.get(group);
    if (bucket) bucket.push(entry);
    else buckets.set(group, [entry]);
  }

  for (const group of SLASH_GROUP_ORDER) {
    if (group === "recent") continue;
    const bucket = buckets.get(group);
    if (!bucket || bucket.length === 0) continue;
    rows.push({ kind: "header", group });
    for (const entry of bucket) pushItem(entry.id);
  }

  return rows;
}

/** One run of highlighted / plain text within a label. */
export type HighlightSegment = { text: string; match: boolean };

/**
 * Fuzzy highlight: walk the (case-insensitive) query as a subsequence of
 * `text`, flagging every matched character. A query that is not a subsequence
 * leaves the text unhighlighted, so a keyword-only match (which never appears
 * in the title) still renders cleanly.
 */
export function highlightSegments(text: string, query: string): HighlightSegment[] {
  const needle = normalizedQuery(query).toLowerCase();
  if (!text) return [];
  if (!needle) return [{ text, match: false }];

  const lower = text.toLowerCase();
  const flags = new Array<boolean>(text.length).fill(false);
  let cursor = 0;
  for (const char of needle) {
    const at = lower.indexOf(char, cursor);
    if (at === -1) return [{ text, match: false }];
    flags[at] = true;
    cursor = at + 1;
  }

  const segments: HighlightSegment[] = [];
  let start = 0;
  while (start < text.length) {
    const match = flags[start];
    let end = start + 1;
    while (end < text.length && flags[end] === match) end += 1;
    segments.push({ text: text.slice(start, end), match });
    start = end;
  }
  return segments;
}

/** Render a label with its fuzzy matches tinted. */
function HighlightedLabel({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlightSegments(text, query).map((segment, index) =>
        segment.match ? (
          <mark key={index} className="rounded-xs bg-highlight px-0.5 font-semibold text-highlight-fg">
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </>
  );
}

/* ---------------------------------------------------------------------------
   Presentational surface (statically renderable)
   ------------------------------------------------------------------------- */

const inputHints: Record<string,string> = {
  "Heading 1":"#", "Heading 2":"##", "Heading 3":"###", "Heading 4":"####",
  "Bulleted list":"-", "Numbered list":"1.", "To-do list":"[]", Toggle:">",
  Quote:'"', Divider:"---", Code:"```",
  "Toggle heading 1":"# >", "Toggle heading 2":"## >", "Toggle heading 3":"### >",
};

function slashItemTitle(item: SlashMenuItem, locale: string) {
  if (item.itemKey) return item.label;
  if (slashTitles[item.label] && /^(en|zh)/.test(locale)) return desktopLabel(locale, slashTitles[item.label]);
  return item.labelKey ? t(locale, item.labelKey) : desktopLabel(locale, item.label);
}

export type SlashMenuSurfaceProps<T extends SlashMenuItem = SlashMenuItem> = {
  apple?: boolean;
  rows: readonly SlashRow[];
  itemById: ReadonlyMap<string, T>;
  active?: number;
  keyboard?: boolean;
  query?: string;
  locale?: string;
  style?: React.CSSProperties;
  onPick?: (item: T) => void;
  onHover?: (index: number) => void;
  onDismiss?: () => void;
  above?: boolean;
  panelRef?: React.Ref<HTMLDivElement>;
  input?: HTMLElement;
};

/**
 * The menu chrome: sticky section headings, fuzzy-highlighted labels,
 * right-aligned shortcut hints, an active row on `bg-surface-2`, a
 * `scrollbar-thin` list, footer key hints and a real empty state. Pure of the
 * editor, so the node tests render it at 0 and many results.
 */
export function SlashMenuSurface<T extends SlashMenuItem>({
  rows,
  itemById,
  active = 0,
  keyboard = false,
  query = "",
  locale = "en",
  apple = true,
  style,
  onPick,
  onHover,
  onDismiss,
  above = false,
  panelRef,
  input,
}: SlashMenuSurfaceProps<T>) {
  const sections: { group: SlashGroupId; items: { item: T; index: number }[] }[] = [];
  for (const row of rows) {
    if (row.kind === "header") {
      sections.push({ group: row.group, items: [] });
      continue;
    }
    const item = itemById.get(row.id);
    const current = sections[sections.length - 1];
    if (item && current) current.items.push({ item, index: row.index });
  }
  const count = sections.reduce((total, section) => total + section.items.length, 0);
  const windowed = count > COMMAND_WINDOW_THRESHOLD;
  const groups = commandGroups(sections.map(section => section.items.length), SLASH_ROW, SLASH_GROUP);
  const [scrollAnchor, setScrollAnchor] = useState(0);
  const viewport = {
    top: Math.max(0, scrollAnchor - SLASH_BUFFER),
    height: SLASH_MENU_MAX_HEIGHT + 2 * SLASH_BUFFER,
  };
  const description = useId();
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const pointer=useRef<{x:number;y:number}|null>(null);
  const [hover,setHover]=useState<number|null>(null);
  const [tip,setTip]=useState<{button:HTMLButtonElement;index:number;query:string}|null>(null);
  const target=sections.flatMap(section=>section.items).find(entry=>entry.index===active)?.item;
  const listId = description + "-commands";
  const optionId = target ? listId + "-" + active : undefined;
  useCaretListbox(input, listId, optionId);
  const previews=keyboard || hover===active;
  useEffect(()=>{
    const button=activeRef.current;
    if(!button || !previews)return;
    const timer=window.setTimeout(()=>setTip({button,index:active,query}),keyboard?170:315);
    return ()=>window.clearTimeout(timer);
  },[active,previews,keyboard,query]);
  function fadeList(list:HTMLElement) {
    const top=list.scrollTop>3;
    const bottom=list.scrollHeight>list.clientHeight+list.scrollTop+3;
    const edges=top && bottom?"both":top?"top":bottom?"bottom":"none";
    if (edges!==list.dataset.overflows) list.dataset.overflows=edges;
  }

  // Only scroll the command list. scrollIntoView also scrolls nested page
  // containers and can pull the caret out from under the popover.
  useLayoutEffect(() => {
    const row = activeRef.current;
    const list = row?.closest<HTMLElement>('[role="listbox"]');
    if (!row || !list) return;
    if (active === 0) list.scrollTop = 0;
    else if(keyboard) {
      const box = list.getBoundingClientRect();
      const item = row.getBoundingClientRect();
      const margin=Math.min(52,box.height/4);
      if (item.bottom > box.bottom-margin) list.scrollTop += item.bottom-box.bottom+margin;
      else if (item.top < box.top+margin) list.scrollTop -= box.top+margin-item.top;
    }
    // Home/End can land several groups away. The selected option is
    // always mounted, so fill the new viewport before the next paint.
    if (windowed && (active === 0 || keyboard)) {
      const top = list.scrollTop;
      setScrollAnchor(previous => Math.abs(top - previous) > SLASH_BUFFER / 2 ? top : previous);
    }
    fadeList(list);
  }, [active, query, keyboard, count, windowed]);

  return (
    <>
    <div
      data-testid="slash-menu"
      data-navigation={keyboard?"keyboard":"pointer"}
      onPointerLeave={()=>{setHover(null);pointer.current=null;}}
      data-above={above}
      ref={panelRef}
      onMouseDown={(event) => event.preventDefault()}
      role="dialog"
      aria-label={t(locale, "insertBlock")}
      className="slash-palette surface-raised animate-rise fixed flex flex-col overflow-hidden"
      style={{ zIndex: Z.popover, ...style }}
    >
      {count === 0 ? (
        <div role="status" className="sr-only"><EmptyState
          variant="compact"
          title={t(locale, "noResults")}
          description={locale.startsWith("zh") ? "找不到与「" + query + "」匹配的命令" : `No command matches “${query}”`}
        /></div>
      ) : (
        <div
          id={listId}
          role="listbox"
          aria-activedescendant={optionId}
          onScroll={event => {
            const list = event.currentTarget;
            fadeList(list);
            if (!keyboard) setHover(null);
            if (!windowed) return;
            const top = list.scrollTop;
            const delta = Math.abs(top - scrollAnchor);
            if (delta >= SLASH_BUFFER) flushSync(() => setScrollAnchor(top));
            else if (delta > SLASH_BUFFER / 2) setScrollAnchor(top);
          }}
          aria-label={t(locale, "commands")}
          className="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-1"
        >
          {sections.map((section, groupIndex) => (
            <div
              key={section.group}
              role="group"
              aria-label={desktopLabel(locale, SLASH_GROUP_LABELS[section.group])}
            >
              <p
                data-slash-group={section.group}
                style={{ zIndex: Z.sticky }}
                className="px-2 py-1 text-xs font-medium text-muted"
              >
                {desktopLabel(locale, SLASH_GROUP_LABELS[section.group])}
              </p>
              <div style={windowed ? { position: "relative", height: section.items.length * SLASH_ROW } : undefined}>
              {commandRows(groups[groupIndex], viewport, active, windowed, SLASH_ROW).map(position => {
                const { item, index } = section.items[position];
                const isActive = index === active;
                const action = item.shortcut ? shortcutText(item.shortcut, !!apple) : (!item.itemKey ? blockShortcut(item.label, apple) : undefined);
                const hint = !item.itemKey ? inputHints[item.label] : undefined;
                const context = section.group === "matches" || section.group === "suggested";
                const category = !item.itemKey && context && item.group &&
                  ["database","embeds","media","colors"].includes(item.group) ? SLASH_GROUP_LABELS[item.group] : null;
                const title = slashItemTitle(item, locale);
                return (
                  <button
                    key={item.itemKey??item.label}
                    id={listId + "-" + index}
                    type="button"
                    role="option"
                    data-command={item.itemKey ?? item.label}
                    aria-label={title}
                    aria-selected={isActive}
                    aria-setsize={section.items.length}
                    aria-posinset={position + 1}
                    style={windowed ? { position: "absolute", top: position * SLASH_ROW } : undefined}
                    data-active={isActive ? "true" : undefined}
                    ref={isActive ? activeRef : undefined}
                    onMouseDown={(event) => event.preventDefault()}
                    tabIndex={-1}
                    onPointerMove={(event) => {
                      if (event.pointerType !== "mouse") return;
                      if (pointer.current?.x===event.clientX && pointer.current.y===event.clientY)return;
                      pointer.current={x:event.clientX,y:event.clientY};
                      setHover(index);
                      if (!isActive || keyboard)onHover?.(index);
                    }}
                    aria-describedby={description+"-"+index}
                    onClick={() => onPick?.(item)}
                    className={cn(
                      "slash-option focus-ring flex w-full items-center gap-2 rounded-control px-2 text-left text-sm",
                      isActive
                        ? "bg-surface-2 text-fg"
                        : "text-fg hover:bg-surface-2",
                    )}
                  >
                    <span aria-hidden className="slash-option-icon grid size-6 shrink-0 place-items-center text-fg">
                      {item.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">
                        <HighlightedLabel
                          text={title}
                          query={slashMode(query).term}
                        />
                        {category && <span aria-hidden className="slash-category"> · {desktopLabel(locale,category)}</span>}
                        {!item.itemKey && ["Custom view","Custom block","Custom page"].includes(item.label) &&
                          <span aria-hidden className="slash-new slash-beta">Beta</span>}
                        {(item.label === "HTML" || item.label === "Dashboard view" || item.label === "Tabs") && !item.itemKey &&
                          <span aria-hidden className="slash-new">{locale.startsWith("zh") ? "新" : "New"}</span>}
                      </span>
                      <span id={description+"-"+index} className="sr-only">
                        {[item.hintKey ? t(locale, item.hintKey) : desktopLabel(locale, item.hint),action].filter(Boolean).join("  ")}
                      </span>
                    </span>
                    {hint ? (
                      <Kbd size="xs" className="shrink-0">
                        {hint}
                      </Kbd>
                    ) : null}
                  </button>
                );
              })}
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="slash-footer">
        <button type="button" className="focus-ring" tabIndex={-1} onClick={onDismiss}>
          <span>{desktopLabel(locale,"Close menu")}</span><kbd>esc</kbd>
        </button>
      </div>
      <div className="slash-keyboard sr-only">
        {/* Mac WebKit may expose only headings of a grouped listbox in
            its accessibility tree while focus stays on the editable text. */}
        {apple && input && target && (keyboard || hover === null) && (
          <span role="status" aria-live="polite" aria-atomic="true">
            {slashItemTitle(target, locale)} · {active + 1} / {count}
          </span>
        )}
        <span className="flex items-center gap-1">
          <Kbd size="xs">↑</Kbd>
          <Kbd size="xs">↓</Kbd>
          <span>{desktopLabel(locale, SLASH_FOOTER_HINTS.navigate)}</span>
        </span>
        <span className="flex items-center gap-1">
          <Kbd size="xs">↵</Kbd>
          <span>{desktopLabel(locale, SLASH_FOOTER_HINTS.select)}</span>
        </span>
        <span className="flex items-center gap-1">
          <Kbd size="xs">esc</Kbd>
          <span>{desktopLabel(locale, SLASH_FOOTER_HINTS.dismiss)}</span>
        </span>
      </div>
    </div>
    {target && previews && tip?.index===active && tip.query===query &&
      <SlashPreview anchor={tip.button} label={target.label} locale={locale}
        hint={target.hintKey?t(locale,target.hintKey):desktopLabel(locale,target.hint)}/>}
    </>
  );
}

/* ---------------------------------------------------------------------------
   Editor adapter
   ------------------------------------------------------------------------- */

type SlashRange = { from: number; to: number; query: string; fromButton: boolean };

function commandRange(editor: Editor, buttonAt: number | null, composingSlash?: number): SlashRange | null {
  const { $from, empty, from } = editor.state.selection;
  if (!empty || !editor.isEditable || !$from.parent.isTextblock ||
    $from.parent.type.spec.code || editor.isActive("code") || editor.isActive("link")) return null;
  const start = Math.max(0, $from.parentOffset - 67);
  const before = $from.parent.textBetween(start, $from.parentOffset, "\n",
    (leaf) => leaf.type.name === "hardBreak" ? "\n" : "\ufffc");
  const match = slashTrigger(before, composingSlash === undefined ? undefined : composingSlash - (from - before.length));
  if (match) return { from: from - match.length, to: from, query: match.query, fromButton: false };
  if (buttonAt !== null && buttonAt === $from.start() && before.length <= 64 &&
    !/[/／\n\uFFFC]/.test(before)) {
    return { from: buttonAt, to: from, query: before, fromButton: true };
  }
  return null;
}

function skillTarget(editor:Editor,range:SlashRange|null){
  if(!range||range.fromButton||editor.isDestroyed)return;
  const {$from,from}=editor.state.selection;
  if(from!==range.to||range.from<$from.start())return;
  const segment=(from:number,to:number)=>$from.parent.textBetween(from,to,"\n",node=>node.type.name==="hardBreak"?"\n":"\uFFFC");
  const line=slashSkillLine(segment(0,range.from-$from.start()),segment($from.parentOffset,$from.parent.content.size));
  if(!line)return;
  return {from:line.from+$from.start(),to:line.to+$from.start(),cut:line.cut};
}

const RECENT_KEY = "latent:recent-block-commands";
function readRecent(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    if (Array.isArray(value)) return value.filter((id) => typeof id === "string").slice(0, 6);
  } catch { /* Recent commands are optional. */ }
  return [];
}

export function matchingCommands(query: string, recentIds: string[]) {
  const {group,term}=slashMode(normalizedQuery(query).toLowerCase());
  const pool=filterCommands(SLASH_COMMANDS).filter(item=>group==="turn" ? convertibleLabels.has(item.id)
    : group==="colors" ? item.group==="colors" : true);
  if(group&&!term)return pool;
  if(!group && term==="ai")return rankCommands(pool.filter(item=>item.group==="ai"),term,{recentIds})
    .sort((a,b)=>Number(b.id==="Ask AI")-Number(a.id==="Ask AI"));
  const ranked = rankCommands(pool, term, { recentIds:group?[]:recentIds });
  // Short commands are prefixes or aliases. In particular /ai should not
  // match "trail" or every "Mermaid" diagram, even after a recent insert.
  const words = /^[a-z0-9]{1,2}$/.test(term)
    ? ranked.filter(command => [command.title, ...command.keywords].some(
      text => text.toLowerCase().split(/[^a-z0-9]+/).some(word => word.startsWith(term)),
    ))
    : ranked;
  const commands = words.length ? words : ranked;
  if (!group && ["date","日期","remind","reminder","提醒"].includes(term)) return pool.filter(item=>item.id==="Date");
  if (!group && ["equation","公式"].includes(term)) return ["Equation","Inline equation"].flatMap(id=>pool.filter(item=>item.id===id));
  if (!group && ["custom","自定义"].includes(term)) {
    return ["Custom view","Custom page","Custom block"].flatMap(id=>pool.filter(item=>item.id===id));
  }
  // Keep the common short forms stable even after a calendar or outline was
  // recently used. A longer name such as /calendar or /tabs still wins.
  const first = !group && (
    term === "c" ? ["Callout","Code","Dashboard view","Custom view","Calendar view","Linked database"] :
    term === "cal" ? ["Callout","Calendar view","Calendar"] :
    term === "tab" ? ["Table","Table view","Tabs","Table of contents"] : null
  );
  if (first) {
    return [...first.flatMap(id => pool.filter(item => item.id === id)),
      ...commands.filter(item => !first.includes(item.id))];
  }
  // Match short aliases to one unambiguous action before fuzzy word matches.
  const preferred: Record<string, string> = {
    "custom block":"Custom block","custom page":"Custom page", "自定义页面":"Custom page", "自定义区块":"Custom block",
    "bar":"Vertical bar chart", "vertical":"Vertical bar chart","horizontal":"Horizontal bar chart", "donut":"Donut chart",
    "line":"Line chart","number chart":"Number chart", "feed":"Feed view",
    tabs: "Tabs", 标签页:"Tabs", 选项卡:"Tabs",
    bullet: "Bulleted list", num: "Numbered list", div: "Divider", reminder: "Date", book: "Bookmark",
    bread: "Breadcrumb", pdf:"PDF preview", toc:"Table of contents", toggle:"Toggle", template:"Template button",
    h1:"Heading 1",h2:"Heading 2",h3:"Heading 3",h4:"Heading 4","####":"Heading 4", th1:"Toggle heading 1",th2:"Toggle heading 2",th3:"Toggle heading 3",
    "#": "Heading 1", "##": "Heading 2", "###": "Heading 3", plain: "Text",
    x: "X post", xpost: "X post", twitter: "X post", tweet: "X post", 推文: "X post", 推特: "X post",
    emoji: "Emoji", latex: "Equation", tex: "LaTeX document", xelatex: "LaTeX document", mention: "Link to page",
    moveto: "Move to", move: "Move to", "移动到": "Move to",
    duplicate: "Duplicate", delete: "Delete", "复制": "Duplicate", "表情": "Emoji",
    ai: "Ask AI", ask: "Ask AI", db: "Database", page: "Page", file: "File",
    link: "Link to page", date: "Date", todo: "To-do list", task: "To-do list",
    table: "Table", list: "Bulleted list", math: "Equation", code: "Code",
    "表格": "Table", "引用": "Quote", "日期": "Date", "页面": "Page",
    "数据库": "Database", "公式": "Equation", "图片": "Image",
    dashboard:"Dashboard view", "仪表盘":"Dashboard view", custom:"Custom view", "自定义":"Custom view",
    map: "Map view", "地图": "Map view", "地图视图": "Map view",
    calendar: "Calendar view", "日历": "Calendar view", board: "Board view",
    gallery: "Gallery view", form: "Form view", timeline: "Timeline view", chart: "Chart view",
  };
  const column = /^([2-5])\s*(?:col(?:umns?)?|列|栏)$/.exec(term);
  const named = pool.find(command=>slashTitles[command.id]?.toLowerCase()===term);
  const target = column ? "Columns · " + column[1] : preferred[term] ?? named?.id ?? (/[\u3400-\u9fff]/.test(term)
    ? commands.find(command => desktopLabel("zh", command.title).toLowerCase() === term)?.id
    : undefined);
  // The database view follows the simple table ahead of the outline.
  if (target==="Table" && commands.some(item=>item.id==="Table view")) {
    const view=commands.findIndex(item=>item.id==="Table view");
    commands.unshift(...commands.splice(view,1));
  }
  const exact = target && pool.find(item=>item.id===target);
  return exact ? [exact,...commands.filter(item=>item.id!==exact.id)] : commands;
}

export function SlashMenu({
  editor,pageId,
  workspaceId,
  onPickFile,
  onCreate,
  onWrite,
  canTransfer = true,
  template = false,
  locale = "en",
}: {
  editor: Editor;
  pageId?:string;
  workspaceId: string;
  onPickFile: (kind: AttachmentKind) => void;
  onCreate: (type: "PAGE" | "DATABASE", layout?: ViewTypeName, convertLine?:boolean, customPage?:boolean) => void;
  onWrite: () => void;
  canTransfer?: boolean;
  template?: boolean;
  locale?: string;
}) {
  const apple = useIsMac();
  const floatingHost = useFloatingHost();
  const [importAt,setImportAt]=useState<number|null>(null);
  const [range, setRange] = useState<SlashRange | null>(null);
  const [active, setActive] = useState(0);
  const [keyboard,setKeyboard]=useState(false);
  const rangeRef = useRef<SlashRange | null>(null);
  const composingSlash = useRef<number | undefined>(undefined);
  const [preview, setPreview] = useState<string | null>(null);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const query = preview ?? range?.query ?? "";

  const skillMenu=useEditorSkills(editor,locale);
  const hasContent=!!skillTarget(editor,range);
  const visible = !!range;
  const {itemById,rows}=useMemo(()=>{
    if(!visible)return {itemById:new Map<string,SlashItem>(),rows:[] as SlashRow[]};
    const map=new Map(SLASH_ITEMS.filter(item=>(canTransfer||item.edit!=="transfer") &&
      !(template && (item.create || item.writing || item.importChat || item.label==="X post" || item.label==="AI Meeting Notes")))
      .map(item=>[item.label,item]));
    const needle=query.trim().toLowerCase();
    const allSkills=/^(?:skills?|技能)$/i.test(needle);
    const byName=!template&&hasContent&&!slashMode(needle).group?skillMenu.commands.filter(item=>allSkills||!needle||
      (item.label+" "+item.aliases+" skills 技能").toLowerCase().includes(needle)):[];
    const entries=byName.map(skill=>{
      const id="skill:"+skill.id;
      map.set(id,{itemKey:id,label:skill.label,skill,hint:skill.hint,icon:<skill.icon/>,group:"skills",keywords:skill.aliases});
      return id;
    });
    const rowsForMenu = matchingCommands(query,recentIds).filter(entry=>map.has(entry.id));
    let rows=needle ? buildSlashRows(rowsForMenu,{query,recentIds}) : desktopSlashRows(rowsForMenu,recentIds);
    if(entries.length){
      const skillRows:SlashRow[]=[{kind:"header",group:"skills"},...entries.map(id=>({kind:"item" as const,id,index:0}))];
      if(allSkills)rows=skillRows;
      else if(needle){
        const priority=byName.some(s=>s.label.toLowerCase().startsWith(needle));
        rows=priority?[...skillRows,...rows]:[...rows,...skillRows];
      }else{
        const at=rows.findIndex(row=>row.kind==="header"&&row.group==="colors");
        rows.splice(at<0?rows.length:at,0,...skillRows);
      }
    }
    let index=0;
    for(const row of rows)if(row.kind==="item")row.index=index++;
    return {itemById:map,rows};
  },[visible,query,recentIds,template,canTransfer,hasContent,skillMenu.commands]);
  const items = useMemo(
    () => rows.flatMap((row) => {
      const item = row.kind === "item" && itemById.get(row.id);
      return item ? [item] : [];
    }), [rows, itemById],
  );

  const close = useCallback(() => {
    rangeRef.current = null;
    composingSlash.current = undefined;
    setPreview(null);
    setRange(null);
  }, []);
  const dismiss = useCallback(() => {
    const current = rangeRef.current;
    if (current && !current.fromButton && !editor.isDestroyed && !editor.view.composing)
      dismissTrigger(editor.view, current.from);
    close();
  }, [editor, close]);

  useEffect(() => {
    setRecentIds(readRecent());
    const dom = editor.view.dom;
    let composing = false;
    let frame = 0;
    const update = (fromButton = false) => {
      if (editor.isDestroyed || composing || editor.view.composing) return;
      setPreview(null);
      if (!fromButton && !editor.isFocused && !rangeRef.current?.fromButton) return;
      const previous = rangeRef.current;
      const start = fromButton ? editor.state.selection.from
        : previous?.fromButton ? previous.from : null;
      const current = commandRange(editor, start, composingSlash.current);
      if (!current || (!fromButton && triggerDismissed(editor.state, current.from))) return close();
      if (current.from !== composingSlash.current || current.to - current.from === current.query.length + 1) {
        composingSlash.current = undefined;
      }
      if (previous?.query !== current.query || previous.from !== current.from) {setActive(0);setKeyboard(false);}
      rangeRef.current = current;
      setRange(current);
    };
    const handleUpdate = (event?: { transaction: Transaction }) =>
      event && isHistoryTransaction(event.transaction) ? close() : update();
    const handleSelection = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (transaction.docChanged) return;
      const current = rangeRef.current;
      if (!current || composing || editor.view.composing) return;
      // Selection-only changes can dismiss a menu, never reopen one that
      // was dismissed with Escape.
      if (!editor.state.selection.empty || editor.state.selection.from !== current.to) close();
    };
    const blur = ({ event }: { event: FocusEvent }) => {
      if (event.relatedTarget) close();
    };
    const show = () => update(true);
    const startComposition = () => {
      composing = true;
      if (!rangeRef.current) return;
      if (!rangeRef.current.fromButton && !rangeRef.current.query) composingSlash.current = rangeRef.current.from;
      setActive(0);
      setKeyboard(false);
      setPreview(rangeRef.current.query);
    };
    const previewComposition = (event: CompositionEvent) => {
      const current = rangeRef.current;
      if (composing && current) setPreview(previewSlashQuery(current.query, event.data ?? ""));
    };
    const endComposition = () => {
      composing = false;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => handleUpdate());
    };
    editor.on("update", handleUpdate);
    editor.on("selectionUpdate", handleSelection);
    editor.on("blur", blur);
    dom.addEventListener(OPEN_BLOCK_PICKER, show);
    dom.addEventListener("compositionstart", startComposition);
    dom.addEventListener("compositionupdate", previewComposition);
    dom.addEventListener("compositionend", endComposition);
    // This chunk may finish loading just after the user types a slash.
    if (editor.isFocused) update();
    return () => {
      cancelAnimationFrame(frame);
      editor.off("update", handleUpdate);
      editor.off("selectionUpdate", handleSelection);
      editor.off("blur", blur);
      dom.removeEventListener(OPEN_BLOCK_PICKER, show);
      dom.removeEventListener("compositionstart", startComposition);
      dom.removeEventListener("compositionupdate", previewComposition);
      dom.removeEventListener("compositionend", endComposition);
    };
  }, [editor, close]);

  const { panel, placement } = useCaretMenu(editor, range, close, SLASH_MENU_WIDTH, SLASH_MENU_MAX_HEIGHT, true);

  const applySuggestion = useCallback((item: SlashItem) => {
    const current = rangeRef.current;
    if (!current || editor.isDestroyed || editor.view.composing || preview !== null) return;
    const live = commandRange(editor, current.fromButton ? current.from : null, composingSlash.current);
    if (!live || live.from !== current.from || live.to !== current.to || live.query !== current.query) return close();
    close();
    if(item.skill){
      const line=skillTarget(editor,live);
      if(!line)return;
      const cleanup=consumeSlash(editor.state, live.from-line.cut,live.to);
      if(!cleanup)return;
      editor.view.dispatch(cleanup);
      skillMenu.apply(item.skill,{from:line.from,to:line.to});
      return;
    }
    const turning = slashMode(live.query).group === "turn";
    const { $from } = editor.state.selection;
    const format = turning || item.group === "colors" || convertibleLabels.has(item.label);
    const separator = format && live.from > $from.start() + 1 && live.to === $from.end()
      && editor.state.doc.textBetween(live.from - 1, live.from) === " ";
    const cleanup=consumeSlash(editor.state, live.from - Number(separator),live.to);
    if(!cleanup)return;
    editor.view.dispatch(cleanup);
    const digit = digitForBlock(item.label);
    const chain = editor.chain().focus();
    if (digit < 0 && convertibleLabels.has(item.label)) chain.command(prepareTransform);
    if (digit >= 0 && digit <= 8) applyBlockType(editor,digit,undefined,undefined,digit===8?recentCodeLanguage():undefined);
    else if (turning && item.label === "Callout") chain.wrapIn("callout", {emoji:"💡"}).run();
    else if (item.run) item.run(chain);
    else {
      chain.run();
      if(item.importChat){
        const { $from }=editor.state.selection;
        setImportAt($from.depth<1?0:$from.depth===1&&$from.parent.type.name==="paragraph"&&!$from.parent.content.size?$from.before(1):$from.after(1));
      }else if (item.file) onPickFile(item.file);
      else if (item.create) onCreate(item.create, item.layout, turning && item.create==="PAGE",item.customPage);
      else if (item.writing) onWrite();
      else if (item.edit === "transfer") requestMove(editor);
      else if (item.edit) applyBlockAction(editor.view, item.edit);
      else item.action?.(locale);
    }
    // Destructive commands must not become the default on a bare slash.
    if (item.edit === "delete" || item.edit === "transfer") return;
    const next = [item.label, ...recentIds.filter((id) => id !== item.label)].slice(0, 6);
    setRecentIds(next);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* optional */ }
  }, [editor, close, recentIds, onPickFile, onCreate, onWrite, locale,skillMenu,preview]);

  useLayoutEffect(() => {
    if (!range || !placement || preview !== null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || editor.isDestroyed || editor.view.composing ||
        event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey ||
        !(event.target instanceof Node) || !editor.view.dom.contains(event.target)) return;
      const index = nextSlashItem(event.key, active, items.length);
      const select = event.key === "Enter" || event.key === "Tab";
      if (index === null && event.key !== "Escape" && !(select && items[active])) return;
      event.preventDefault();
      event.stopPropagation();
      if (index !== null) {setKeyboard(true);setActive(index);}
      else if (select) applySuggestion(items[active]);
      else dismiss();
    };
    // Handle the innermost editor popup before a surrounding Radix dialog
    // sees Escape in its document-capture listener.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [range, placement, items, active, applySuggestion, editor, dismiss, preview]);

  if(importAt!==null)return <ChatImportDialog workspaceId={workspaceId} locale={locale} pageId={pageId} at={importAt} close={()=>setImportAt(null)}/>;
  if (!range || !placement) return null;
  return createPortal(
    <>
    {placement.input && !range.fromButton && preview === null && <span className="slash-typing" aria-hidden
      style={{ ...placement.input,zIndex:Z.sticky-1 }}>
      {!query && !placement.hideHint && (locale.startsWith("zh")?"输入以搜索":"Type to search")}
    </span>}
    <SlashMenuSurface
      apple={apple}
      input={preview === null && !editor.isDestroyed ? editor.view.dom : undefined}
      panelRef={panel}
      rows={rows}
      itemById={itemById}
      active={active}
      query={query}
      locale={locale}
      above={placement.above}
      style={placement.style}
      keyboard={keyboard}
      onHover={index=>{setKeyboard(false);setActive(index);}}
      onDismiss={dismiss}
      onPick={applySuggestion}
    />
    </>,
    floatingHost ?? document.body,
  );
}
