"use client";

import { allDiscussions, type DiscussionFilter } from "@/lib/discussion-filter";
import { useCommentNotifications } from "./display";
import {
  Bell,
  BellOff,
  Check,
  Ellipsis,
  ListFilter,
  MessageSquarePlus,
  Search,
} from "lucide-react";
import { AgentAvatar } from "../agent-avatar";
import { useAgentIdentity } from "../agent-profile-context";
import { Avatar } from "../ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { desktopLabel } from "@/lib/desktop-locale";
import type { CommentNode } from "../comment-panel";
import { CommentExcerpt } from "./comment-text";
import { useDiscussion } from "./client";
import { latest } from "./thread";

function PageNotifications() {
  const { pageId, locale, zh } = useDiscussion();
  const [value, select] = useCommentNotifications(pageId);
  const title = zh ? "页面通知设置" : "Page notification settings";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" title={title} aria-label={title} className="shell-icon focus-ring disc-bell">
          {value === "none" ? <BellOff /> : <Bell />}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="disc-notification-menu" align="end" sideOffset={2}>
        <DropdownMenuLabel>{title}</DropdownMenuLabel>
        {(["all", "mentions", "none"] as const).map(level => (
          <DropdownMenuItem key={level} onSelect={() => select(level)}
            role="menuitemradio" aria-checked={value === level}>
            {desktopLabel(locale, level === "all" ? "All comments" :
              level === "mentions" ? "Replies and @mentions" : "Off")}
            {value === level && <Check className="ms-auto" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Filter({
  value,
  onChange,
}: {
  value: DiscussionFilter;
  onChange: (next: DiscussionFilter) => void;
}) {
  const { zh, viewer } = useDiscussion();
  const { profile } = useAgentIdentity();
  const label = zh ? "筛选讨论" : "Filter discussions";
  const modified = (Object.keys(value) as (keyof DiscussionFilter)[]).some(key => value[key] !== allDiscussions[key]);
  function row(key: keyof DiscussionFilter | "open", text: string) {
    const open = value.read === value.unread ? value.read : "indeterminate";
    return (
      <DropdownMenuCheckboxItem
        checked={key === "open" ? open : value[key]} data-kind={key}
        onSelect={event => event.preventDefault()}
        onCheckedChange={checked => onChange(key === "open" ?
          { ...value, read: checked, unread: checked } : { ...value, [key]: checked })}
      >
        {key === "mine" && <Avatar user={viewer} size={20} alt="" />}
        {key === "agent" && <AgentAvatar compact accessory={profile.accessory} />}
        <span className="truncate">{text}</span>
        {key === "mine" && <span className="text-muted">{zh ? "（你）" : "(You)"}</span>}
      </DropdownMenuCheckboxItem>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button" aria-label={label} title={label}
          className="shell-icon focus-ring disc-filter"
          data-filtered={modified || undefined}
        >
          <ListFilter />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="disc-filter-menu" align="end" sideOffset={2}>
        <DropdownMenuLabel>{zh ? "类型" : "Type"}</DropdownMenuLabel>
        {row("comments", zh ? "评论" : "Comments")}
        {row("suggestions", zh ? "建议修改" : "Suggestions")}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{zh ? "状态" : "Status"}</DropdownMenuLabel>
        {row("open", zh ? "未解决" : "Open")}
        {row("unread", zh ? "未读" : "Unread")}
        {row("read", zh ? "已读" : "Read")}
        {row("resolved", zh ? "已解决" : "Resolved")}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{zh ? "参与者" : "Person"}</DropdownMenuLabel>
        {row("mine", viewer.name)}
        {row("agent", profile.name)}
        {modified && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={event => { event.preventDefault(); onChange(allDiscussions); }}>
              {zh ? "重置筛选" : "Reset filters"}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function RecentDiscussions({
  comments,
  openPane,
}: {
  comments: CommentNode[];
  openPane: (id?: string) => void;
}) {
  const { locale, zh, unread } = useDiscussion();
  const { profile } = useAgentIdentity();
  const rows = comments
    .filter((item) => !item.resolved)
    .sort((a, b) => latest(b).localeCompare(latest(a)))
    .slice(0, 5);
  return (
    <>
      <header>
        <h2>{desktopLabel(locale, "Discussions")}</h2>
        <PageNotifications />
      </header>
      <div className="disc-recent-list scrollbar-thin">
        {!rows.length && (
          <p>{zh ? "没有符合条件的讨论" : "No matching discussions"}</p>
        )}
        {rows.map((thread) => {
          const item = thread.replies.at(-1) ?? thread;
          const answer = item.agent?.kind === "reply";
          const name = answer ? item.agent?.name : item.author.name;
          return (
            <button
              key={thread.id}
              type="button"
              className="disc-recent-item focus-ring"
              onClick={() => openPane(thread.id)}
            >
              {answer ? (
                <AgentAvatar compact accessory={profile.accessory} />
              ) : (
                <Avatar user={item.author} size={24} alt="" />
              )}
              <strong>{name}</strong>
              <span dir="auto">
                {item.body ? <CommentExcerpt body={item.body} target={item.agent?.name} /> :
                  [item.reactions?.map(row => row.emoji).join(" "), thread.quote].filter(Boolean).join(" ")}
              </span>
              {(unread.has(thread.id) ||
                thread.replies.some((child) => unread.has(child.id))) && (
                <i
                  className="disc-unread"
                  aria-label={zh ? "未读" : "Unread"}
                />
              )}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        className="disc-see-all focus-ring"
        onClick={() => openPane()}
      >
        {zh ? "查看全部" : "See all"}
      </button>
    </>
  );
}

export function DiscussionTools({
  search,
  compose,
  ...filter
}: React.ComponentProps<typeof Filter> & {
  search: () => void;
  compose: () => void;
}) {
  const { zh, canComment } = useDiscussion();
  const label = zh ? "更多讨论选项" : "More discussion options";
  return (
    <div className="disc-controls">
      <Filter {...filter} />
      <PageNotifications />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="shell-icon focus-ring disc-other"
            aria-label={label}
            title={label}
          >
            <Ellipsis />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onSelect={() => requestAnimationFrame(search)}>
            <Search />
            {zh ? "搜索讨论" : "Search discussions"}
          </DropdownMenuItem>
          {canComment && (
            <DropdownMenuItem onSelect={() => requestAnimationFrame(compose)}>
              <MessageSquarePlus />
              {zh ? "发起讨论" : "Start a discussion"}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
