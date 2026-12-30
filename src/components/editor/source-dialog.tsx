"use client";

import { useEffect, useRef, useState } from "react";
import { Description, Title } from "@radix-ui/react-dialog";
import { type Editor } from "@tiptap/react";
import { editPageSource, pageSource, type PageSource } from "./source-edit";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
} from "@/components/ui/dialog";

/**
 * Obsidian-style Markdown source mode for the page body.
 *
 * Hold the opening snapshot only while editing. The live document can
 * change independently in a shared session while the panel is open.
 */
export function PageSourceDialog({
  editor,
  open,
  onOpenChange,
  locale = "en",
}: {
  editor: Editor;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  locale?: string;
}) {
  const zh = locale.startsWith("zh");
  const source = useRef<PageSource | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || editor.isDestroyed) return;
    source.current = pageSource(editor.state.doc);
    setDraft(source.current.text);
    setCopied(false);
    setError("");
    return () => { source.current = null; };
  }, [editor, open]);

  const apply = () => {
    if (!source.current || editor.isDestroyed || !editor.isEditable) {
      setError(zh ? "此页面当前不可编辑，请先复制草稿。" : "This page is no longer editable. Copy your draft first.");
      return;
    }
    const result = editPageSource(editor.state, source.current, draft);
    if (result.action === "error") {
      const messages = {
        changed: zh ? "正文已更新。请复制草稿，重新打开源码后合并修改。" : "The page changed. Copy your draft and reopen the source to merge your edits.",
        rich: zh ? "卡片或其他复杂区块需要在正文中修改。请保留它们的原文再应用。" : "Edit cards and other rich blocks in the page. Keep their original source here.",
        invalid: zh ? "无法应用这段 Markdown。正文没有改动，请检查草稿。" : "Check the Markdown in your draft. Your page is unchanged.",
      };
      setError(messages[result.reason]);
      return;
    }
    if (result.action === "apply") editor.view.dispatch(result.tr);
    onOpenChange(false);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft);
      setCopied(true);
    } catch {
      setCopied(false);
      field.current?.select();
      setError(zh ? "自动复制失败，已选中源码，请手动复制。" : "Copy failed. The source is selected for manual copying.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl p-0"
        onOpenAutoFocus={event => { event.preventDefault(); field.current?.focus(); }}
        onCloseAutoFocus={event => {
          if (!editor.isDestroyed) {
            event.preventDefault();
            editor.commands.focus(undefined, { scrollIntoView: false });
          }
        }}>
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div>
            <Title className="text-sm font-semibold">{zh ? "页面源码" : "Page source"}</Title>
            <Description className="mt-0.5 text-xs text-muted">
              {zh ? "用 Markdown 编辑正文。卡片等复杂区块请在原页面修改。"
                : "Edit the page in Markdown. Make changes to cards and other rich blocks in the page editor."}
            </Description>
          </div>
          <button
            type="button"
            onClick={() => void copy()}
            className="focus-ring rounded-control border border-border px-2 py-1 text-xs hover:bg-surface-2"
          >
            {copied ? (zh ? "已复制" : "Copied") : (zh ? "复制" : "Copy")}
          </button>
        </div>
        <textarea
          ref={field}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setCopied(false);
            setError("");
          }}
          spellCheck={false}
          aria-label={zh ? "页面 Markdown 源码" : "Page Markdown source"}
          data-testid="page-source-input"
          className="focus-ring max-h-[65vh] min-h-[45vh] w-full resize-y overflow-auto border-0 bg-bg p-4 font-mono text-xs leading-relaxed outline-none"
        />
        {error && <p role="alert" className="px-4 pb-3 text-sm text-danger">{error}</p>}
        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3">
          <Button type="button" variant="secondary" size="sm" onClick={() => onOpenChange(false)}>
            {zh ? "取消" : "Cancel"}
          </Button>
          <Button type="button" size="sm" onClick={apply} data-testid="page-source-apply">
            {zh ? "应用" : "Apply"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
