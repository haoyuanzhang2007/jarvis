"use client";
import { ReasonEditor } from "./reason";
import { useState } from "react";
import { XPostMark } from "@/components/x-post/mark";
import { Title } from "@radix-ui/react-dialog";
import {
  ArrowLeft,
  ChevronRight,
  Sparkles,
  Tags,
  Link2,
  MessageSquareText,
  FileText,
  Globe2,
  MessagesSquare,
  Play,
  Star,
  X,
  LoaderCircle,
} from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import type { ShelfRow } from "@/lib/shelf";

const methods = [
  ["X", "X 推文", "X post", null, "x.com/…/status/…"],
  ["WeChat", "微信公众号", "WeChat", MessagesSquare, "mp.weixin.qq.com/s/…"],
  ["YouTube", "YouTube", "YouTube", Play, "youtube.com/watch?v=…"],
  ["web", "其他网页", "Web page", Globe2, "https://…"],
  ["text", "纯文本", "Plain text", FileText, ""],
] as const;
export type Via = (typeof methods)[number][0];
export function label(key: string, zh: boolean) {
  const m = methods.find((m) => m[0] === key);
  return m ? m[zh ? 1 : 2] : key || (zh ? "页面" : "Page");
}
export function SourceIcon({ via }: { via: string }) {
  const m = methods.find((m) => m[0] === via);
  const Icon = m ? m[3] : FileText;
  return Icon ? <Icon size={16} aria-hidden /> : <XPostMark />;
}
export function Choices({
  zh,
  choose,
}: {
  zh: boolean;
  choose: (v: Via) => void;
}) {
  return (
    <div className="shelf-choices">
      {methods.map(([key, cn, en]) => (
        <button
          key={key}
          type="button"
          data-via={key}
          onClick={() => choose(key)}
        >
          <i>
            <SourceIcon via={key} />
          </i>
          <span>{zh ? cn : en}</span>
          <ChevronRight size={15} />
        </button>
      ))}
    </div>
  );
}
export type FormState = {
  via?: Via;
  reason?: boolean;
  row?: ShelfRow;
  url?: string;
  text?: string;
};
export function ShelfForm({
  start,
  locale,
  zh,
  close,
  submit,
  topic,
}: {
  start: FormState;
  locale: string;
  zh: boolean;
  close: () => void;
  submit: (value: Record<string, unknown>, blank: boolean) => Promise<void>;
  topic: string;
}) {
  const row = start.row;
  const [via, setVia] = useState(start.via),
    [url, setURL] = useState(start.url || ""),
    [text, setText] = useState(start.text || ""),
    [title, setTitle] = useState("");
  const [topics, setTopics] = useState(row?.topics ?? topic),
    [note, setNote] = useState(row?.note || ""),
    [star, setStar] = useState(row?.star || false);
  const [saving, busy] = useState(false),
    [error, warn] = useState("");
  const l = (cn: string, en: string) => (zh ? cn : en);
  const manual = via === "text",
    picking = !row && !via;
  const [auto, enable] = useState(true);
  const [field, expand] = useState<"topics" | "note" | "url" | null>(null);
  const [discard, confirm] = useState(false);
  function dismiss() {
    if (saving) return;
    if (
      !discard &&
      (text ||
        title ||
        note !== (row?.note || "") ||
        topics !== (row?.topics ?? topic))
    )
      confirm(true);
    else close();
  }
  const blank = manual && !text.trim() && !url;
  async function save() {
    if (saving) return;
    busy(true);
    warn("");
    const details = { topics, note, star };
    try {
      await submit(
        row
          ? { kind: "edit", id: row.id, changes: { topics, star } }
          : {
              kind: "save",
              via: blank ? "blank" : via,
              url: url.trim(),
              title: manual ? title : "",
              text: manual ? text : "",
              details,
              auto: auto && !blank,
            },
        blank,
      );
      close();
    } catch (e) {
      warn((e as Error).message);
      busy(false);
    }
  }
  if (field === "note")
    return (
      <ReasonEditor
        draft
        locale={locale}
        title={title || text.trim().split("\n")[0].slice(0, 120) || url}
        initial={note}
        close={() => expand(null)}
        save={async (value) => setNote(value)}
      />
    );
  const tools = (
    [
      ["topics", Tags, l("专题", "Collections"), topics],
      ["note", MessageSquareText, l("收藏理由", "Note"), note],
      ["url", Link2, l("原文链接", "Source"), url],
    ] as const
  ).filter(([k]) => k !== "url" || manual);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className={
          "shelf-modal " +
          (manual ? "shelf-paper" : picking ? "shelf-picker" : "")
        }
        onOpenAutoFocus={(e) => {
          if (manual) {
            e.preventDefault();
            (e.currentTarget as HTMLElement)
              ?.querySelector("textarea")
              ?.focus();
          }
        }}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          onKeyDown={(e) => {
            if (!picking && e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              e.currentTarget.requestSubmit();
            }
          }}
          onChange={() => confirm(false)}
        >
          <fieldset disabled={saving}>
            <div className="shelf-line shelf-formbar">
              {via && (
                <button
                  className="shell-icon"
                  type="button"
                  aria-label={l("返回", "Back")}
                  onClick={() => {
                    setVia(undefined);
                    expand(null);
                    warn("");
                  }}
                >
                  <ArrowLeft />
                </button>
              )}
              <Title>
                {row
                  ? l("整理收藏", "Organize")
                  : via
                    ? label(via, zh)
                    : l("添加收藏", "Add to library")}
              </Title>
              {!picking && (
                <button
                  type="button"
                  className="shell-icon"
                  aria-label={l("精选", "Star")}
                  aria-pressed={star}
                  onClick={() => setStar(!star)}
                >
                  <Star fill={star ? "currentColor" : "none"} />
                </button>
              )}
              <button
                className="shell-icon"
                type="button"
                onClick={dismiss}
                aria-label={l("关闭", "Close")}
              >
                <X />
              </button>
            </div>
            {discard && (
              <div className="shelf-line shelf-discard">
                {l("放弃未保存的内容？", "Discard changes?")}
                <button type="button" onClick={() => confirm(false)}>
                  {l("继续编辑", "Continue")}
                </button>
                <button type="button" onClick={close}>
                  {l("放弃", "Discard")}
                </button>
              </div>
            )}
            {picking ? (
              <Choices zh={zh} choose={setVia} />
            ) : (
              <>
                <div className="shelf-writing">
                  {row ? (
                    <p className="shelf-current">{row.title}</p>
                  ) : manual ? (
                    <>
                      <input
                        className="shelf-writing-title"
                        aria-label={l("标题", "Title")}
                        value={title}
                        maxLength={500}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder={
                          auto
                            ? l("标题由 AI 拟定", "AI will suggest a title")
                            : l("无标题", "Untitled")
                        }
                      />
                      <textarea
                        className="shelf-body"
                        autoFocus
                        aria-label={l("正文", "Text")}
                        maxLength={300000}
                        value={text}
                        onChange={(e) => setText(e.target.value)}
                        placeholder={l(
                          "粘贴正文，或从这里开始写…",
                          "Paste or start writing…",
                        )}
                      />
                    </>
                  ) : (
                    <>
                      <div className="shelf-line shelf-linkbox">
                        <SourceIcon via={via!} />
                        <input
                          autoFocus
                          required
                          value={url}
                          aria-label={l("链接", "URL")}
                          maxLength={4096}
                          onChange={(e) => setURL(e.target.value)}
                          placeholder={methods.find((m) => m[0] === via)?.[4]}
                        />
                      </div>
                      <p className="shelf-help">
                        {via === "YouTube"
                          ? l(
                              "保存简介、封面和能获取的字幕。视频在 YouTube 播放。",
                              "Save description, cover and available captions. Watch on YouTube.",
                            )
                          : via === "X"
                            ? l(
                                "通过 FxTwitter 读取公开帖文和配图。",
                                "Import a public post and images via FxTwitter.",
                              )
                            : l(
                                "将公开正文和配图保存到本机。",
                                "Save the public article and images locally.",
                              )}
                      </p>
                    </>
                  )}
                </div>
                <div className="shelf-props">
                  {!row && (
                    <div className="shelf-line">
                      {tools.map(([k, Icon, name, value]) => (
                        <button
                          key={k}
                          type="button"
                          aria-label={name}
                          title={name}
                          aria-expanded={field === k}
                          data-filled={!!value}
                          onClick={() => expand(field === k ? null : k)}
                        >
                          <Icon />
                          {k === "topics" && topics
                            ? topics.slice(0, 20)
                            : name}
                        </button>
                      ))}
                      {manual && (
                        <small>
                          {text.length.toLocaleString()} {l("字", "characters")}
                        </small>
                      )}
                    </div>
                  )}
                  {(row || field === "topics") && (
                    <input
                      autoFocus={field === "topics"}
                      value={topics}
                      maxLength={500}
                      onChange={(e) => setTopics(e.target.value)}
                      aria-label={l("专题", "Collections")}
                      placeholder={l(
                        "专题，多个用逗号隔开",
                        "Collections, separated by commas",
                      )}
                    />
                  )}
                  {manual && (field === "url" || (error && url)) && (
                    <input
                      autoFocus
                      aria-label={l("原文链接", "Original link")}
                      value={url}
                      onChange={(e) => setURL(e.target.value)}
                      placeholder={l("原文链接", "Source URL")}
                    />
                  )}
                  {error && (
                    <p role="alert">
                      {error}{" "}
                      {!manual && !row && (
                        <button
                          type="button"
                          onClick={() => {
                            warn("");
                            setVia("text");
                          }}
                        >
                          {l("粘贴正文", "Paste text")}
                        </button>
                      )}
                    </p>
                  )}
                </div>
                <div className="shelf-line shelf-submit">
                  {!row && (
                    <button
                      type="button"
                      className="shelf-ai"
                      role="switch"
                      aria-checked={auto}
                      onClick={() => enable(!auto)}
                      title={l(
                        "保存后向 GPT-6.2 Sol · Light 提交本页前 16,000 字，保留手填项，同时生成仅供 AI 搜索的隐藏简介",
                        "Send up to 16,000 characters to GPT-6.2 Sol · Light. Keep manual entries and create a hidden synopsis for AI search.",
                      )}
                    >
                      <Sparkles />
                      <span>
                        {l("AI 拟标题和分类", "AI title and topics")}
                        <small>GPT-6.2 Sol · Light</small>
                      </span>
                      <i />
                    </button>
                  )}
                  <button className="shelf-primary" type="submit">
                    {saving && <LoaderCircle className="animate-spin" />}
                    {saving
                      ? l("处理中…", "Saving…")
                      : row
                        ? l("保存", "Save")
                        : blank
                          ? l("新建空白页", "New blank page")
                          : manual
                            ? l("收藏", "Save")
                            : l("导入", "Import")}
                    <kbd>⌘ ↵</kbd>
                  </button>
                </div>
              </>
            )}
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}
