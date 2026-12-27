"use client";

import {
  Check,
  ChevronRight,
  SlidersHorizontal,
  Earth,
  FileText,
  Globe,
  Layers,
  Paperclip,
} from "lucide-react";
import { ALL_SOURCES, type AgentSources } from "@/lib/agent-sources";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

export type EditMode = "agent" | "ask" | "suggest";

export function ChatSourcesMenu({
  value,
  onChange,
  locale,
  hasPage,
  hasFiles,
  native,
  mode,
  onMode,
  nested = false,showMode=false,
}: {
  nested?: boolean;showMode?:boolean;
  mode: EditMode;
  onMode: (mode: EditMode) => void;
  value: AgentSources;
  onChange: (next: AgentSources) => void;
  locale: string;
  hasPage: boolean;
  hasFiles: boolean;
  native: boolean;
}) {
  const zh = locale.startsWith("zh");
  const all = value.workspace && value.followPage && (!native || value.files);
  const label = all
    ? zh
      ? value.web === false ? "所有本地来源" : "所有来源"
      : value.web === false ? "All local sources" : "All sources"
    : value.workspace
      ? zh
        ? "工作区"
        : "Workspace"
      : hasPage
        ? zh
          ? "已选来源"
          : "In context"
        : hasFiles
          ? zh
            ? "本地文件"
            : "Files"
          : zh
            ? "仅对话"
            : "Chat only";
  const modes = [
    {
      mode: "agent",
      label: zh ? "智能体" : "Agent",
      description: zh ? "直接更改内容，可撤销" : "Make changes with Undo",
    },
    {
      mode: "suggest",
      label: zh ? "建议修改" : "Suggest edits",
      description: zh
        ? "逐条审阅，采纳后写入正文"
        : "Review proposed text edits first",
    },
    {
      mode: "ask",
      label: zh ? "只读问答" : "Ask",
      description: zh
        ? "仅搜索和回答问题"
        : "Search and answer without editing",
    },
  ] as const;
  const modeLabel = modes.find((m) => m.mode === mode)?.label;
  const title = [zh ? "AI 工作模式" : "AI editing mode", modeLabel, label,
    ...(!all && value.web ? [zh ? "联网搜索" : "Web search"] : [])].join(
    " · ",
  );
  const entries = [
    {
      key: "workspace",
      icon: Earth,
      label: zh ? "搜索工作区" : "Workspace search",
      hint: zh
        ? "搜索所有页面，使用个人指令"
        : "All pages and personal instructions",
    },
    {
      key: "followPage",
      icon: FileText,
      label: zh ? "跟随当前页面" : "Follow current page",
      hint: zh
        ? "自动带入当前页面、数据库视图和选区"
        : "Include the open page, view and selection",
    },
    ...(native
      ? [
          {
            key: "files" as const,
            icon: Paperclip,
            label: zh ? "本地文件" : "Local files",
            hint: zh
              ? "仅限本次添加的附件"
              : "Only files attached to this message",
          },
        ]
      : []),
  ] as const;
  const items = (
    <>
      <DropdownMenuLabel>{zh ? "工作模式" : "Editing mode"}</DropdownMenuLabel>
      {modes.map((item) => (
        <DropdownMenuItem key={item.mode} onSelect={() => onMode(item.mode)}>
          <span className="flex min-w-0 flex-1 flex-col">
            {item.label}
            <small>{item.description}</small>
          </span>
          {mode === item.mode && <Check className="size-4" aria-hidden />}
        </DropdownMenuItem>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuLabel>{zh ? "来源" : "Sources"}</DropdownMenuLabel>
      <DropdownMenuCheckboxItem
        checked={value.web === true}
        onSelect={(e) => e.preventDefault()}
        aria-label={zh ? "联网搜索" : "Web search"}
        onCheckedChange={checked => onChange({ ...value, web: checked === true })}
      >
        <Globe />
        <span className="min-w-0">
          <span className="block">{zh ? "联网搜索" : "Web search"}</span>
          <small>{zh ? "按需向 Bing 或 DuckDuckGo 发送搜索词" : "Send search terms to Bing or DuckDuckGo when needed"}</small>
        </span>
      </DropdownMenuCheckboxItem>
      <DropdownMenuItem onSelect={() => onChange({ ...ALL_SOURCES, web: value.web })}>
        <Layers />
        {zh ? "所有本地来源" : "All local sources"}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      {entries.map(({ key, label, hint, icon: EntryIcon }) => (
        <DropdownMenuCheckboxItem
          key={key}
          checked={value[key]}
          onSelect={(e) => e.preventDefault()}
          aria-label={label}
          onCheckedChange={(checked) =>
            onChange({ ...value, [key]: checked === true })
          }
        >
          <EntryIcon />
          <span className="min-w-0">
            <span className="block">{label}</span>
            <small>{hint}</small>
          </span>
        </DropdownMenuCheckboxItem>
      ))}
      <DropdownMenuSeparator />
      <p>
        {zh
          ? "当前对话与 @ 引用的页面始终可用。选择数据库会包含其记录。"
          : "Chat history and @ pages stay in context. Databases include their records."}
      </p>
    </>
  );

  if (nested) {
    return (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger aria-label={title} className="agent-source-sub">
          <SlidersHorizontal />
          {zh ? "来源与模式" : "Sources and mode"}
          <ChevronRight className="ms-auto" />
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent
          className="agent-source-menu"
          onFocusOutside={(event) => {
            // Leaving the trigger for a left-opening submenu briefly focuses
            // its parent surface. Other rows and actual outside clicks dismiss.
            if (event.target instanceof Element && event.target.matches('.agent-add-menu[role="menu"]'))
              event.preventDefault();
          }}
        >
          {items}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="shell-icon focus-ring agent-sources-trigger"
          aria-label={title}
          title={title}
          data-custom={!all || mode !== "agent" || undefined}
        >
          {!showMode&&<SlidersHorizontal aria-hidden />}
          {showMode?<span>{modeLabel}</span>:mode !== "agent" && (
            <span>
              {mode === "ask" ? (zh ? "只读" : "Ask") : zh ? "建议" : "Suggest"}
            </span>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="top"
        className="agent-source-menu"
      >
        {items}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
