"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import { MessageSquarePlus, MessageSquareText, X } from "lucide-react";
import { openDiscussions } from "@/lib/discussions";
import { t } from "@/lib/i18n";
import { useDiscussionDocument } from "../discussions/document";
import { getSmartSuggestionsState } from "./extensions/suggestions";
import { watchReview } from "./review-persistence";

export function SuggestionsControls({
  editor, locale, pageId, emptyReviewAt,
}: { editor: Editor; locale: string; pageId: string; emptyReviewAt?: number }) {
  // A layout refresh must not restart the current editor's write queue.
  const initial = useRef({ pageId, emptyReviewAt });
  const zh = locale.startsWith("zh");
  const [host, setHost] = useState<HTMLElement | null>(null);
  const session = useDiscussionDocument(pageId);
  const reviews = session?.reviews;
  const incoming = useRef(session?.receive);
  useEffect(() => { incoming.current = session?.receive; }, [session?.receive]);
  const subscribe = useCallback((read: () => void) => {
    editor.on("transaction", read);
    return () => { editor.off("transaction", read); };
  }, [editor]);
  const state = useSyncExternalStore(subscribe, () => getSmartSuggestionsState(editor.state), () => undefined);
  const active = state?.active ?? false;
  const pending = state?.suggestions;
  const count = pending?.length ?? 0;
  useEffect(() => {
    setHost(document.getElementById("review-mode-" + pageId));
    return watchReview(editor, pageId, locale, snapshot => {
      if (!incoming.current) return false;
      incoming.current(snapshot);
      return true;
    }, initial.current.pageId === pageId ? initial.current.emptyReviewAt : undefined);
  }, [editor, pageId, locale]);
  useEffect(() => {
    reviews?.publish(editor, pending ?? []);
  }, [reviews, editor, pending]);
  useEffect(() => () => reviews?.publish(editor, []), [reviews, editor]);

  const toggle = () => {
    editor.commands.setSuggesting(!active);
    const tools = document.getElementById("editor-tools-" + pageId)?.closest("details");
    if (tools) tools.open = false;
  };
  return (
    <>
      {host && active && createPortal(
        <button className="focus-ring document-suggesting" type="button" onClick={toggle}
          aria-label={zh ? "退出建议模式" : "Stop suggesting"} title={zh ? "退出建议模式" : "Stop suggesting"}>
          <MessageSquarePlus />
          {zh ? "建议模式" : "Suggesting"}
          <X />
        </button>, host)}
      <div className="review-tools">
        <button type="button" aria-pressed={active} onClick={toggle}>
          <MessageSquarePlus /> {t(locale, "suggestingWord")}
        </button>
        {!!count && (
          <>
            <button type="button" onClick={() => {
              const tools = document.getElementById("editor-tools-" + pageId)?.closest("details");
              if (tools) tools.open = false;
              openDiscussions(pageId);
            }}>
              <MessageSquareText /> {t(locale, "suggestionsWord")} · {count}
            </button>
            <button type="button" onClick={() => editor.commands.acceptAll()}>{t(locale, "acceptAllSuggestions")}</button>
            <button type="button" onClick={() => editor.commands.rejectAll()}>{t(locale, "rejectAllSuggestions")}</button>
          </>
        )}
      </div>
    </>
  );
}
