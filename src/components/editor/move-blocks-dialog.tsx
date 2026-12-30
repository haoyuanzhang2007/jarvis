"use client";

import { isCompositionKey, keepOpenDuringComposition } from "./use-composed-input";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Editor } from "@tiptap/core";
import { CornerDownLeft, Loader2, Search, X } from "lucide-react";
import { Description, Title } from "@radix-ui/react-dialog";
import { toast } from "sonner";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useRecentVisits, useWorkspacePages } from "@/components/workspace-pages";
import { useUndoRedo, shortcutFor } from "@/components/providers/undo-redo-provider";
import { PageGlyph } from "@/components/page-glyph";
import { nextSlashItem } from "@/lib/slash-trigger";
import { breadcrumbFromIndex } from "@/lib/breadcrumb";
import { buildBlockDeepLink } from "@/lib/deep-links";
import { t } from "@/lib/i18n";
import { applyTransfer, matchesTransfer, MOVE_BLOCKS, type CapturedBlocks } from "./transfer-editor";

export function MoveBlocksDialog({ editor, pageId, workspaceId, workspaceSlug, locale }: {
  editor: Editor; pageId: string; workspaceId: string; workspaceSlug: string; locale: string;
}) {
  const router = useRouter();
  const pages = useWorkspacePages();
  const { visits } = useRecentVisits();
  const undo = useUndoRedo();
  const [selection, setSelection] = useState<CapturedBlocks | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const zh = locale.startsWith("zh");

  useEffect(() => {
    if (editor.isDestroyed) return;
    const root = editor.view.dom;
    const show = (event: Event) => {
      const captured = (event as CustomEvent<CapturedBlocks>).detail;
      if (!captured || editor.isDestroyed || !editor.isEditable || captured.doc !== editor.state.doc) return;
      setSelection(captured);
      setActive(0);
      setQuery("");
      setError("");
      setOpen(true);
    };
    root.addEventListener(MOVE_BLOCKS, show);
    return () => root.removeEventListener(MOVE_BLOCKS, show);
  }, [editor]);

  // Inside a contenteditable ProseMirror normally owns undo. A cross-page
  // move has two coupled revisions and must undo through their shared command.
  useEffect(() => {
    if (editor.isDestroyed) return;
    const root = editor.view.dom;
    const onKey = (event: KeyboardEvent) => {
      const direction = shortcutFor(event);
      if (!direction || isCompositionKey(event) || event.defaultPrevented || editor.isDestroyed) return;
      const entry = direction === "undo"
        ? undo.history.findLast(item => item.applied && !item.remote)
        : undo.history.find(item => !item.applied && !item.remote);
      if (!entry?.id.startsWith("block-transfer:") || !entry.id.split(":").slice(1, 3).includes(pageId)) return;
      if (!matchesTransfer(pageId, undo.state["transfer-doc:" + pageId])) return;
      event.preventDefault();
      event.stopPropagation();
      undo[direction]();
    };
    root.addEventListener("keydown", onKey, true);
    return () => root.removeEventListener("keydown", onKey, true);
  }, [editor, pageId, undo]);

  const matches = useMemo(() => {
    const filter = query.trim().toLowerCase();
    const recent = new Map(visits.map((item, index) => [item.pageId, index]));
    const score = (id: string, title: string) =>
      (title.toLowerCase().startsWith(filter) ? 0 : 10000) +
      (recent.get(id) ?? (pages.get(id)?.isFavorite ? 100 : 200));
    return Array.from(pages.values())
      .filter(page => page.id !== pageId && page.type === "PAGE" &&
        (page.title || t(locale, "untitled")).toLowerCase().includes(filter))
      .sort((a, b) => score(a.id, a.title) - score(b.id, b.title))
      .slice(0, 60)
      .map(page => ({
        ...page, trail: breadcrumbFromIndex(pages, page.id).slice(0, -1).map(node => node.label).join(" / "),
      }));
  }, [query, pages, pageId, visits, locale]);
  const index = Math.min(active, Math.max(0, matches.length - 1));
  useEffect(() => { list.current?.children[index]?.scrollIntoView({ block: "nearest" }); }, [index, query]);

  const move = async (target: typeof matches[number]) => {
    if (!selection || pending || !target) return;
    setPending(true);
    setError("");
    try {
      const result = await applyTransfer(workspaceId, { fromId: pageId, toId: target.id, selection });
      if ("error" in result) { setError(result.error); return; }
      setOpen(false);
      let receipt = result.receipt;
      const reverse = async () => {
        const step = await applyTransfer(workspaceId, receipt);
        if ("error" in step) { toast.error(step.error); return; }
        receipt = step.receipt;
      };
      const first = receipt;
      const snapshot = (when: "before" | "after") => ({
        ["transfer-doc:" + pageId]: first.from[when],
        ["transfer-doc:" + target.id]: first.to[when],
      });
      undo.push({
        id: ["block-transfer", pageId, target.id, receipt.from.versionId].join(":"),
        at: Date.now(), label: selection.count === 1 ? "Move block" : "Move blocks",
        apply: state => ({ ...state, ...snapshot("after") }),
        invert: state => ({ ...state, ...snapshot("before") }),
        onUndo: reverse, onRedo: reverse,
      });
      const href = buildBlockDeepLink(target.id, result.anchor, { workspaceSlug });
      toast.success((zh ? "已移至 " : "Moved to ") + (target.title || t(locale, "untitled")), {
        action: { label: zh ? "打开" : "Open", onClick: () => router.push(href) },
      });
    } catch {
      setError("Could not finish the move. Check both pages before trying again.");
    } finally {
      setPending(false);
    }
  };

  if (!selection) return null;
  return (
    <Dialog open={open} onOpenChange={next => { if (!pending) setOpen(next); }}>
      <DialogContent className="move-blocks"
        onEscapeKeyDown={keepOpenDuringComposition}
        onOpenAutoFocus={event => { event.preventDefault(); field.current?.focus(); }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          setSelection(null);
          if (!editor.isDestroyed) editor.view.focus();
        }}>
        <div className="move-header">
          <div>
            <Title>{zh ? "移动到" : "Move to"}</Title>
            <Description>{selection.count === 1 ? "1 block" : selection.count + " blocks"}</Description>
          </div>
          <button type="button" className="shell-icon focus-ring" aria-label={t(locale, "close")}
            disabled={pending} onClick={() => setOpen(false)}><X /></button>
        </div>
        <div className="move-query">
          {pending ? <Loader2 className="animate-spin" /> : <Search />}
          <input value={query} ref={field} readOnly={pending} aria-label="Find destination"
            role="combobox" aria-autocomplete="list" aria-expanded aria-controls={listId}
            aria-activedescendant={matches.length ? listId + index : undefined}
            placeholder={zh ? "搜索页面…" : "Search for a page…"}
            onChange={event => { setQuery(event.target.value); setActive(0); setError(""); }}
            onKeyDown={event => {
              if (pending || event.nativeEvent.isComposing || event.keyCode === 229) return;
              const next = nextSlashItem(event.key, index, matches.length);
              if (next !== null) { event.preventDefault(); setActive(next); }
              if (event.key === "Enter" && matches[index]) { event.preventDefault(); void move(matches[index]); }
            }} />
        </div>
        <div className="move-label">{query.trim() ? t(locale, "search") : zh ? "建议" : "Suggested"}</div>
        <div className="move-results scrollbar-thin" ref={list} role="listbox" id={listId}
          aria-label="Destination pages" aria-busy={pending}>
          {matches.map((page, i) => (
            <button type="button" key={page.id} role="option" id={listId + i}
              disabled={pending} aria-selected={i === index} tabIndex={-1}
              onMouseDown={event => event.preventDefault()}
              onMouseMove={() => setActive(i)} onClick={() => void move(page)}>
              <PageGlyph icon={page.icon} type={page.type} />
              <span className="truncate">{page.title || t(locale, "untitled")}</span>
              {page.trail && <small className="truncate">{page.trail}</small>}
              {i === index && <CornerDownLeft className="ms-auto" />}
            </button>
          ))}
          {!matches.length && <div className="mention-empty">{t(locale, "noResults")}</div>}
        </div>
        {error && <p role="alert">{error}</p>}
      </DialogContent>
    </Dialog>
  );
}
