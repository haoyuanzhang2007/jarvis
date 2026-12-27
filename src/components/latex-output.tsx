"use client";

import { memo, useEffect, useRef, useState } from "react";
import { CodeXml, LoaderCircle, RefreshCw } from "lucide-react";
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  RenderTask,
} from "unpdf/pdfjs";
import {
  checkTexSource,
  fullDocument,
  MAX_TEX_PDF,
  texMessage,
  type TexIssue,
  type TexKind,
} from "@/lib/full-latex";
import { downloadLatex } from "@/lib/latex-download";
import { TypesetDocument } from "./editor/pdf-attachment";

type Props = {
  source: string;
  kind: TexKind;
  locale?: string;
  editing?: boolean;
  compact?: boolean;
  onReady?: (source: string) => void;
  onEdit?: () => void;
  action?: React.ReactNode;
};
type Pdf = { document: PDFDocumentProxy; download: () => void };
type State = { source: string; pdf?: Pdf; issue?: TexIssue };

function FormulaSheet({
  pdf,
  inline,
  source,
  fail,
}: {
  pdf: PDFDocumentProxy;
  inline: boolean;
  source: string;
  fail: () => void;
}) {
  const drawing = useRef<HTMLCanvasElement>(null);
  const onFailure = useRef(fail);
  useEffect(() => {
    onFailure.current = fail;
  }, [fail]);
  useEffect(() => {
    const canvas = drawing.current;
    if (!canvas) return;
    let alive = true;
    let task: RenderTask | undefined;
    const paint = async () => {
      const page = await pdf.getPage(1);
      if (!alive) return;
      const { width, height } = page.getViewport({ scale: 1 });
      if (!(width > 0 && height > 0 && Number.isFinite(width + height)))
        throw new Error();
      const scale = Math.min(
        4,
        8192 / Math.max(width, height),
        Math.sqrt(6_000_000 / (width * height)),
      );
      const viewport = page.getViewport({ scale });
      const buffer = document.createElement("canvas");
      buffer.width = Math.max(1, Math.ceil(viewport.width));
      buffer.height = Math.max(1, Math.ceil(viewport.height));
      // A fragment sits directly on the note or chat surface. Leave
      // unpainted paper transparent, including on tinted or dark pages.
      // Initialize first. On Chromium the renderer otherwise requests an
      // opaque context, losing the alpha channel even for transparent ink.
      if (!buffer.getContext("2d", { alpha: true })) throw new Error();
      task = page.render({ canvas: buffer, viewport, background: "transparent" });
      await task.promise;
      if (!alive) return;
      canvas.width = buffer.width;
      canvas.height = buffer.height;
      // 12 TeX points correspond to a 1.21em KaTeX glyph at default size.
      canvas.style.width = Math.min(150, (width * 1.21) / 12) + "em";
      const context = canvas.getContext("2d");
      if (!context) throw new Error();
      context.drawImage(buffer, 0, 0);
      buffer.width = 0;
    };
    void paint().catch(() => {
      if (alive) onFailure.current();
    });
    return () => {
      alive = false;
      task?.cancel();
    };
  }, [pdf]);
  return (
    <span className="tex-sheet" data-inline={inline || undefined}>
      <canvas
        ref={drawing}
        width={1}
        height={1}
        role="math"
        aria-label={source}
      >
        {source}
      </canvas>
    </span>
  );
}

/** No source in the URL, no navigation to a PDF and no executing links or
 * scripts from a PDF. The only displayed content is PDF.js canvas output. */
