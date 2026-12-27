"use client";

import { NEWLINE_KEY, sendsMessage, useDevicePreference } from "@/components/device-preferences";

import {
  Fragment,
  useMemo,
  useEffect,
  useLayoutEffect,
  useState,
  useRef,
  useId,
  useContext,
} from "react";
import { ArrowUp, AtSign, Check, Clock3, Loader2, Smile, X, Zap } from "lucide-react";
import { toast } from "sonner";
import type { CommentRequest } from "@/lib/editor-events";
import { ASSISTANT_HANDLE } from "@/lib/project-info";
import { commentRange } from "./comment-range";
import {
  agentMention,customAgentMention,
  agentPrompt,
  skillMention,
  lastParticipant,
} from "@/lib/discussion-agent";
import { breadcrumbFromIndex } from "@/lib/breadcrumb";
import { chatMentionAt, type ChatMention } from "@/lib/chat-mentions";
import {
  displayComment,
  editCommentDraft,
  replaceInComment,
} from "@/lib/comment-draft";
import { commentDates } from "@/lib/comment-date";
import { commentMentionToken } from "@/lib/comment-body";
import { safeAction } from "@/lib/actions-client";
import { flushLivePages } from "@/lib/live-pages";
import { addCommentAction, editCommentAction } from "@/server/actions/comments";
import {
  commentMentionSearchAction,
  type CommentMentionSuggestion,
} from "@/server/actions/mentions";
import type { CommentNode } from "../comment-panel";
import { Avatar } from "../ui/avatar";
import { Popover, PopoverAnchor, PopoverContent } from "../ui/popover";
import { EmojiPicker } from "../ui/emoji-picker";
import { AttachmentPicker, CommentAttachments } from "./attachments";
import { useCommentDraft } from "./use-comment-draft";
import { PageGlyph } from "../page-glyph";
import { DiscussionAgentAvatar } from "../custom-agents-context";
import { AgentAvatar } from "../agent-avatar";
import {useCustomAgents} from "../custom-agents-context";
import { useAgentIdentity } from "../agent-profile-context";
import { useSkills } from "../skill-context";
import { AgentAvailable } from "../agent-available";
import { useWorkspacePages } from "../workspace-pages";
import {
  type Entry,
  useDiscussion,
  startTurn,
  notifyDiscussion,
} from "./client";

type Option = {
  id: string;
  label: string;
  hint?: string;
  token: string;
  icon?: string | null;
  category: "date" | "agent" | "skill" | "page" | "project" | "milestone";
};
// A local draft belongs to one composer and one set of anchors.
// It is never treated as a submitted request when the panel opens.
function draftId(
  user: string,
  page: string,
  thread?: string,
  edit?: string,
  anchor?: CommentRequest,
) {
  return [
    user,
    page,
    edit ?? thread ?? "new",
    anchor?.agentToken,
    anchor?.agentMentionKey,
    anchor?.propertyId,
    anchor?.blockId,
    anchor?.from,
    anchor?.to,
    anchor?.spans?.at(-1)?.blockId,
    anchor?.spans?.at(-1)?.to,
  ].join("/");
}
function useOptions(range: ChatMention | null, canAsk: boolean) {
  const pages = useWorkspacePages();
  const { profile } = useAgentIdentity();
  const { workspaceId, zh, locale } = useDiscussion();
  const { skills } = useSkills();
  const {agents}=useCustomAgents();
  const query = range?.query.toLowerCase().trim();
  const [found, setFound] = useState<{
    query: string;
    items: CommentMentionSuggestion[];
  }>();
  useEffect(() => {
    if (!query) return;
    let active = true;
    const timer = setTimeout(() => {
      void commentMentionSearchAction(workspaceId, query)
        .then((items) => {
          if (active) setFound({ query, items });
        })
        .catch(() => {});
    }, 190);
    return () => {
      clearTimeout(timer);
      active = false;
    };
  }, [workspaceId, query]);
  return useMemo(() => {
    if (query === undefined) return [];
    const matches = (label: string) =>
      !query || label.toLowerCase().includes(query);
    const entries: Option[] = commentDates(query, locale);
    if (canAsk) {
      if (matches(profile.name + " " + ASSISTANT_HANDLE + " AI Codex Agent 智能体 助手")) {
        entries.push({
          id: "primary",
          label: profile.name,
          category: "agent",
          token: ASSISTANT_HANDLE,
          hint: ASSISTANT_HANDLE + (zh ? " · 可读写工作区" : " · Workspace access"),
        });
      }
      for(const agent of agents){
        if(entries.length<8&&matches(agent.name+" "+agent.description)){
          entries.push({id:"agent-"+agent.id,label:agent.name,category:"agent",icon:agent.icon,
            hint:agent.description||(zh?"使用此智能体":"Ask this agent"),
            token:customAgentMention(agent.name,agent.id)});
        }
      }
      for (const item of skills) {
        if (
          item.enabled &&
          matches(item.title + " " + item.description) &&
          entries.length < 7
        )
          entries.push({
            id: "skill-" + item.pageId,
            label: item.title,
            category: "skill",
            hint: zh ? "用此技能处理" : "Use this skill",
            token: skillMention(item.title, item.pageId),
          });
      }
    }
    for (const page of pages.values()) {
      if (entries.length >= 12) break;
      if (!matches(page.title)) continue;
      const label = page.title || (zh ? "无标题" : "Untitled");
      entries.push({
        id: page.id,
        label,
        token: commentMentionToken({ type: "page", id: page.id, label }),
        icon: page.icon,
        hint: page.parentId
          ? breadcrumbFromIndex(pages, page.parentId)
              .slice(-3)
              .map((item) => item.label)
              .join(" / ")
          : undefined,
        category: "page",
      });
    }
    if (found && found.query === query)
      for (const item of found.items) {
        if (
          item.type === "user" ||
          entries.some((entry) => entry.id === item.id)
        )
          continue;
        entries.push({
          id: item.id,
          label: item.label,
          token: commentMentionToken(item),
          icon: item.icon,
          category: item.type,
        });
      }
    return entries;
  }, [profile.name, skills,agents, pages, canAsk, query, zh, locale, found]);
}

