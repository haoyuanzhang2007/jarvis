"use client";
import { useEffect, useRef, useState } from "react";
import { Title } from "@radix-ui/react-dialog";
import { Maximize2, Minimize2, MessageSquareText, X } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ChatDictation } from "@/components/chat-dictation";
import { notifyDiscussion } from "@/lib/discussion-updates";
import { reasonLimit } from "@/lib/shelf";
import "./reason.css";

export function ReasonEditor({
  locale,
  title,
  initial,
  close,
  save,
  draft = false,
}: {
  locale: string;
  title: string;
  initial: string;
  close: () => void;
  save: (text: string) => Promise<void>;
  draft?: boolean;
}) {
  const l = (zh: string, en: string) => (locale.startsWith("zh") ? zh : en);
  const [value, change] = useState(initial);
  const [wide, expand] = useState(false);
  const [discard, confirm] = useState(false);
  const [error, warn] = useState("");
  const [saving, busy] = useState(false);
  const [listening, listen] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const locked = saving || listening;
  const tooLong = value.trim().length > reasonLimit;
  const disabled = locked || tooLong || (!draft && !value.trim());
  function dismiss() {
    if (locked) return;
    if (initial !== value) confirm(true);
    else close();
  }
  async function commit() {
    if (disabled) return;
    busy(true);
    try {
      await save(value.trim());
      close();
    } catch (e) {
      busy(false);
      warn((e as Error).message);
    }
  }
  const size = wide ? l("还原大小", "Restore") : l("展开书写", "Expand");
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) dismiss();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="reason-page"
        data-wide={wide || undefined}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          field.current?.focus();
          field.current?.setSelectionRange(initial.length, initial.length);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || !(e.metaKey || e.ctrlKey)) return;
          if (e.key === "Enter" || e.key.toLowerCase() === "s") {
            e.preventDefault();
            e.stopPropagation();
            if (!discard) void commit();
          }
        }}
      >
        <header>
          <MessageSquareText />
          <Title>{l("收藏理由", "Why I saved this")}</Title>
          <button aria-label={size} title={size} onClick={() => expand(!wide)}>
            {wide ? <Minimize2 /> : <Maximize2 />}
          </button>
          <button
            aria-label={l("关闭", "Close")}
            disabled={locked}
            onClick={dismiss}
          >
            <X />
          </button>
        </header>
        <div className="reason-sheet">
          <h2 title={title}>{title || l("新的收藏", "New save")}</h2>
          <textarea
            ref={field}
            value={value}
            dir="auto"
            readOnly={locked}
            aria-label={l("收藏理由", "Reason")}
            placeholder={l(
              "为什么值得收藏？写下你的想法…",
              "What made this worth saving?",
            )}
            onChange={(e) => {
              change(e.target.value);
              confirm(false);
              warn("");
            }}
          />
        </div>
        {(error || tooLong) && (
          <div role="alert">
            {tooLong
              ? l(
                  "评论最多 4,000 字，请缩短后保存。",
                  "Shorten this comment to 4,000 characters.",
                )
              : error}
          </div>
        )}
        <footer>
          {discard ? (
            <>
              <span>{l("放弃未保存的修改？", "Discard changes?")}</span>
              <button onClick={close}>{l("放弃", "Discard")}</button>
              <button
                className="reason-save"
                onClick={() => {
                  confirm(false);
                  field.current?.focus();
                }}
              >
                {l("继续写", "Keep writing")}
              </button>
            </>
          ) : (
            <>
              <ChatDictation
                reason
                locale={locale}
                field={field}
                disabled={saving}
                onActive={listen}
                apply={(text, caret) => {
                  change(text);
                  warn("");
                  requestAnimationFrame(() => {
                    field.current?.focus();
                    field.current?.setSelectionRange(caret, caret);
                  });
                }}
              />
              {!listening && (
                <>
                  <span className="reason-count">
                    {value.trim().length.toLocaleString(locale)}{" "}
                    {l("字", "characters")}
                  </span>
                  <button
                    className="reason-save"
                    disabled={disabled}
                    onClick={() => void commit()}
                  >
                    {saving
                      ? l("保存中…", "Saving…")
                      : draft
                        ? l("完成", "Done")
                        : l("保存评论", "Save comment")}{" "}
                    <kbd aria-hidden>⌘ ↵</kbd>
                  </button>
                </>
              )}
            </>
          )}
        </footer>
      </DialogContent>
    </Dialog>
  );
}

export function SavedReason({
  workspaceId,
  pageId,
  ...props
}: {
  workspaceId: string;
  pageId: string;
  title: string;
  locale: string;
  initial: string;
  close: () => void;
}) {
  return (
    <ReasonEditor
      {...props}
      save={(note) =>
        saveReason(workspaceId, pageId, props.locale, props.initial, note)
      }
    />
  );
}

async function saveReason(
  workspaceId: string,
  pageId: string,
  locale: string,
  initial: string,
  note: string,
) {
  const zh = locale.startsWith("zh");
  const response = await fetch("/api/desktop/shelf", {
    method: "POST",
    headers: { "content-type": "application/json", "x-jarvis-shelf": "1" },
    body: JSON.stringify({
      workspaceId,
      action: {
        kind: "edit",
        id: pageId,
        changes: { note },
        previousNote: initial,
      },
    }),
  });
  if (!response.ok) {
    const code = (await response.json()).error;
    if (code === "stale")
      throw Error(
        zh
          ? "评论已在别处修改，请复制草稿后重新打开。"
          : "Comment changed. Copy your draft and reopen.",
      );
    throw Error(
      zh
        ? "评论未保存，请检查页面是否锁定后重试。"
        : "Could not save. Check the page lock and retry.",
    );
  }
  notifyDiscussion(pageId);
}

// Older saves have a reason cell but no discussion. Materialize it only
// for the opened row. A stale route must never restore a deleted reason.
export function ReasonAction({
  workspaceId,
  pageId,
  locale,
  title,
  legacy,
  body,
}: {
  workspaceId: string;
  pageId: string;
  locale: string;
  title: string;
  legacy: string;
  body?: string;
}) {
  const [draft, setDraft] = useState<string>();
  const zh = locale.startsWith("zh");
  const attempted = useRef(false);
  const [fallback, setFallback] = useState(body === undefined ? legacy : "");
  useEffect(() => {
    if (body !== undefined) {
      setFallback("");
    }
    if (attempted.current) return;
    attempted.current = true;
    if (body === undefined && legacy.trim()) {
      void saveReason(workspaceId, pageId, locale, legacy, legacy).catch(() => {
        // A fresh snapshot can already contain a concurrently edited reason.
        notifyDiscussion(pageId);
      });
    }
  }, [body, legacy, workspaceId, pageId, locale]);
  const value = body ?? fallback;
  return (
    <>
      <button
        type="button"
        className="focus-ring reason-link"
        onClick={() => setDraft(value)}
      >
        <MessageSquareText size={14} />
        {value
          ? zh
            ? "编辑收藏理由"
            : "Edit reason"
          : zh
            ? "写收藏理由"
            : "Write reason"}
      </button>
      {draft !== undefined && (
        <SavedReason
          workspaceId={workspaceId}
          pageId={pageId}
          locale={locale}
          title={title}
          initial={draft}
          close={() => setDraft(undefined)}
        />
      )}
    </>
  );
}
