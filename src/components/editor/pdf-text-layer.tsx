"use client";
import { shortcutText, useIsMac } from "@/lib/use-is-mac";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { PDFDocumentProxy } from "unpdf/pdfjs";
import { Copy, Sparkles } from "lucide-react";
import { toast } from "sonner";
import type { FindBlock, FindMatch } from "@/lib/find-in-page";
import {
  loadPdfText,
  pdfRunBox,
  pdfSegments,
  type PdfPageText,
} from "@/lib/pdf-text";
import { FindBar } from "./find-bar";

export type PdfHits = { matches: readonly FindMatch[]; current: number };
export function PdfFind({
  pdf,
  locale,
  initial,
  onResults,
  onClose,
}: {
  pdf: PDFDocumentProxy;
  locale: string;
  initial: string;
  onResults: (matches: readonly FindMatch[], current: number) => void;
  onClose: () => void;
}) {
  const zh = locale.startsWith("zh");
  const [blocks, setBlocks] = useState<FindBlock[]>([]);
  const [partial, setPartial] = useState(false);
  const [progress, setProgress] = useState(0);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    const index = async () => {
      const collected: FindBlock[] = [];
      let size = 0,
        skipped = false;
      for (let page = 1; live && page <= pdf.numPages; page++) {
        try {
          const result = await loadPdfText(pdf, page);
          if (!live) return;
          if (result.partial) skipped = true;
          if (result.text.trim()) {
            size += result.text.length;
            collected.push({ id: String(page), text: result.text });
          }
        } catch {
          skipped = true;
        }
        if (!live) return;
        // Limit the size of the cloned worker payload on unusually large
        // documents. A partial search must never look like an exhaustive one.
        if ((page >= 2500 || size >= 8_000_000) && page < pdf.numPages) {
          skipped = true;
          break;
        }
        if (page % 12 === 0) {
          setProgress(page);
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }
      if (!live) return;
      setBlocks(collected);
      setPartial(skipped);
      setReady(true);
    };
    void index();
    return () => {
      live = false;
    };
  }, [pdf]);
  return (
    <div className="pdf-find">
      <FindBar
        documentLabel={zh ? "在 PDF 中查找" : "Find in PDF"}
        blocks={blocks}
        locale={locale}
        initialQuery={initial}
        onResults={onResults}
        onClose={onClose}
        indexing={ready ? undefined : `${progress} / ${pdf.numPages}`}
      />
      {ready && (partial || !blocks.length) && (
        <div role="status" className="pdf-find-note surface-raised">
          {partial
            ? zh
              ? "部分页面无法完整搜索。"
              : "Some pages could not be searched in full."
            : zh
              ? "这份 PDF 没有可搜索的文字。"
              : "This PDF has no searchable text."}
        </div>
      )}
    </div>
  );
}

function selectionText(layer: HTMLElement, text: string) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (
    !layer.contains(range.startContainer) ||
    !layer.contains(range.endContainer)
  )
    return;
  function offset(node: Node, pos: number) {
    const parent = node instanceof Element ? node : node.parentElement;
    const span = parent?.closest<HTMLElement>("[data-pdf-start]");
    if (!span || !layer.contains(span)) return null;
    const prefix = document.createRange();
    prefix.selectNodeContents(span);
    prefix.setEnd(node, pos);
    return Number(span.dataset.pdfStart) + prefix.toString().length;
  }
  const a = offset(range.startContainer, range.startOffset);
  const b = offset(range.endContainer, range.endOffset);
  const chosen = (
    a === null || b === null ? selection.toString() : text.slice(a, b)
  ).trim();
  if (!chosen) return;
  return { range, text: chosen };
}

