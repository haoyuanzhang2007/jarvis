"use client";

import type { Editor } from "@tiptap/react";
import { createPortal } from "react-dom";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { useFloatingHost } from "@/components/ui/floating-layer";
import { useWorkspacePages } from "@/components/workspace-pages";
import { Z } from "@/lib/design-tokens";
import {
  choosePaste,
  localLink,
  matchesPaste,
  pasteMenuChoices,
  type PasteStyle,
  type PasteTarget,
} from "./paste-link";
import { useCaretMenu } from "./use-caret-menu";

const labels = {
  mention: { en: "Mention", zh: "提及" },
  link: { en: "URL", zh: "URL" },
  xpost: { en: "Embed Tweet", zh: "嵌入 X 帖子" },
  bookmark: { en: "Bookmark", zh: "书签" },
  embed: { en: "Embed", zh: "嵌入" },
};

export function PasteLinkMenu({
  editor,
  target,
  locale,
  workspaceSlug,
  onImportX,
  close,
}: {
  editor: Editor;
  target: PasteTarget;
  locale: string;
  workspaceSlug: string;
  onImportX?: () => void;
  close: () => void;
}) {
  const zh = locale.startsWith("zh");
  const [active, setActive] = useState(0);
  const host = useFloatingHost();
  const pages = useWorkspacePages();
  const styles = useMemo(
    () => pasteMenuChoices(editor.state, target, !!onImportX),
    [editor, target, onImportX],
  );
  const caret = useMemo(() => ({ from: target.to, gap: 4 }), [target.to]);
  const { panel, placement } = useCaretMenu(
    editor,
    caret,
    close,
    200,
    styles.length * 29 + 39,
  );
  const pick = useCallback(
    (style: PasteStyle | "xpost") => {
      close();
      if (editor.isDestroyed || !editor.isEditable || editor.view.composing)
        return;
      if (style === "xpost") {
        if (matchesPaste(editor.state, target)) onImportX?.();
        return;
      }
      const ref = localLink(target.href, location.origin, workspaceSlug, pages);
      const tr = choosePaste(editor.state, target, style, ref);
      if (tr) editor.view.dispatch(tr);
      editor.view.focus();
    },
    [close, editor, pages, target, workspaceSlug, onImportX],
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
  useEffect(() => {
    if (!placement || !styles.length) return;
    const key = (e: KeyboardEvent) => {
      if (editor.isDestroyed || !editor.isFocused || e.defaultPrevented) return;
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
      else if (e.key === "Enter" || e.key === "Tab")
        pick(styles[active] ?? "link");
      else
        setActive(
          (prev) =>
            (prev + (e.key === "ArrowDown" ? 1 : -1) + styles.length) %
            styles.length,
        );
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [editor, pick, placement, styles, active, close]);
  useLayoutEffect(() => {
    if (placement)
      panel.current
        ?.querySelector("[aria-selected=true]")
        ?.scrollIntoView({ block: "nearest" });
  }, [placement, active, panel]);
  if (!placement || !styles.length) return null;
  const title = zh ? "粘贴为" : "Paste as";
  return createPortal(
    <div
      className="slash-palette animate-rise paste-link-menu scrollbar-thin"
      ref={panel}
      style={{ ...placement.style, zIndex: Z.popover }}
      data-above={placement.above}
      onMouseDown={(event) => event.preventDefault()}
    >
      <div role="listbox" aria-label={title}>
        <div className="text-muted" data-slash-group="paste">
          {title}
        </div>
        {styles.map((kind, i) => {
          const label = labels[kind];
          return (
            <button
              role="option"
              key={kind}
              className="slash-option"
              aria-selected={active === i}
              type="button"
              tabIndex={-1}
              onMouseMove={() => setActive(i)}
              onClick={() => pick(kind)}
            >
              {zh ? label.zh : label.en}
            </button>
          );
        })}
      </div>
    </div>,
    host ?? document.body,
  );
}
