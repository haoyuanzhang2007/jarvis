"use client";

import { shortcutText, useIsMac } from "@/lib/use-is-mac";
import { breadcrumbFromIndex } from "@/lib/breadcrumb";
import { desktopLabel } from "@/lib/desktop-locale";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type ReactNode,
} from "react";
import {
  Plus,
  Check,
  FileText,
  Paperclip,
  Search,
  UserRound,
  Slash,
} from "lucide-react";
import { restoreChatFocus } from "./chat-focus";
import { PageGlyph } from "./page-glyph";
import { Popover, PopoverAnchor, PopoverContent } from "./ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { useRecentVisits, useWorkspacePages } from "./workspace-pages";
import {
  mentionSearchAction,
  type MentionSuggestion,
} from "@/server/actions/mentions";
import { type ChatMention, MAX_CHAT_PAGES } from "@/lib/chat-mentions";
import { rankCandidates, filterCandidates } from "@/lib/mention-candidates";
import { nextSlashItem } from "@/lib/slash-trigger";
import { t } from "@/lib/i18n";

type Option = {
  id: string;
  title: string;
  kind: "page" | "user" | "follow" | "agent";
  icon?:string;
};

/** The add menu opens page search after it releases focus. Typing @ instead
 * anchors the same results to the editor and keeps the caret in the draft. */
