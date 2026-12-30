"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Content, Overlay, Portal, Root, Title } from "@radix-ui/react-dialog";
import { isCompositionKey } from "./use-composed-input";
import {
  ChevronLeft,
  ChevronRight,
  CircleArrowDown,
  ExternalLink,
  FileText,
  Maximize2,
  Minus,
  Plus,
  RotateCw,
  Search,
  X,
} from "lucide-react";
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  RenderTask,
} from "unpdf/pdfjs";
import { PdfFind, PdfTextLayer, type PdfHits } from "./pdf-text-layer";
import { preloadDocumentBlock } from "../document-preload";
import { pdfQuote, pdfCharacterMaps } from "@/lib/pdf-text";
import { sendChatPrompt } from "../topbar/chat-bridge";
import { isPageFindKey } from "@/lib/editor-events";
import { isSafePdfUrl } from "@/lib/embeds";
import {
  isUploadedPdf,
  pdfByteLimit,
  pdfPageNumber,
  pdfViewport,
  pdfZoomLevels,
} from "@/lib/pdf-viewport";
import { Z } from "@/lib/design-tokens";
import { t } from "@/lib/i18n";

type Props = {
  url: string;
  title: string;
  locale: string;
  actions?: ReactNode;
  /** A compact attachment opens the viewer directly, without an inline PDF. */
  onDismiss?: () => void;
};

export function PdfAttachment(props: Props) {
  if (!isSafePdfUrl(props.url)) return null;
  return <DocumentPreview key={props.url} {...props} />;
}

type SourceState = PDFDocumentProxy | "loading" | "error" | "protected";

type Typeset = { document: PDFDocumentProxy; download: () => void };

/** A freshly typeset document has no file URL. Keep the attachment URL
 * allowlist unchanged and offer only a download of the in-memory bytes. */
