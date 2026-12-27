"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import {
  useFindTitle,
  TitleMatches,
  TITLE_MATCH,
  titleReplacement,
} from "../find-title";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import { useFloatingHost } from "@/components/ui/floating-layer";
import { Z } from "@/lib/design-tokens";
import {
  FIND_PAGE_EVENT,
  isPageFindKey,
  pageFindAllowed,
} from "@/lib/editor-events";
import type { FindMatch } from "@/lib/find-in-page";
import {
  findHighlightsKey,
  replaceMatches,
  searchableBlocks,
} from "./extensions/find-highlights";
import { usePageReplacement } from "./page-replacement";
import { FindBar } from "./find-bar";

type Props = {
  pageId: string;
  editor: Editor;
  inPeek: boolean;
  editable: boolean;
  locale: string;
};

export function PageFind({ pageId, editor, inPeek, editable, locale }: Props) {
  const [request, setRequest] = useState<{
    initial: string;
    replace: boolean;
    seq: number;
  } | null>(null);
  const write = usePageReplacement(pageId, editor, locale);
  const lastFocus = useRef<HTMLElement | null>(null);
  const close = useCallback(() => {
    setRequest(null);
    const previous = lastFocus.current;
    if (previous?.isConnected && previous !== document.body)
      previous.focus({ preventScroll: true });
    else if (!editor.isDestroyed)
      editor.view.dom.focus({ preventScroll: true });
  }, [editor]);

  useEffect(() => {
    const show = (replace: boolean) => {
      if (
        editor.isDestroyed ||
        !pageFindAllowed(inPeek, editor.isDestroyed ? null : editor.view.dom)
      )
        return false;
      if (!request)
        lastFocus.current =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
      const { selection, doc } = editor.state;
      const target = document.activeElement;
      const titleSelection =
        target instanceof HTMLTextAreaElement &&
        target.matches(".latent-page-title")
          ? target.value
              .slice(target.selectionStart, target.selectionEnd)
              .trim()
          : "";
      const selected =
        titleSelection ||
        (!selection.empty && selection.$from.sameParent(selection.$to)
          ? doc
              .textBetween(selection.from, selection.to, " ", " ")
              .trim()
              .slice(0, 500)
          : "");
      setRequest((old) => ({
        seq: (old?.seq ?? 0) + 1,
        initial: selected,
        replace: editable && replace,
      }));
      return true;
    };
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229)
        return;
      if (
        event.target instanceof Element &&
        event.target.closest(".latent-pdf-shell[data-searchable]")
      )
        return;
      if (isPageFindKey(event) && show(event.altKey)) {
        event.preventDefault();
      } else if (
        request &&
        event.key === "Escape" &&
        pageFindAllowed(inPeek, editor.isDestroyed ? null : editor.view.dom)
      ) {
        event.preventDefault();
        close();
      }
    };
    const open = () => show(false);
    window.addEventListener("keydown", key, true);
    window.addEventListener(FIND_PAGE_EVENT, open);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener(FIND_PAGE_EVENT, open);
    };
  }, [editor, editable, inPeek, request, close]);

  useEffect(() => {
    if (!request || editor.isDestroyed) return;
    const pane = editor.view.dom.closest("[data-document-active]");
    if (!pane) return;
    const observer = new MutationObserver(() => {
      if (pane.getAttribute("data-document-active") === "false")
        setRequest(null);
    });
    observer.observe(pane, {
      attributes: true,
      attributeFilter: ["data-document-active"],
    });
    return () => observer.disconnect();
  }, [editor, request]);
  return (
    request && (
      <OpenFind
        pageId={pageId}
        write={write}
        editor={editor}
        inPeek={inPeek}
        editable={editable}
        locale={locale}
        initial={request.initial}
        requestId={request.seq}
        replace={request.replace}
        close={close}
      />
    )
  );
}

