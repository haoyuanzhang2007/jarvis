"use client";

import type { Editor } from "@tiptap/react";
import { AtSign, Bookmark, CodeXml, Link2, MessagesSquare, Newspaper } from "lucide-react";
import { createPortal } from "react-dom";
import {
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { useFloatingHost } from "@/components/ui/floating-layer";
import { useWorkspacePages } from "@/components/workspace-pages";
import { Z } from "@/lib/design-tokens";
import { useIsMac } from "@/lib/use-is-mac";
import {
  choosePaste,
  localLink,
  matchesPaste,
  pasteMenuChoices,
  type PasteStyle,
  type PasteTarget,
} from "./paste-link";
import { useCaretListbox, useCaretMenu } from "./use-caret-menu";

const labels = {
  mention: { en: "Mention", zh: "提及" },
  link: { en: "URL", zh: "URL" },
  chatShare: { en: "Embed ChatGPT conversation", zh: "嵌入 ChatGPT 对话" },
  xpost: { en: "Embed Tweet", zh: "嵌入 X 帖子" },
  bookmark: { en: "Bookmark", zh: "书签" },
  embed: { en: "Embed", zh: "嵌入" },
};
const icons = { mention: AtSign, link: Link2, bookmark: Bookmark, embed: CodeXml,
  chatShare: MessagesSquare, xpost: Newspaper };

export function PasteLinkMenu({
  editor,
  target,
  locale,
  workspaceSlug,
  onImportPost,
  close,
}: {
  editor: Editor;
  target: PasteTarget;
  locale: string;
  workspaceSlug: string;
  onImportPost?: () => void;
  close: () => void;
}) {
  const zh = locale.startsWith("zh");
  const apple = useIsMac();
  const listId = useId() + "-paste";
  const [cursor, setCursor] = useState<{
    target: PasteTarget;
    index: number;
    keyboard: boolean;
  } | null>(null);
  const host = useFloatingHost();
  const pages = useWorkspacePages();
  const styles = useMemo(
    () => pasteMenuChoices(editor.state, target, !!onImportPost),
    [editor, target, onImportPost],
  );
  // Pasting again can replace the target in the same React commit and
  // reduce the number of choices (e.g. an inline URL after a standalone one).
  const current = cursor?.target === target && styles[cursor.index] ? cursor : null;
  const active = current?.index ?? 0;
  const choice = styles[active];
  const optionId = choice ? listId + "-" + choice : undefined;
  const caret = useMemo(() => ({ from: target.to, gap: 4 }), [target.to]);
  const { panel, placement } = useCaretMenu(
    editor,
    caret,
    close,
    styles.includes("chatShare") ? 260 : 200,
    styles.length * 29 + 39,
  );
  const input = placement && !editor.isDestroyed ? editor.view.dom : undefined;
  useCaretListbox(input, listId, optionId);
  const pick = useCallback(
    (style: PasteStyle | "xpost" | "chatShare") => {
      close();
      if (editor.isDestroyed || !editor.isEditable || editor.view.composing)
        return;
      if (style === "xpost" || style === "chatShare") {
        if (matchesPaste(editor.state, target)) onImportPost?.();
        return;
      }
      const ref = localLink(target.href, location.origin, workspaceSlug, pages);
      const tr = choosePaste(editor.state, target, style, ref);
      if (tr) editor.view.dispatch(tr);
      editor.view.focus();
    },
    [close, editor, pages, target, workspaceSlug, onImportPost],
  );
  useLayoutEffect(() => {
    const change = () => {
      if (editor.isDestroyed || !matchesPaste(editor.state, target)) close();
    };
    change();
    editor.on("transaction", change);
    editor.on("blur", close);
    return () => {
      editor.off("transaction", change);
      editor.off("blur", close);
    };
  }, [editor, target, close]);
  useLayoutEffect(() => {
    if (!input || !choice) return;
    const key = (e: KeyboardEvent) => {
      if (editor.isDestroyed || !editor.isFocused || e.defaultPrevented) return;
      if (!(e.target instanceof Node) || !input.contains(e.target)) return;
      if (e.isComposing || editor.view.composing || e.keyCode === 229) {
        close();
        return;
      }
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.shiftKey ||
        !["ArrowUp", "ArrowDown", "Escape", "Enter", "Tab"].includes(e.key)
      ) {
        if (!["Meta", "Alt", "Control", "Shift"].includes(e.key)) close();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") close();
      else if (e.key === "Enter" || e.key === "Tab") pick(choice);
      else {
        const step = e.key === "ArrowDown" ? 1 : -1;
        setCursor({ target, index: (active + step + styles.length) % styles.length, keyboard: true });
      }
    };
    input.addEventListener("compositionstart", close);
    window.addEventListener("keydown", key, true);
    return () => {
      input.removeEventListener("compositionstart", close);
      window.removeEventListener("keydown", key, true);
    };
  }, [editor, pick, input, target, styles.length, active, choice, close]);
  useLayoutEffect(() => {
    if (placement)
      panel.current
        ?.querySelector("[aria-selected=true]")
        ?.scrollIntoView({ block: "nearest" });
  }, [placement, active, panel]);
  if (!placement || !choice) return null;
  const title = zh ? "粘贴为" : "Paste as";
  return createPortal(
    <div
      className="slash-palette animate-rise paste-link-menu scrollbar-thin"
      ref={panel}
      style={{ ...placement.style, zIndex: Z.popover }}
      data-above={placement.above}
      onMouseDown={(event) => event.preventDefault()}
    >
      <div id={listId} role="listbox" aria-label={title} aria-activedescendant={optionId}>
        <div className="text-muted" data-slash-group="paste">
          {title}
        </div>
        {styles.map((kind, i) => {
          const label = labels[kind];
          const Icon = icons[kind];
          return (
            <button
              id={listId + "-" + kind}
              role="option"
              key={kind}
              className="slash-option"
              aria-selected={active === i}
              type="button"
              tabIndex={-1}
              onMouseMove={() => {
                if (i !== active) setCursor({ target, index: i, keyboard: false });
              }}
              onClick={() => pick(kind)}
            >
              <Icon aria-hidden="true" size={16} />
              {zh ? label.zh : label.en}
            </button>
          );
        })}
      </div>
      {apple && current?.keyboard !== false && (
        <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {zh ? labels[choice].zh : labels[choice].en} · {active + 1} / {styles.length}
        </span>
      )}
    </div>,
    host ?? document.body,
  );
}