export function TypesetDocument({
  typeset,
  locale,
  actions,
}: {
  typeset: Typeset;
  locale: string;
  actions?: ReactNode;
}) {
  return (
    <DocumentPreview
      title="LaTeX"
      locale={locale}
      url=""
      typeset={typeset}
      actions={actions}
    />
  );
}
function DocumentPreview({
  url,
  title,
  locale,
  actions,
  onDismiss,
  typeset,
}: Props & { typeset?: Typeset }) {
  const local = !!typeset || isUploadedPdf(url);
  const zh = locale.startsWith("zh");
  const container = useRef<HTMLDivElement>(null);
  const [source, setSource] = useState<SourceState>("loading");
  const modalOnly = !!onDismiss;
  const [expanded, setExpanded] = useState(modalOnly);
  const modalRef = useRef<HTMLDivElement>(null);
  const [find, setFind] = useState<string | null>(null);
  const [hits, setHits] = useState<PdfHits | null>(null);
  const closePreview = () => {
    setFind(null);
    setHits(null);
    if (onDismiss) onDismiss();
    else setExpanded(false);
  };
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(2);
  const [rotation, setRotation] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const name = title || t(locale, "pdfPreview");
  const pdf =
    typeset?.document ?? (typeof source === "string" ? undefined : source);
  const close = zh ? "退出全屏" : "Exit full screen";
  const full = zh ? "全屏" : "Full screen";

  useEffect(() => {
    const element = container.current;
    if (typeset || !local || (!element && !modalOnly)) return;
    const controller = new AbortController();
    const { signal } = controller;
    let task: PDFDocumentLoadingTask | undefined;
    // Never follow redirects or fetch remote documents from a shared page. The file
    // endpoint enforces membership and is subject to the same cap as the picker.
    const load = async () => {
      try {
        const response = await fetch(url, {
          mode: "same-origin",
          redirect: "error",
          signal,
        });
        if (
          !response.ok ||
          !/^application\/pdf(?:;|$)/i.test(
            response.headers.get("content-type") ?? "",
          ) ||
          Number(response.headers.get("content-length")) > pdfByteLimit
        )
          throw new Error();
        const data = new Uint8Array(await response.arrayBuffer());
        if (!data.length || data.length > pdfByteLimit) throw new Error();
        if (signal.aborted) return;
        const { getDocument } = await import("unpdf/pdfjs");
        if (signal.aborted) return;
        task = getDocument({
          ...pdfCharacterMaps(),
          data,
          useSystemFonts: true,
          useWasm: false,
          enableXfa: false,
          maxImageSize: 24_000_000,
          canvasMaxAreaInBytes: 32_000_000,
          isOffscreenCanvasSupported: false,
          verbosity: 0,
        });
        const document = await task.promise;
        if (!document.numPages) throw new Error();
        if (!signal.aborted) setSource(document);
      } catch (error) {
        if (signal.aborted) return;
        setSource(
          error instanceof Error && error.name === "PasswordException"
            ? "protected"
            : "error",
        );
      }
    };
    // Explicitly opening a preview must never wait behind speculative reads.
    const cancel = !modalOnly && element
      ? preloadDocumentBlock(element, load, "320px")
      : undefined;
    if (modalOnly) void load();
    return () => {
      cancel?.();
      controller.abort();
      void task?.destroy().catch(() => {});
    };
  }, [url, local, attempt, modalOnly, typeset]);

  const search = () => {
    if (!pdf) return;
    const shell = expanded ? modalRef.current : container.current;
    const input = shell?.querySelector<HTMLInputElement>(".pdf-find input");
    if (input) {
      input.focus();
      input.select();
      return;
    }
    const chosen = window.getSelection();
    const value =
      chosen?.anchorNode &&
      chosen.focusNode &&
      shell?.contains(chosen.anchorNode) &&
      shell.contains(chosen.focusNode)
        ? chosen.toString().trim().slice(0, 500)
        : "";
    setFind(value);
  };
  const closeFind = () => {
    setFind(null);
    setHits(null);
    (expanded ? modalRef.current : container.current)
      ?.querySelector<HTMLElement>(".pdf-stage")
      ?.focus({ preventScroll: true });
  };
  const onKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      !pdf ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229
    )
      return;
    if (isPageFindKey(event.nativeEvent)) {
      event.stopPropagation();
      event.preventDefault();
      search();
    } else if (event.key === "Escape" && find !== null) {
      event.stopPropagation();
      event.preventDefault();
      closeFind();
    }
  };
  const results = useCallback(
    (matches: PdfHits["matches"], current: number) => {
      setHits({ matches, current });
      if (matches[current]) setPage(Number(matches[current].blockId));
    },
    [],
  );
  const findBox = pdf && find !== null && (
    <PdfFind
      pdf={pdf}
      initial={find}
      locale={locale}
      onClose={closeFind}
      onResults={results}
    />
  );
  const ask = (text: string) => {
    const quote = pdfQuote(name, page, text, zh);
    if (expanded) closePreview();
    requestAnimationFrame(() => sendChatPrompt(quote));
  };
  const link = (download: boolean) => {
    const label = download ? (zh ? "下载" : "Download") : t(locale, "openPdf");
    return (
      <a
        href={url}
        className="focus-ring"
        aria-label={label}
        title={label}
        download={download ? name : undefined}
        rel="noreferrer noopener"
        target="_blank"
      >
        {download ? <CircleArrowDown /> : <ExternalLink />}
      </a>
    );
  };
  const button = (
    label: string,
    icon: ReactNode,
    press: () => void,
    disabled = false,
  ) => (
    <button
      type="button"
      className="focus-ring"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={press}
    >
      {icon}
    </button>
  );
  const stepPage = (by: number) => {
    if (pdf) setPage((p) => Math.min(pdf.numPages, Math.max(1, p + by)));
  };
  const stepZoom = (by: number) =>
    setZoom((z) => Math.min(pdfZoomLevels.length - 1, Math.max(0, z + by)));
  const bar = (modal: boolean) => (
    <div className="latent-pdf-bar">
      <FileText aria-hidden />
      <span className="latent-pdf-title" title={name}>
        {name}
      </span>
      {pdf && (
        <>
          {button(zh ? "在 PDF 中查找" : "Find in PDF", <Search />, search)}
          {button(
            zh ? "上一页" : "Previous page",
            <ChevronLeft />,
            () => stepPage(-1),
            page <= 1,
          )}
          <input
            className="focus-ring"
            aria-label={zh ? "页码" : "Page number"}
            key={page}
            defaultValue={page}
            inputMode="numeric"
            maxLength={7}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => {
              const next =
                pdfPageNumber(e.currentTarget.value, pdf.numPages) ?? page;
              e.currentTarget.value = String(next);
              setPage(next);
            }}
            onKeyDown={(e) => {
              if (isCompositionKey(e.nativeEvent)) return;
              if (e.key === "Escape") {
                e.preventDefault();
                e.currentTarget.value = String(page);
                e.currentTarget.blur();
              }
              if (e.key === "Enter") {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
          />
          {/* Keep live announcements implicit. Radix preserves explicit
              aria-live nodes inside the editor by marking all sibling blocks
              hidden, which ProseMirror sees as an edit and reparses. */}
          <span className="pdf-total" role="status">
            <span className="sr-only">{page} </span>/ {pdf.numPages}
          </span>
          {button(
            zh ? "下一页" : "Next page",
            <ChevronRight />,
            () => stepPage(1),
            page >= pdf.numPages,
          )}
          <i aria-hidden />
          {button(
            zh ? "缩小" : "Zoom out",
            <Minus />,
            () => stepZoom(-1),
            zoom === 0,
          )}
          {button(
            zh ? "适合页面" : "Fit page",
            Math.round(pdfZoomLevels[zoom] * 100) + "%",
            () => setZoom(2),
          )}
          {button(
            zh ? "放大" : "Zoom in",
            <Plus />,
            () => stepZoom(1),
            zoom === pdfZoomLevels.length - 1,
          )}
          {button(zh ? "顺时针旋转" : "Rotate clockwise", <RotateCw />, () =>
            setRotation((r) => (r + 90) % 360),
          )}
          <i aria-hidden />
        </>
      )}
      {typeset ? (
        button(
          zh ? "下载 PDF" : "Download PDF",
          <CircleArrowDown />,
          typeset.download,
        )
      ) : (
        <>
          {local && link(true)}
          {link(false)}
        </>
      )}
      {modal ? (
        button(close, <X />, closePreview)
      ) : (
        <>
          {pdf && button(full, <Maximize2 />, () => setExpanded(true))}
          {actions}
        </>
      )}
    </div>
  );

  const sheet = pdf && (
    <PdfSheet
      pdf={pdf}
      page={page}
      zoom={pdfZoomLevels[zoom]}
      rotation={rotation}
      title={name}
      zh={zh}
      stepPage={stepPage}
      stepZoom={stepZoom}
      ask={ask}
      hits={hits}
    />
  );
  const status = (
    <div
      className="pdf-status"
      data-loading={source === "loading" || undefined}
      role="status"
    >
      {source === "loading"
        ? zh
          ? "正在打开 PDF…"
          : "Opening PDF…"
        : source === "protected"
          ? zh
            ? "请打开原文件并输入密码"
            : "Open the original to enter its password"
          : zh
            ? "无法预览这份文件。可打开或下载原文件。"
            : "Preview unavailable. Open or download the original."}
      {source === "error" && (
        <button
          type="button"
          onClick={() => {
            setSource("loading");
            setAttempt((n) => n + 1);
          }}
        >
          {zh ? "重试" : "Retry"}
        </button>
      )}
    </div>
  );
  const modal = (
    <Root
      open={expanded}
      onOpenChange={(open) => {
        if (!open) closePreview();
      }}
    >
      <Portal>
        <Overlay className="media-shade" style={{ zIndex: Z.modal + 8 }} />
        <Content
          ref={modalRef}
          data-searchable={!!pdf || undefined}
          onKeyDownCapture={onKey}
          onEscapeKeyDown={(e) => {
            if (
              e.isComposing ||
              e.keyCode === 229 ||
              find !== null ||
              e.target instanceof HTMLInputElement
            )
              e.preventDefault();
          }}
          className="latent-pdf-shell pdf-modal"
          data-latex-preview={typeset ? true : undefined}
          style={{ zIndex: Z.modal + 9 }}
          aria-describedby={undefined}
          onKeyDown={(event) => event.stopPropagation()}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            // The first render may still be waiting for the bytes or worker.
            // Keep Escape in this dialog even before the canvas mounts.
            const content = event.target as HTMLElement;
            (content.querySelector<HTMLElement>(".pdf-stage") ?? content).focus(
              {
                preventScroll: true,
              },
            );
          }}
        >
          <Title className="sr-only">{name}</Title>
          {bar(true)}
          {findBox}
          {sheet || status}
        </Content>
      </Portal>
    </Root>
  );
  if (modalOnly) return modal;
  return (
    <div
      className="latent-pdf-shell"
      ref={container}
      data-searchable={!!pdf || undefined}
      onKeyDownCapture={onKey}
      contentEditable={false}
      onKeyDown={(e) => {
        // Leave Escape and focus cycling to the surrounding source editor.
        if (
          typeset &&
          (e.key === "Escape" || e.key === "Tab") &&
          e.currentTarget.closest(".tex-popover")
        )
          return;
        e.stopPropagation();
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {bar(false)}
      {!expanded && findBox}
      {local &&
        (pdf && expanded ? <div className="pdf-stage" /> : sheet || status)}
      {modal}
    </div>
  );
}

function PdfSheet({
  pdf,
  page,
  zoom,
  rotation,
  title,
  zh,
  stepPage,
  stepZoom,
  ask,
  hits,
}: {
  ask: (selection: string) => void;
  hits: PdfHits | null;
  pdf: PDFDocumentProxy;
  page: number;
  zoom: number;
  rotation: number;
  title: string;
  zh: boolean;
  stepPage: (by: number) => void;
  stepZoom: (by: number) => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [painted, setPainted] = useState<{
    page: number;
    view: number[];
  } | null>(null);
  const label = zh ? `${title}，第 ${page} 页` : `${title}, page ${page}`;
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setSize({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = stage.current;
    if (element) element.scrollTo(0, 0);
    setPainted(null);
    setError(false);
  }, [pdf, page]);
  useEffect(() => {
    const target = canvas.current;
    if (!target || !size.width || !size.height) return;
    let active = true;
    let render: RenderTask | undefined;
    const paint = async () => {
      try {
        const pdfPage = await pdf.getPage(page);
        if (!active) return;
        const turn = (pdfPage.rotate + rotation) % 360;
        const base = pdfPage.getViewport({ scale: 1, rotation: turn });
        const box = pdfViewport(base, size, zoom, window.devicePixelRatio || 1);
        if (!box) throw new Error();
        const viewport = pdfPage.getViewport({
          scale: box.rasterScale,
          rotation: turn,
        });
        // Paint off-screen. Repeated zooms and page turns should never share a
        // canvas with a cancelled render or flash an empty white rectangle.
        const buffer = document.createElement("canvas");
        buffer.width = box.canvasWidth;
        buffer.height = box.canvasHeight;
        render = pdfPage.render({ canvas: buffer, viewport });
        await render.promise;
        if (!active) return;
        target.width = buffer.width;
        target.height = buffer.height;
        target.style.width = box.width + "px";
        target.style.height = box.height + "px";
        const context = target.getContext("2d");
        if (!context) throw new Error();
        context.drawImage(buffer, 0, 0);
        buffer.width = 0;
        setError(false);
        target.hidden = false;
        const view = pdfPage.getViewport({
          scale: box.width / base.width,
          rotation: turn,
        }).transform;
        setPainted({ page, view });
      } catch {
        if (active) setError(true);
      }
    };
    void paint();
    return () => {
      active = false;
      render?.cancel();
    };
  }, [pdf, page, zoom, size, rotation]);
  useEffect(() => {
    return () => {
      void pdf
        .getPage(page)
        .then((p) => p.cleanup())
        .catch(() => {});
    };
  }, [pdf, page]);
  return (
    <div
      className="pdf-stage focus-ring"
      ref={stage}
      tabIndex={0}
      role="region"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.altKey || e.metaKey || e.ctrlKey || isCompositionKey(e.nativeEvent))
          return;
        if (["ArrowRight", "PageDown"].includes(e.key)) stepPage(1);
        else if (["ArrowLeft", "PageUp"].includes(e.key)) stepPage(-1);
        else if (e.key === "+" || e.key === "=") stepZoom(1);
        else if (e.key === "-") stepZoom(-1);
        else return;
        e.preventDefault();
      }}
    >
      <div className="pdf-paper">
        <canvas
          ref={canvas}
          role="img"
          aria-label={label}
          hidden={error || !size.width}
        />
        {painted?.page === page && !error && (
          <PdfTextLayer
            key={page}
            pdf={pdf}
            page={page}
            view={painted.view}
            hits={hits}
            zh={zh}
            ask={ask}
          />
        )}
      </div>
      {error && (
        <span className="pdf-status" role="status">
          {zh ? "无法显示这一页" : "Unable to display this page"}
        </span>
      )}
    </div>
  );
}