export function ChatSourcePicker({
  workspaceId,
  locale,
  followsPage,
  sources,
  textarea,
  mention,
  dismiss,
  choose,
  onAttach,
  onSkills,
  sourceMenu,
  following = true,
  agents,
}: {
  workspaceId: string;
  locale: string;
  followsPage: boolean;
  onAttach?: () => void;
  onSkills: () => void;
  sourceMenu?: ReactNode;
  following?: boolean;
  agents?: readonly Pick<import("@/lib/custom-agent").AgentCard,"id"|"name"|"icon">[];
  sources: string[];
  textarea: RefObject<HTMLTextAreaElement | null>;
  mention: ChatMention | null;
  dismiss: () => void;
  choose: (option: Option) => void;
}) {
  const appleKeys = useIsMac();
  const zh = locale.startsWith("zh");
  const pages = useWorkspacePages();
  const { visits } = useRecentVisits();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [index, setIndex] = useState(0);
  const [members, setMembers] = useState<{
    query: string;
    rows: MentionSuggestion[];
  } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const afterMenu = useRef<(() => void) | null>(null);
  const visible = open || !!mention;
  const query = (mention?.query ?? filter).trim();

  useEffect(() => {
    if (!mention) return;
    let live = true;
    const timer = setTimeout(() => {
      mentionSearchAction(workspaceId, query)
        .then((rows) => {
          if (live)
            setMembers({
              query,
              rows: rows.filter((row) => row.type === "user"),
            });
        })
        .catch(() => {
          if (live) setMembers(null);
        });
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [workspaceId, query, mention]);

  const options = useMemo(() => {
    if (!visible) return [];
    const recent = new Set(visits.map((item) => item.pageId));
    const list = Array.from(pages.values(), (page) => ({
      id: page.id,
      title: page.title || t(locale, "untitled"),
      kind: "page" as const,
      recent: recent.has(page.id),
    }));
    const people = (
      mention && members?.query === query ? members.rows : []
    ).map((user) => ({
      id: user.id,
      title: user.label,
      kind: "user" as const,
    }));
    const matches: Option[] = filterCandidates(
      rankCandidates([...list, ...people], query),
      query,
      { limit: 24 },
    );
    if (mention && agents?.length) {
      const matching=agents.filter(a=>!query || a.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
      matches.unshift(...matching.slice(0,6).map(a=>({
        id:a.id,title:a.name,kind:"agent" as const,icon:a.icon
      })));
    }
    if (!mention && !query)
      matches.unshift({
        id: "",
        kind: "follow",
        title: followsPage
          ? zh
            ? "跟随当前页面"
            : "Follow current page"
          : zh
            ? "工作区"
            : "Workspace",
      });
    return matches;
  }, [
    visible,
    visits,
    agents,
    pages,
    members,
    query,
    mention,
    locale,
    followsPage,
    zh,
  ]);

  const active = Math.min(index, Math.max(0, options.length - 1));
  const close = () => {
    setOpen(false);
    setFilter("");
    setIndex(0);
    dismiss();
  };
  const apply = (item: Option) => {
    refocus.current = true;
    close();
    choose(item);
  };

  useLayoutEffect(() => {
    setIndex(0);
  }, [query]);
  useLayoutEffect(() => {
    const button = selected.current;
    if (!button) return;
    const box = button.parentElement!;
    if (button.offsetTop < box.scrollTop) box.scrollTop = button.offsetTop;
    else if (
      button.offsetTop + button.offsetHeight >
      box.scrollTop + box.clientHeight
    ) {
      box.scrollTop = button.offsetTop + button.offsetHeight - box.clientHeight;
    }
  }, [active, options]);
  useLayoutEffect(() => {
    if (!visible) return;
    const keydown = (event: KeyboardEvent) => {
      if (
        event.isComposing ||
        event.keyCode === 229 ||
        event.defaultPrevented ||
        event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.target !== (mention ? textarea.current : input.current)
      )
        return;
      if (event.key === "Home" || event.key === "End") return;
      const move = nextSlashItem(event.key, active, options.length);
      if (move === null && !["Escape", "Enter", "Tab"].includes(event.key))
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (move !== null) setIndex(move);
      else if (event.key === "Escape") close();
      else if (options[active]) apply(options[active]);
    };
    document.addEventListener("keydown", keydown, true);
    return () => document.removeEventListener("keydown", keydown, true);
  });

  return (
    <Popover
      open={visible}
      onOpenChange={(value) => {
        if (value) setOpen(true);
        else close();
      }}
    >
      <PopoverAnchor virtualRef={mention ? textarea : trigger} />
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button
            ref={trigger}
            type="button"
            className="shell-icon focus-ring agent-add"
            aria-label={zh ? "添加上下文" : "Add page context"}
            title={zh ? "添加页面、技能或文件" : "Add context, skills or files"}
          >
            <Plus />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="top"
          align="start"
          sideOffset={5}
          className="agent-mode-menu agent-add-menu"
          onCloseAutoFocus={(event) => {
            const run = afterMenu.current;
            afterMenu.current = null;
            if (!run) return;
            event.preventDefault();
            run();
          }}
        >
          {onAttach && (
            <DropdownMenuItem onSelect={onAttach}>
              <Paperclip />
              {zh ? "添加照片和文件" : "Add photos & files"}
              <kbd className="ms-auto text-xs text-muted">{shortcutText("⇧⌘O", appleKeys)}</kbd>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={() => {
              afterMenu.current = onSkills;
            }}
          >
            <Slash />
            {zh ? "技能和提示词" : "Skills and prompts"}
            <kbd className="ms-auto text-xs text-muted">/</kbd>
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              afterMenu.current = () => setOpen(true);
            }}
          >
            <FileText />
            {zh ? "引用页面" : "Add a page"}
            <kbd className="ms-auto text-xs text-muted">@</kbd>
          </DropdownMenuItem>
          {sourceMenu}
        </DropdownMenuContent>
      </DropdownMenu>
      <PopoverContent
        aria-label={desktopLabel(locale, "Page context")}
        className="assistant-picker"
        side="top"
        align="start"
        sideOffset={mention ? 12 : 6}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          refocus.current = true;
          if (!mention) input.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (!refocus.current) return;
          refocus.current = false;
          event.preventDefault();
          restoreChatFocus(textarea.current);
        }}
        onInteractOutside={(event) => {
          if (mention && event.target === textarea.current)
            event.preventDefault();
          else refocus.current = false;
        }}
        onEscapeKeyDown={(event) => event.stopPropagation()}
      >
        {!mention && (
          <div className="assistant-picker-query">
            <Search />
            <input
              ref={input}
              aria-label={desktopLabel(locale, "Find page context")}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder={zh ? "搜索页面…" : "Search pages…"}
            />
          </div>
        )}
        <div className="assistant-picker-label">
          {mention
            ? agents?.length ? (zh ? "智能体和页面" : "Agents and pages") : zh
              ? "页面和人员"
              : "Pages and people"
            : zh
              ? "添加上下文"
              : "Add context"}
          <span>
            {sources.length} / {MAX_CHAT_PAGES}
          </span>
        </div>
        <div
          role="listbox"
          aria-label={desktopLabel(locale, "Page context")}
          aria-multiselectable
          className="scrollbar-thin"
        >
          {options.map((item, i) => {
            const page = item.kind==="page" ? pages.get(item.id) : undefined;
            const path = item.kind==="agent" ? (zh?"新对话":"New chat") : page?.parentId
              ? breadcrumbFromIndex(pages, page.parentId)
                  .slice(-3)
                  .map((item) => item.label)
                  .join(" / ")
              : "";
            const checked =
              item.kind === "follow"
                ? following && !sources.length
                : sources.includes(item.id);
            return (
              <button
                key={item.kind + item.id}
                type="button"
                role="option"
                tabIndex={-1}
                className="mention-option"
                ref={active === i ? selected : undefined}
                data-active={active === i || undefined}
                aria-selected={checked}
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => setIndex(i)}
                onClick={() => apply(item)}
              >
                {item.kind === "agent" ? <span aria-hidden>{item.icon}</span> : item.kind === "user" ? (
                  <UserRound />
                ) : item.kind === "follow" ? (
                  <FileText />
                ) : (
                  <PageGlyph icon={page?.icon} type={page?.type} />
                )}
                <span
                  className="min-w-0 flex-1 truncate"
                  title={path || item.title}
                >
                  {item.title}
                </span>
                {path && (
                  <small
                    className="max-w-[40%] truncate text-xs text-muted"
                    title={path}
                  >
                    {path}
                  </small>
                )}
                {checked && <Check />}
              </button>
            );
          })}
          {!options.length && (
            <p className="mention-empty">{t(locale, "noResults")}</p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