export const LatexOutput = memo(function LatexOutput({
  source,
  kind,
  locale,
  editing = false,
  compact = false,
  onReady,
  onEdit,
  action,
}: Props) {
  const [state, receive] = useState<State>();
  const [attempt, retry] = useState(0);
  const el = useRef<HTMLSpanElement>(null);
  const callback = useRef(onReady);
  useEffect(() => {
    callback.current = onReady;
  }, [onReady]);
  const zh = (
    locale ??
    (typeof document === "undefined" ? "en" : document.documentElement.lang)
  ).startsWith("zh");
  const invalid = checkTexSource(source);
  const article = fullDocument(source) && kind === "block" && !compact;
  useEffect(() => {
    const host = el.current;
    if (!host || invalid || !source.trim()) return;
    const controller = new AbortController();
    const { signal } = controller;
    let task: PDFDocumentLoadingTask | undefined;
    let timer = 0;
    async function load() {
      try {
        const response = await fetch("/api/latex", {
          method: "POST",
          mode: "same-origin",
          redirect: "error",
          cache: "no-store",
          headers: {
            "Content-Type": "application/json",
            "X-Latent-LaTeX": "compile",
          },
          body: JSON.stringify({ kind, source }),
          signal,
        });
        if (!response.ok) {
          const failure = await response.json().catch(() => null);
          const issue: TexIssue =
            response.status === 429
              ? { issue: "busy" }
              : failure?.issue
                ? failure
                : { issue: "unavailable" };
          if (!signal.aborted) receive({ source, issue });
          return;
        }
        if (
          response.headers.get("Content-Type")?.split(";")[0] !==
            "application/pdf" ||
          Number(response.headers.get("Content-Length")) > MAX_TEX_PDF
        )
          throw new Error();
        const bytes = await response.arrayBuffer();
        if (
          !bytes.byteLength ||
          bytes.byteLength > MAX_TEX_PDF ||
          signal.aborted
        )
          return;
        const { getDocument } = await import("unpdf/pdfjs");
        if (signal.aborted) return;
        const pdfBlob = new Blob([bytes], { type: "application/pdf" });
        task = getDocument({
          data: new Uint8Array(bytes),
          useSystemFonts: true,
          useWasm: false,
          enableXfa: false,
          maxImageSize: 24_000_000,
          canvasMaxAreaInBytes: 32_000_000,
          isOffscreenCanvasSupported: false,
          verbosity: 0,
        });
        const doc = await task.promise;
        if (!doc.numPages) throw new Error();
        if (signal.aborted) return;
        const download = () => void downloadLatex(source, kind, zh, pdfBlob);
        receive({ source, pdf: { document: doc, download } });
        callback.current?.(source);
      } catch {
        if (!signal.aborted)
          receive({
            source,
            issue: { issue: task ? "preview" : "unavailable" },
          });
      }
    }
    // Compile visible notes only. The draft waits for a typing pause.
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        void load();
      },
      { rootMargin: "260px" },
    );
    if (editing) timer = window.setTimeout(() => void load(), 480);
    else observer.observe(host);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      controller.abort();
      void task?.destroy().catch(() => {});
    };
  }, [source, kind, attempt, invalid, editing, zh]);
  const latest = state?.source === source ? state : undefined;
  const issue: TexIssue | undefined = invalid
    ? { issue: invalid }
    : latest?.issue;
  const pdf = latest?.pdf;
  const edit = onEdit ? (
    <button
      type="button"
      className="focus-ring"
      aria-label={zh ? "编辑 LaTeX 源码" : "Edit LaTeX source"}
      onClick={onEdit}
    >
      <CodeXml />
    </button>
  ) : null;
  const fail = () => receive({ source, issue: { issue: "preview" } });
  const Host = article ? "div" : "span";
  return (
    <Host
      ref={el as React.RefObject<HTMLDivElement | null>}
      data-tex-output
      data-kind={kind}
      data-article={article || undefined}
      data-status={issue ? "error" : pdf ? "ready" : "pending"}
      contentEditable={false}
    >
      {issue ? (
        <span className="tex-error" role="alert">
          {!editing && <code>{source}</code>}
          <span>{texMessage(issue, zh)}</span>
          <button
            type="button"
            className="focus-ring"
            title={zh ? "重试" : "Retry"}
            aria-label={zh ? "重试" : "Retry"}
            onClick={() => {
              receive(undefined);
              retry((n) => n + 1);
            }}
          >
            <RefreshCw />
          </button>
        </span>
      ) : !pdf ? (
        <span className="tex-pending" role="status">
          <LoaderCircle className="animate-spin" />
          {zh ? "正在本机排版…" : "Typesetting locally…"}
        </span>
      ) : article ? (
        <TypesetDocument
          typeset={pdf}
          locale={zh ? "zh" : "en"}
          actions={action ?? edit}
        />
      ) : (
        <FormulaSheet
          pdf={pdf.document}
          source={source}
          inline={kind === "inline"}
          fail={fail}
        />
      )}
    </Host>
  );
});