export function Composer({
  thread,
  anchor,
  edit,
  onSent,
  dismiss,
  focus = true,
  disabled = false,
  placeholder,
}: {
  placeholder?: string;
  thread?: CommentNode;
  anchor?: CommentRequest;
  edit?: Entry;
  onSent: (id: string, task: boolean) => void;
  dismiss?: () => void;
  focus?: boolean;
  disabled?: boolean;
}) {
  const scope = useDiscussion();
  const { pageId, workspaceId, viewer, zh, locale } = scope;
  const { profile } = useAgentIdentity();
  const available = useContext(AgentAvailable);
  const canAsk = available && !edit;
  const id = draftId(viewer.id, pageId, thread?.id, edit?.id, anchor);
  const { draft, change, attach, remove, body, clear, isCurrent } =
    useCommentDraft(
      id,
      edit?.body ??
        (canAsk && anchor?.agentToken ? anchor.agentToken + " " : ""),
      workspaceId,
      zh,
    );
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const submitting = useRef(false);
  // Restore the caret as soon as React commits the controlled value.
  // A frame callback can move it *after* WebKit accepts the next keystroke.
  const pendingCaret = useRef<number | null>(null);
  useLayoutEffect(() => {
    const field = input.current;
    const pos = pendingCaret.current;
    if (!field || pos === null) return;
    pendingCaret.current = null;
    field.focus({ preventScroll: true });
    field.setSelectionRange(pos, pos);
  }, [draft]);
  const [range, mention] = useState<ChatMention | null>(null);
  const [active, select] = useState(0);
  const options = useOptions(range, canAsk);
  const open = !!range && !!options.length;
  const group = (kind: Option["category"]) =>
    kind === "date" ? (zh ? "日期" : "Date") :
    kind === "agent" || kind === "skill" ? (zh ? "智能体和技能" : "Agents and skills") :
    zh ? "链接到页面" : "Link to page";
  const menu = useId();
  const index = Math.min(active, options.length - 1);
  const { text, note, files, pending } = draft;
  const visible = useMemo(() => displayComment(text), [text]);
  const picked = agentMention(text, profile.name);
  const previous =
    thread && (!files.length || text.trim())
      ? lastParticipant(thread.replies)
      : null;
  const target = canAsk && (picked || previous);
  const ask = !!target && !note;
  const offline = !!picked && !canAsk && !edit;
  const ready =
    !!body.trim() &&
    !pending &&
    (!ask || !!agentPrompt(text, picked)) &&
    !disabled &&
    !busy;
  const targetName = picked
    ? picked.skillPageId||picked.agentId
      ? picked.label
      : profile.name
    : (previous?.name ?? profile.name);
  const label = edit
    ? zh
      ? "编辑评论"
      : "Edit comment"
    : thread
      ? zh
        ? "回复"
        : "Reply"
      : zh
        ? "添加评论"
        : "Add a comment";
  const enterForNewLine = useDevicePreference(NEWLINE_KEY) === "1";
  const sendLabel = edit
    ? zh
      ? "保存"
      : "Save"
    : thread
      ? zh
        ? "发送回复"
        : "Send reply"
      : zh
        ? "发布评论"
        : "Post comment";
  const addFiles = (items: File[]) => {
    if (busy || disabled || submitting.current) return;
    mention(null);
    void attach(items);
    input.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    const field = input.current;
    if (!field) return;
    function resize(area: HTMLTextAreaElement) {
      if (!area.value || !area.clientWidth) {
        area.style.height = "22px";
        return;
      }
      area.style.height = "auto";
      area.style.height = Math.min(176, Math.max(22, area.scrollHeight)) + "px";
    }
    resize(field);
    // The tools share a line with short replies. The same draft reflows
    // when a discussion is docked, opened in a peek, or addressed to AI.
    // The owner can finish measuring a floating panel after the field mounts.
    // Mutating the observed textarea inside delivery makes WebKit skip the
    // enclosing card's notification. Reflow once on the next paint instead.
    let width = field.clientWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (frame || !field.clientWidth || width === field.clientWidth) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!field.clientWidth || width === field.clientWidth) return;
        width = field.clientWidth;
        resize(field);
      });
    });
    observer.observe(field);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [text]);
  useEffect(() => {
    if (focus) input.current?.focus({ preventScroll: true });
  }, [focus]);
  useEffect(() => {
    if (open)
      document
        .getElementById(menu + "-" + index)
        ?.scrollIntoView({ block: "nearest" });
  }, [open, menu, index]);

  function insert(token: string, choice?: Option, begin = false) {
    const field = input.current;
    if (!field) return;
    const start = choice && range ? range.from : field.selectionStart;
    const end = choice && range ? range.to : field.selectionEnd;
    const whitespace =
      begin && start > 0 && !/\s/.test(visible.value[start - 1]) ? " " : "";
    const value = replaceInComment(visible, start, end, whitespace + token);
    if (value.length + body.length - text.length > 4000) {
      toast.error(
        zh
          ? "评论最多 4,000 字。"
          : "Comments can contain up to 4,000 characters.",
      );
      return;
    }
    const pos = start + displayComment(token).value.length + whitespace.length;
    change(
      value,
      choice?.category === "agent" || choice?.category === "skill"
        ? false
        : note,
    );
    select(0);
    mention(begin ? { query: "", from: pos - 1, to: pos } : null);
    pendingCaret.current = pos;
  }
  const choose = (option: Option) => insert(option.token + " ", option);
  const send = async () => {
    if (!ready || submitting.current || !isCurrent()) return;
    submitting.current = true;
    // Move focus before the send button disables. A delayed response must
    // never move it back if the reader has already opened another thread.
    input.current?.focus({ preventScroll: true });
    setBusy(true);
    mention(null);
    try {
      if (edit) {
        const out = await safeAction(
          () => editCommentAction(edit.id, body, !!scope.receive),
          {
            retries: 0,
            locale,
          },
        );
        if (!out.ok) {
          toast.error(out.error);
          return;
        }
        if ("error" in out.value) {
          toast.error(out.value.error);
          return;
        }
        clear();
        if (out.value.snapshot) scope.receive?.(out.value.snapshot);
        onSent(edit.id, false);
      } else {
        if ((ask || anchor?.blockId) && !(await flushLivePages([pageId]))) {
          toast.error(
            zh
              ? "请先保存或恢复草稿。"
              : "Save or recover the pending draft first.",
          );
          return;
        }
        const result = await safeAction(
          () =>
            addCommentAction({
              inlineRefresh: !!scope.receive,
              pageId,
              parentId: thread?.id,
              body,
              askAgent: ask,
              ...(note ? { noteOnly: true } : {}),
              agentMentionKey: ask ? anchor?.agentMentionKey : undefined,
              ...commentRange(anchor),
            }),
          { locale, retries: 0 },
        );
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        const saved = result.value;
        if ("error" in saved) {
          toast.error(saved.error);
          return;
        }
        clear();
        if (saved.snapshot) scope.receive?.(saved.snapshot);
        if (saved.assignment)
          void startTurn(scope, saved.id, saved.assignment, true, thread?.id);
        onSent(saved.id, !!saved.assignment);
      }
      scope.refresh();
      notifyDiscussion(pageId, false);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  return (
    <div
      className="disc-compose"
      data-files={!!(files.length || pending) || undefined}
      data-reply={!!thread}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = busy || disabled ? "none" : "copy";
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        event.stopPropagation();
        addFiles(Array.from(event.dataTransfer.files));
      }}
      data-edit={!!edit}
      data-targeted={!!target || offline || undefined}
    >
      {!edit && <Avatar user={viewer} size={24} alt="" />}
      <div className="disc-field">
        <Popover
          open={open}
          onOpenChange={(value) => {
            if (!value) mention(null);
          }}
        >
          <PopoverAnchor asChild>
            <textarea
              ref={input}
              placeholder={(placeholder ?? label) + "…"}
              aria-label={label}
              rows={1}
              maxLength={Math.max(
                visible.value.length,
                4000 - body.length + visible.value.length,
              )}
              value={visible.value}
              autoComplete="off"
              onPaste={(event) => {
                if (
                  !event.clipboardData.files.length ||
                  event.clipboardData.getData("text/plain")
                )
                  return;
                event.preventDefault();
                event.stopPropagation();
                addFiles(Array.from(event.clipboardData.files));
              }}
              readOnly={busy}
              disabled={disabled}
              dir="auto"
              data-mentions={open || undefined}
              aria-controls={open ? menu : undefined}
              aria-activedescendant={open ? menu + "-" + index : undefined}
              onChange={(event) => {
                const field = event.currentTarget;
                change(
                  editCommentDraft(visible, field.value, field.selectionStart),
                );
                select(0);
                const next = chatMentionAt(
                  field.value,
                  field.selectionStart,
                  field.selectionEnd,
                  range,
                );
                mention(
                  next &&
                    (!next.query.endsWith(" ") ||
                      !agentMention("@" + next.query, profile.name))
                    ? next
                    : null,
                );
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229)
                  return;
                if (
                  open &&
                  ["ArrowUp", "ArrowDown", "Tab", "Enter", "Escape"].includes(
                    event.key,
                  ) &&
                  !event.shiftKey &&
                  !event.metaKey &&
                  !event.ctrlKey
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                  if (event.key === "Escape") mention(null);
                  else if (event.key === "Tab" || event.key === "Enter")
                    choose(options[index]);
                  else
                    select(
                      (index +
                        (event.key === "ArrowDown" ? 1 : -1) +
                        options.length) %
                        options.length,
                    );
                  return;
                }
                const field = event.currentTarget;
                if (
                  !event.altKey &&
                  !event.ctrlKey &&
                  !event.metaKey &&
                  field.selectionStart === field.selectionEnd &&
                  (event.key === "Backspace" || event.key === "Delete")
                ) {
                  const token = visible.references.find((ref) =>
                    event.key === "Backspace"
                      ? ref.end === field.selectionStart
                      : ref.start === field.selectionStart,
                  );
                  if (token) {
                    event.preventDefault();
                    change(
                      replaceInComment(visible, token.start, token.end, ""),
                    );
                    mention(null);
                    pendingCaret.current = token.start;
                    return;
                  }
                }
                if (event.key === "Escape" && dismiss) {
                  event.preventDefault();
                  event.stopPropagation();
                  dismiss();
                } else if (sendsMessage(event, enterForNewLine)) {
                  event.preventDefault();
                  event.stopPropagation();
                  void send();
                } else if (
                  event.key === "ArrowLeft" ||
                  event.key === "ArrowRight" ||
                  event.key === "Home" ||
                  event.key === "End"
                )
                  mention(null);
              }}
            />
          </PopoverAnchor>
          <PopoverContent
            align="start"
            side="top"
            sideOffset={6}
            collisionPadding={12}
            className="disc-mentions scrollbar-thin"
            role="listbox"
            id={menu}
            aria-label={zh ? "提及" : "Mention"}
            onOpenAutoFocus={(e) => e.preventDefault()}
            onCloseAutoFocus={(e) => e.preventDefault()}
            onInteractOutside={(e) => {
              if (e.target === input.current) e.preventDefault();
            }}
          >
            {options.map((entry, i) => (
              <Fragment key={entry.id}>
              {(!i || group(options[i-1].category) !== group(entry.category)) && (
                <div className="disc-mention-group" role="presentation">{group(entry.category)}</div>
              )}
              <button
                type="button"
                role="option"
                tabIndex={-1}
                data-category={entry.category}
                id={menu + "-" + i}
                aria-selected={index === i}
                title={entry.hint}
                onPointerMove={() => select(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(entry)}
              >
                {entry.category === "date" ? <Clock3 /> : entry.category === "agent" ? (
                  entry.icon?<PageGlyph icon={entry.icon}/>:<AgentAvatar compact accessory={profile.accessory} />
                ) : entry.category === "skill" ? (
                  <Zap />
                ) : (
                  <PageGlyph icon={entry.icon} />
                )}
                <span>
                  <b>{entry.label}</b>
                  {entry.hint && <small>{entry.hint}</small>}
                </span>
              </button>
              </Fragment>
            ))}
          </PopoverContent>
        </Popover>
        <CommentAttachments
          files={files}
          locale={locale}
          pending={pending}
          disabled={busy || disabled}
          remove={(i) => {
            remove(i);
            input.current?.focus({ preventScroll: true });
          }}
        />
        <div className="disc-tools">
          <button
            type="button"
            className="shell-icon focus-ring"
            onClick={() => insert("@", undefined, true)}
            disabled={busy}
            aria-expanded={open}
            aria-label={zh ? "提及 AI 或页面" : "Mention AI or a page"}
            title={zh ? "提及 AI 或页面" : "Mention AI or a page"}
          >
            <AtSign />
          </button>
          <AttachmentPicker
            attach={addFiles}
            pending={pending}
            zh={zh}
            disabled={busy || disabled}
          />
          {(edit || !!target || !!files.length || !!pending || offline) && (
            <EmojiPicker
              locale={locale}
              userId={viewer.id}
              onSelect={(token) => insert(token)}
              trigger={({ open, toggle, label, controls }) => (
                <button
                  type="button"
                  className="shell-icon focus-ring"
                  disabled={busy}
                  onClick={toggle}
                  aria-expanded={open}
                  aria-controls={controls}
                  title={label}
                  aria-label={label}
                >
                  <Smile />
                </button>
              )}
            />
          )}
          {offline && (
            <small role="status" className="disc-offline">
              {zh ? "仅留言 · AI 未连接" : "Note only · AI unavailable"}
            </small>
          )}
          {target && (
            <button
              type="button"
              className="disc-recipient focus-ring"
              aria-pressed={ask}
              onClick={() => change(text, !note)}
              title={
                ask
                  ? zh
                    ? "会读取工作区并按你的指令修改。点击改为仅留言。"
                    : "Can read and edit the workspace on request. Click to leave a note only."
                  : zh
                    ? "点击发送给智能体"
                    : "Click to ask the agent"
              }
            >
              {ask && <DiscussionAgentAvatar id={target.agentId} />}
              <span>{ask ? targetName : zh ? "仅留言" : "Note only"}</span>
              {ask && <X />}
            </button>
          )}
          {edit && dismiss && (
            <button
              type="button"
              onClick={dismiss}
              className="disc-cancel focus-ring"
            >
              {zh ? "取消" : "Cancel"}
            </button>
          )}
          <button
            type="button"
            className="disc-send focus-ring"
            disabled={!ready}
            onMouseDown={(event) => event.preventDefault()}
            aria-label={sendLabel}
            title={sendLabel + (enterForNewLine ? " ⌘/Ctrl + ↵" : " ↵")}
            onClick={() => void send()}
          >
            {busy ? (
              <Loader2 className="animate-spin" />
            ) : edit ? (
              <Check />
            ) : (
              <ArrowUp />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