type LayerProps = {
  pdf: PDFDocumentProxy;
  page: number;
  view: readonly number[];
  hits: PdfHits | null;
  zh: boolean;
  ask: (selection: string) => void;
};
export function PdfTextLayer({ pdf, page, view, hits, zh, ask }: LayerProps) {
  const layer = useRef<HTMLDivElement>(null);
  const appleKeys = useIsMac();
  const [content, setContent] = useState<PdfPageText | null>(null);
  const [menu, setMenu] = useState<{
    text: string;
    left: number;
    top: number;
    ai: boolean;
  } | null>(null);
  useEffect(() => {
    let active = true;
    void loadPdfText(pdf, page)
      .then((data) => {
        if (active) setContent(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [pdf, page]);
  const active = hits?.matches[hits.current];
  const spans = useMemo(() => {
    if (!content || !hits) return;
    return pdfSegments(
      content.runs,
      hits.matches.filter((m) => m.blockId === String(page)),
      active,
    );
  }, [content, hits, active, page]);
  const boxes = useMemo(() => {
    if (!content) return [];
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return [];
    let family = "";
    const measure = (str: string, next: string) => {
      if (family !== next) {
        ctx.font = "100px " + next;
        family = next;
      }
      return ctx.measureText(str).width;
    };
    return content.runs.map((run) => pdfRunBox(run, view, measure));
  }, [content, view]);

  useLayoutEffect(() => {
    const mark = layer.current?.querySelector<HTMLElement>("mark.is-current");
    const stage = mark?.closest<HTMLElement>(".pdf-stage");
    if (!mark || !stage) return;
    const hit = mark.getBoundingClientRect(),
      box = stage.getBoundingClientRect();
    const top = box.top + 64;
    if (
      hit.bottom > box.bottom - 16 ||
      hit.top < top ||
      hit.left < box.left + 8 ||
      hit.right > box.right - 8
    ) {
      stage.scrollBy({
        left: hit.left + hit.width / 2 - box.left - box.width / 2,
        top: hit.top + hit.height / 2 - box.top - box.height / 2,
        behavior: "instant",
      });
    }
  }, [active, boxes]);
  useEffect(() => {
    if (!menu) return;
    const clear = () => setMenu(null);
    document.addEventListener("selectionchange", clear);
    const stage = layer.current?.closest(".pdf-stage");
    stage?.addEventListener("scroll", clear);
    return () => {
      document.removeEventListener("selectionchange", clear);
      stage?.removeEventListener("scroll", clear);
    };
  }, [menu]);
  if (!content?.text) return null;

  const reveal = () => {
    const el = layer.current;
    if (!el) return;
    const chosen = selectionText(el, content.text);
    const stage = el.closest(".pdf-stage");
    if (!chosen || !stage) {
      setMenu(null);
      return;
    }
    const rect = chosen.range.getBoundingClientRect();
    const box = el.getBoundingClientRect(),
      visible = stage.getBoundingClientRect();
    const ai =
      !!document.querySelector(".workspace-root") &&
      !el.closest(".tex-popover");
    const inset = ai ? 94 : 43;
    const x = Math.max(
      visible.left + inset,
      Math.min(rect.left + rect.width / 2, visible.right - inset),
    );
    const y =
      rect.top >= visible.top + 49
        ? rect.top - 42
        : Math.min(rect.bottom + 8, visible.bottom - 42);
    setMenu({ text: chosen.text, left: x - box.left, top: y - box.top, ai });
  };
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(zh ? "已复制" : "Copied");
      setMenu(null);
    } catch {
      toast.error(shortcutText(zh ? "请使用 ⌘C 复制。" : "Press ⌘C to copy.", appleKeys));
    }
  };
  return (
    <>
      <div
        ref={layer}
        className="pdf-text-layer"
        dir="ltr"
        onMouseDown={() => setMenu(null)}
        onMouseUp={(e) => {
          if (e.button === 0) reveal();
        }}
        onDragStart={(e) => e.preventDefault()}
        onCopy={(e) => {
          const text =
            layer.current && selectionText(layer.current, content.text)?.text;
          if (!text) return;
          e.preventDefault();
          e.stopPropagation();
          e.clipboardData.setData("text/plain", text);
        }}
      >
        {content.runs.map(({ start, item }, i) => {
          const box = boxes[i];
          if (!box) return null;
          const marks = spans?.[i];
          let children: ReactNode = item.str;
          if (marks?.length) {
            const pieces: ReactNode[] = [];
            let cursor = 0;
            for (const m of marks) {
              pieces.push(
                item.str.slice(cursor, m.from),
                <mark
                  className={m.current ? "find-match is-current" : "find-match"}
                  key={m.from}
                >
                  {item.str.slice(m.from, m.to)}
                </mark>,
              );
              cursor = m.to;
            }
            pieces.push(item.str.slice(cursor));
            children = pieces;
          }
          return (
            <span
              key={start}
              data-pdf-start={start}
              dir={item.dir === "rtl" ? "rtl" : "ltr"}
              style={{
                fontFamily: box.family,
                left: box.left,
                top: box.top,
                transform: `rotate(${box.angle}rad) scale(${box.scaleX},${box.scaleY})`,
              }}
            >
              {children}
            </span>
          );
        })}
      </div>
      {menu && (
        <div
          className="pdf-text-menu surface-raised"
          style={{ left: menu.left, top: menu.top }}
          role="toolbar"
          aria-label={zh ? "所选文字" : "Selected text"}
          onMouseDown={(e) => e.preventDefault()}
        >
          {menu.ai && (
            <button
              type="button"
              className="focus-ring u-interactive"
              onClick={() => {
                ask(menu.text);
                setMenu(null);
              }}
            >
              <Sparkles />
              {zh ? "询问 AI" : "Ask AI"}
            </button>
          )}
          <button
            type="button"
            className="focus-ring u-interactive"
            onClick={() => void copy(menu.text)}
          >
            <Copy />
            {zh ? "复制" : "Copy"}
          </button>
        </div>
      )}
    </>
  );
}