function OpenFind({
  write,
  editor,
  inPeek,
  editable,
  locale,
  initial,
  requestId,
  replace,
  close,
}: Props & {
  write: ReturnType<typeof usePageReplacement>;
  initial: string;
  requestId: number;
  replace: boolean;
  close: () => void;
}) {
  const host = useFloatingHost();
  const root = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState(() => editor.state.doc);
  const docRef = useRef(doc);
  const title = useFindTitle(inPeek);
  const [marks, setMarks] = useState<{
    matches: readonly FindMatch[];
    current: number;
  }>({ matches: [], current: 0 });
  const blocks = useMemo(() => {
    const content = searchableBlocks(doc);
    if (title?.text) content.unshift({ id: TITLE_MATCH, text: title.text });
    return content;
  }, [doc, title?.text]);
  useEffect(() => {
    const changed = () => {
      if (editor.isDestroyed || editor.state.doc === docRef.current) return;
      docRef.current = editor.state.doc;
      setDoc(docRef.current);
    };
    editor.on("transaction", changed);
    return () => {
      editor.off("transaction", changed);
      if (
        editor.isDestroyed ||
        !findHighlightsKey.getState(editor.state)?.find().length
      )
        return;
      editor.view.dispatch(
        editor.state.tr
          .setMeta(findHighlightsKey, {
            doc: editor.state.doc,
            matches: [],
            current: 0,
          })
          .setMeta("addToHistory", false),
      );
    };
  }, [editor]);

  useLayoutEffect(() => {
    const bar = root.current;
    const surface = editor.view.dom.closest<HTMLElement>(
      inPeek ? ".db-peek" : ".document-peek, .workspace-main",
    );
    if (!bar || !surface) return;
    const position = () => {
      const rect = surface.getBoundingClientRect();
      const top = surface.querySelector<HTMLElement>(
        inPeek ? ".db-peek-head" : ".document-bar",
      );
      const headerBottom = top?.getBoundingClientRect().bottom ?? rect.top + 46;
      const space = rect.width >= 620 ? 32 : 12;
      bar.style.top = Math.max(12, headerBottom + 14) + "px";
      bar.style.right =
        Math.max(
          12,
          document.documentElement.clientWidth - rect.right + space,
        ) + "px";
      bar.style.maxWidth = Math.max(220, rect.width - 2 * space) + "px";
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(surface);
    window.addEventListener("resize", position);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
    };
  }, [editor, inPeek]);

  const highlight = useCallback(
    (matches: readonly FindMatch[], current: number) => {
      if (editor.isDestroyed || editor.state.doc !== doc) return;
      // The title precedes the first editor block. It has no ProseMirror position.
      let offset = 0;
      while (matches[offset]?.blockId === TITLE_MATCH) offset++;
      setMarks({ matches: matches.slice(0, offset), current });
      editor.view.dispatch(
        editor.state.tr
          .setMeta(findHighlightsKey, {
            doc,
            matches: offset ? matches.slice(offset) : matches,
            current: current - offset,
          })
          .setMeta("addToHistory", false),
      );
      if (!matches[current]) return;
      const reveal = () => {
        if (editor.isDestroyed || editor.state.doc !== doc) return;
        const active =
          current < offset
            ? title?.field.parentElement?.querySelector<HTMLElement>(
                ".find-title-mirror .is-current",
              )
            : editor.view.dom.querySelector<HTMLElement>(
                ".find-match.is-current",
              );
        const surface = active?.closest<HTMLElement>(
          inPeek ? ".db-peek" : ".peek-scroll, .workspace-main",
        );
        if (!surface || !active) return;
        const bounds = surface.getBoundingClientRect();
        const mark = active.getBoundingClientRect();
        const safeTop =
          root.current?.getBoundingClientRect().bottom ?? bounds.top + 110;
        if (mark.top < safeTop + 12 || mark.bottom > bounds.bottom - 22) {
          surface.scrollBy({
            top: mark.top - (safeTop + bounds.bottom) / 2,
            behavior: "instant",
          });
        }
      };
      const frame = requestAnimationFrame(reveal);
      return () => cancelAnimationFrame(frame);
    },
    [doc, editor, inPeek, title],
  );

  const change = (matches: readonly FindMatch[], text: string) => {
    if (!editable || editor.isDestroyed || !editor.isEditable) return;
    if (editor.state.doc !== doc) return;
    const tr = replaceMatches(
      editor.state,
      doc,
      matches.filter((m) => m.blockId !== TITLE_MATCH),
      text,
    );
    if (matches[0]?.blockId === TITLE_MATCH) {
      if (!title || title.field.readOnly) return;
      const next = titleReplacement(title.text, matches, text);
      if (next === null) {
        toast.error(
          locale.startsWith("zh")
            ? "标题需包含 1 至 500 个字符。"
            : "The title must contain 1 to 500 characters.",
        );
        return;
      }
      if (next !== title.text) {
        void write(
          {
            field: title.field,
            title: title.text,
            next,
            source: doc,
            body: tr?.doc,
          },
          matches.length,
        );
        return;
      }
    }
    if (tr) editor.view.dispatch(tr);
  };
  return (
    <>
      {title && <TitleMatches title={title} {...marks} />}
      {createPortal(
        <div
          ref={root}
          className="page-find-anchor"
          style={{ zIndex: Z.popover }}
        >
          <FindBar
            blocks={blocks}
            initialQuery={initial}
            requestId={requestId}
            initialReplace={replace}
            onResults={highlight}
            onReplace={editable ? change : undefined}
            locale={locale}
            onClose={close}
          />
        </div>,
        host ?? document.body,
      )}
    </>
  );
}
