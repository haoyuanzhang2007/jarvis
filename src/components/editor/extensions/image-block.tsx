"use client";

import { useEffect, useRef, useState } from "react";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import Image, { type ImageOptions } from "@tiptap/extension-image";
import { Download, File as FileIcon } from "lucide-react";
import { fileNameOf, mediaKindAttr, mediaKindOf } from "@/lib/media-kind";
export { fileNameOf, mediaKindAttr, mediaKindOf, type MediaKind } from "@/lib/media-kind";
import { MediaControls } from "../media-controls";
import { MediaViewer } from "../media-viewer";
import { ComposedInput, isCompositionKey } from "../use-composed-input";
import {
  PREVIEW_IMAGE,
  requestMediaReplacement,
  type AttachmentKind,
  type MediaRequest,
} from "../media-insert";
import { cropStyles, parseCrop, readCrop } from "@/lib/media-crop";
import { cn } from "@/lib/utils";
import { alignOf, alignStyle, MIN_IMAGE_WIDTH_PERCENT } from "@/lib/media";
import {
  aspectRatio,
  clampSize,
  fitContain,
  percentToPx,
  resizeByWidth,
  type Size,
} from "@/lib/image-dimensions";
import { t } from "@/lib/i18n";
import { sanitizeHref } from "@/lib/validation";
import { COMMENT_EVENT, type CommentRequest } from "@/lib/editor-events";

/**
 * Notion-style image block.
 *
 * Extends the stock TipTap image node so `setImage()` commands, existing
 * stored documents (type "image") and HTML parsing keep working unchanged.
 * Adds what the stock node lacks: a caption line under the picture, an
 * alt-text editor (accessibility - the upload path only sets alt from the
 * filename), drag-to-resize (percent width stored on the node) and the
 * left/center/right alignment controls.
 *
 * Width is stored as a percent of the block (`width` attr, serialised as
 * `data-width`) so it survives responsive layouts; alignment is stored as
 * `align` (`data-align`). The resize-handle arithmetic is pixel geometry from
 * `src/lib/image-dimensions.ts` (ratio-preserving, clamped), rounded back to a
 * percent for the attribute.
 */
/** Image options plus the locale threaded from `page-editor.tsx`. */
type ImageBlockOptions = ImageOptions & {
  locale: string;
  request?: (slot: MediaRequest) => void;
};

export const ImageBlock = Image.extend<ImageBlockOptions>({
  addOptions() {
    return {
      ...this.parent?.(),
      locale: "en",
    } as ImageBlockOptions;
  },

  addAttributes() {
    return {
      ...this.parent?.(),
      crop: {
        default: null,
        parseHTML: (element) => parseCrop(element.getAttribute("data-crop")),
        renderHTML: (attrs) => {
          const crop = readCrop(attrs.crop);
          return crop ? { "data-crop": JSON.stringify(crop) } : {};
        },
      },
      caption: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-caption") ?? "",
      },
      width: {
        // Percent of the content width; null = natural size.
        default: null,
        parseHTML: (element) => {
          const raw = element.getAttribute("data-width");
          if (raw === null) return null;
          const value = Number(raw);
          return Number.isFinite(value) ? value : null;
        },
      },
      align: {
        default: "left",
        parseHTML: (element) => alignOf(element.getAttribute("data-align")),
      },
      // Which element the node view renders (image/video/audio/file). Absent
      // means "infer from the src", preserving stock image documents.
      mediaType: {
        default: null,
        parseHTML: (element) =>
          mediaKindAttr(element.getAttribute("data-media-type")),
      },
    };
  },

  renderHTML({ HTMLAttributes }) {
    const { caption, width, align, mediaType, ...rest } =
      HTMLAttributes as Record<string, unknown>;
    const kind = mediaKindAttr(mediaType);
    return [
      "img",
      {
        ...rest,
        ...(caption ? { "data-caption": String(caption) } : {}),
        ...(typeof width === "number" ? { "data-width": String(width) } : {}),
        ...(align ? { "data-align": String(align) } : {}),
        ...(kind ? { "data-media-type": kind } : {}),
      },
    ];
  },

  addNodeView() {
    const { locale, request } = this.options;
    return ReactNodeViewRenderer((props: NodeViewProps) => (
      <ImageView {...props} locale={locale} request={request} />
    ));
  },
});

type DragState = {
  handle: HTMLElement;
  pointerId: number;
  startX: number;
  factor: number;
  startPercent: number;
  containerWidth: number;
  /** Natural pixel box of the picture, captured when the drag begins. */
  intrinsic: Size;
};

/** The width window the block has always resized inside, as a percent. */
const MAX_IMAGE_WIDTH_PERCENT = 100;

/** Round a width into the block's `[MIN, MAX]` percent window, fail-safe. */
function clampImageWidthPercent(percent: number): number {
  if (!Number.isFinite(percent)) return MIN_IMAGE_WIDTH_PERCENT;
  return Math.min(
    MAX_IMAGE_WIDTH_PERCENT,
    Math.max(MIN_IMAGE_WIDTH_PERCENT, Math.round(percent)),
  );
}

/**
 * One resize-drag step, driven by `src/lib/image-dimensions.ts`. The stored
 * `width` is a percent, but the drag itself is pixel geometry: the starting
 * width becomes pixels (`percentToPx`), follows the pointer, is re-derived
 * from the picture's intrinsic ratio (`resizeByWidth`, guarded by
 * `aspectRatio`) and clamped inside the content column (`clampSize`) — the
 * percent that survives is what the node persists. A picture whose intrinsic
 * size is unknown (`aspectRatio === 0`) keeps the legacy pointer-percent maths
 * so a drag never collapses it.
 */
function dragResizePercent(input: {
  intrinsic: Size;
  startPercent: number;
  deltaX: number;
  containerWidth: number;
}): number {
  const { intrinsic, startPercent, deltaX, containerWidth } = input;
  if (aspectRatio(intrinsic) <= 0 || containerWidth <= 0) {
    const travel = containerWidth > 0 ? (deltaX / containerWidth) * 100 : 0;
    return clampImageWidthPercent(startPercent + travel);
  }
  const targetPx = percentToPx(startPercent, containerWidth) + deltaX;
  const bounded = clampSize(resizeByWidth(intrinsic, targetPx), {
    maxW: containerWidth,
  });
  return clampImageWidthPercent((bounded.w / containerWidth) * 100);
}

// A document with hundreds of attachments needs a single resize delivery.
// Classify the controls from the supplied rect, without reading layout.
let mediaSizes: ResizeObserver | undefined;
function watchMediaSize(element: HTMLElement) {
  mediaSizes ??= new ResizeObserver(entries => {
    for (const { target, contentRect: { width, height } } of entries) {
      target.toggleAttribute("data-small-media", width < 164 || height < 68);
      target.toggleAttribute("data-tiny-media", width < 66);
      target.toggleAttribute("data-side-tools", width < 164 && height >= 32);
    }
  });
  mediaSizes.observe(element);
  return () => mediaSizes?.unobserve(element);
}

/**
 * The node view of the media block. Exported so the rendered markup (the
 * media "file" link in particular) can be asserted without a DOM.
 */
export function ImageView({
  node,
  updateAttributes,
  editor,
  selected,
  locale,
  deleteNode,
  getPos,
  request,
}: NodeViewProps & { locale: string; request?: (slot: MediaRequest) => void }) {
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const figureRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const element=figureRef.current;
    if(!element||typeof ResizeObserver==="undefined")return;
    return watchMediaSize(element);
  },[]);
  const captionRef = useRef<HTMLInputElement>(null);
  const [captionOpen, setCaptionOpen] = useState(false);
  const [viewer, setViewer] = useState<"preview" | "crop" | null>(null);
  const [broken, setBroken] = useState<string>();
  const editable = editor.isEditable;
  // Imported photos have an anchor of their own. Leave all other images
  // under the editor's normal block and margin controls.
  const pos = node.attrs.id && getPos?.();
  const at = typeof pos === "number" && pos <= editor.state.doc.content.size
    ? editor.state.doc.resolve(pos) : null;
  const photoId = at?.parent.type.name === "xPost" && at.node(1).type.name === "xPost"
    ? node.attrs.id : undefined;
  const comment = () => {
    const pageId = editor.view.dom.closest<HTMLElement>("[data-editor-page]")?.dataset.editorPage;
    if (!pageId || !photoId) return;
    const detail: CommentRequest = {
      pageId, blockId: photoId, spans: [],
      bounds: () => figureRef.current?.getBoundingClientRect() ?? null,
    };
    window.dispatchEvent(new CustomEvent(COMMENT_EVENT, { detail }));
  };
  const attrs = node.attrs as {
    src: string;
    alt: string | null;
    title: string | null;
    caption: string;
    width: number | null;
    align: unknown;
    mediaType: unknown;
  };
  const caption = String(attrs.caption ?? "");
  useEffect(() => {
    if (captionOpen) captionRef.current?.focus();
  }, [captionOpen]);
  const editCaption = () => {
    setCaptionOpen(true);
    captionRef.current?.focus();
  };
  const alt = String(attrs.alt ?? "");
  const crop = readCrop(node.attrs.crop);
  const styles = crop ? cropStyles(crop) : undefined;
  const align = alignOf(attrs.align);
  const width =
    dragWidth ?? (typeof attrs.width === "number" ? attrs.width : null);
  const kind = mediaKindOf(String(attrs.src ?? ""), attrs.mediaType);
  // A stored `src` is user-controlled and the media "file" block renders it
  // as an anchor href, so it must pass the shared href allowlist first. A
  // `javascript:` URL is dropped instead of becoming a clickable link.
  const href = sanitizeHref(attrs.src);
  const fileHref = kind === "file" ? href : null;
  const [natural, setNatural] = useState(0);
  const replace = request
    ? () => {
        const kinds: Record<string, AttachmentKind> = {
          image: "Image",
          file: "File",
          video: "Video",
          audio: "Audio",
        };
        requestMediaReplacement(
          editor,
          getPos,
          node,
          kinds[kind] ?? "File",
          request,
        );
      }
    : undefined;
  useEffect(() => {
    const figure = figureRef.current;
    if (!figure || kind !== "image") return;
    const preview = () => setViewer("preview");
    figure.addEventListener(PREVIEW_IMAGE, preview);
    return () => figure.removeEventListener(PREVIEW_IMAGE, preview);
  }, [kind]);
  useEffect(() => {
    if (!selected || kind !== "image" || viewer) return;
    const target = editor.view.dom;
    const key = (e: KeyboardEvent) => {
      if (
        e.code !== "Space" ||
        e.isComposing ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLButtonElement
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      setViewer("preview");
    };
    target.addEventListener("keydown", key, true);
    return () => target.removeEventListener("keydown", key, true);
  }, [editor, kind, selected, viewer]);
  const intrinsicWidth = natural || crop?.natural || 0;
  const dragging = dragWidth !== null;
  useEffect(() => {
    if (!dragging) return;
    const cancel = () => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      setDragWidth(null);
      if (drag.handle.hasPointerCapture(drag.pointerId)) {
        drag.handle.releasePointerCapture(drag.pointerId);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", cancel);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", cancel);
    };
  }, [dragging]);
  const failed = broken === attrs.src;
  const picture = (
    // eslint-disable-next-line @next/next/no-img-element -- user media, sized by the block
    <img
      ref={imgRef}
      src={attrs.src}
      decoding="async"
      referrerPolicy="no-referrer"
      alt={alt}
      title={attrs.title ?? undefined}
      className="latent-image"
      draggable={false}
      style={styles?.image}
      onError={() => setBroken(attrs.src)}
      onLoad={crop ? (e) => setNatural(e.currentTarget.naturalWidth) : undefined}
      onDoubleClick={() => setViewer("preview")}
    />
  );

  /** The decoded picture size, or a zero box while it has not loaded. */
  const intrinsicSize = (): Size => {
    const img = imgRef.current;
    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
      return { w: img.naturalWidth, h: img.naturalHeight };
    }
    return { w: 0, h: 0 };
  };

  const beginResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!editable || dragRef.current || event.button !== 0) return;
    const handle = event.currentTarget;
    const figure = handle.closest("[data-image-figure]") as HTMLElement | null;
    const wrapper = handle.closest("[data-image-block]") as HTMLElement | null;
    if (!figure || !wrapper) return;
    event.preventDefault();
    const containerWidth = wrapper.getBoundingClientRect().width;
    const figureWidth = figure.getBoundingClientRect().width;
    const intrinsic = intrinsicSize();
    // A fresh image renders at its natural size, capped to the column
    // (`fitContain`); a stored width wins. `figureWidth` is the fallback when
    // the picture has not decoded yet.
    const natural = fitContain(intrinsic, {
      w: containerWidth,
      h: intrinsic.h,
    });
    const startWidth = crop || natural.w === 0 ? figureWidth : natural.w;
    const startPercent =
      width ?? (containerWidth > 0 ? (startWidth / containerWidth) * 100 : 100);
    const factor =
      (event.currentTarget.dataset.edge === "left" ? -1 : 1) *
      (align === "center" ? 2 : 1);
    dragRef.current = {
      handle,
      pointerId: event.pointerId,
      startX: event.clientX,
      startPercent,
      containerWidth,
      intrinsic,
      factor,
    };
    event.stopPropagation();
    handle.setPointerCapture(event.pointerId);
    setDragWidth(
      dragResizePercent({ intrinsic, startPercent, deltaX: 0, containerWidth }),
    );
  };

  const moveResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    setDragWidth(
      dragResizePercent({
        intrinsic: state.intrinsic,
        startPercent: state.startPercent,
        deltaX: (event.clientX - state.startX) * state.factor,
        containerWidth: state.containerWidth,
      }),
    );
  };

  const endResize = (
    event: React.PointerEvent<HTMLDivElement>,
    commit: boolean,
  ) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragWidth(null);
    if (commit) {
      const next = dragResizePercent({
        intrinsic: state.intrinsic,
        startPercent: state.startPercent,
        deltaX: (event.clientX - state.startX) * state.factor,
        containerWidth: state.containerWidth,
      });
      updateAttributes({ width: next });
    }
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* pointer already released */
    }
  };

  return (
    <NodeViewWrapper
      className={cn("latent-image-block", selected && "is-selected")}
      data-image-block=""
      data-block-id={photoId}
      data-media-kind={kind}
      data-broken={failed || undefined}
      data-width={width === null ? "" : `${width}%`}
      data-align={align}
    >
      <div
        ref={figureRef}
        className="latent-image-figure"
        data-image-figure=""
        style={{
          width:
            width === null
              ? crop && intrinsicWidth
                ? intrinsicWidth * crop.w
                : "fit-content"
              : `${width}%`,
          ...alignStyle(align),
        }}
      >
        {kind === "image" &&
          (styles ? (
            <div className="media-mask" style={styles.frame}>
              {picture}
            </div>
          ) : (
            picture
          ))}
        {kind === "image" && failed && (
          <button
            type="button"
            className="media-failed focus-ring"
            onClick={replace}
            disabled={!editable || !replace}
          >
            {locale.startsWith("zh") ? "无法加载图片" : "Image unavailable"}
          </button>
        )}
        {kind === "image" && alt && !failed && (
          <span className="media-alt-badge" contentEditable={false} title={alt}>
            ALT
          </span>
        )}
        {kind === "video" && (
          <video
            src={attrs.src}
            onError={() => setBroken(attrs.src)}
            controls
            preload="metadata"
            className="latent-media-video block max-w-full rounded-md"
            data-testid="media-video"
            aria-label={attrs.alt ?? undefined}
            title={attrs.title ?? undefined}
          />
        )}
        {kind === "audio" && (
          <audio
            src={attrs.src}
            onError={() => setBroken(attrs.src)}
            controls
            preload="metadata"
            className="latent-media-audio block w-full max-w-full"
            data-testid="media-audio"
            aria-label={attrs.alt ?? undefined}
            title={attrs.title ?? undefined}
          />
        )}
        {kind === "file" && fileHref !== null && (
          <a
            className="latent-media-file inline-flex max-w-full items-center gap-2 rounded-control border border-[var(--border)] px-3 py-2 text-sm text-[var(--fg)] hover:bg-[var(--hover)]"
            data-testid="media-file"
            href={fileHref}
            download={attrs.alt ?? attrs.title ?? undefined}
            target="_blank"
            rel="noreferrer noopener"
            contentEditable={false}
          >
            <FileIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="latent-media-file-name truncate">
              {attrs.alt ?? attrs.title ?? fileNameOf(String(attrs.src ?? ""))}
            </span>
            <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </a>
        )}
        {failed && href && (kind === "audio" || kind === "video") && (
          <a
            href={href}
            className="media-failed"
            target="_blank"
            rel="noopener noreferrer"
          >
            {locale.startsWith("zh")
              ? "无法预览，打开原始文件"
              : "Preview unavailable. Open original"}
          </a>
        )}
        {(kind === "image" || kind === "video") &&
          editable &&
          !failed &&
          (["left", "right"] as const).map((edge) => (
            <div
              key={edge}
              data-edge={edge}
              className="latent-image-resize u-no-transition"
              data-testid={
                edge === "right" ? "image-resize-handle" : "image-resize-left"
              }
              aria-label={t(locale, "imageResizeAria")}
              role="slider"
              tabIndex={0}
              aria-valuemin={MIN_IMAGE_WIDTH_PERCENT}
              aria-valuemax={100}
              aria-valuenow={width ?? 100}
              contentEditable={false}
              onKeyDown={(event) => {
                if (
                  !["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                    event.key,
                  )
                )
                  return;
                event.preventDefault();
                event.stopPropagation();
                const step = event.shiftKey ? 10 : 1;
                const el = event.currentTarget;
                const size =
                  ((el.parentElement?.clientWidth ?? 0) /
                    Math.max(
                      1,
                      el.parentElement?.parentElement?.clientWidth ?? 1,
                    )) *
                  100;
                const change =
                  (event.key === "ArrowRight" ? 1 : -1) *
                  (edge === "left" ? -1 : 1);
                updateAttributes({
                  width:
                    event.key === "Home"
                      ? MIN_IMAGE_WIDTH_PERCENT
                      : event.key === "End"
                        ? 100
                        : clampImageWidthPercent(
                            (width ?? size) + change * step,
                          ),
                });
              }}
              onPointerDown={beginResize}
              onPointerMove={moveResize}
              onPointerUp={(event) => endResize(event, true)}
              onPointerCancel={(event) => endResize(event, false)}
              onLostPointerCapture={(event) => endResize(event, false)}
              onDoubleClick={() => updateAttributes({ width: null })}
            />
          ))}
        {editable && (
          <MediaControls
            kind={kind}
            comment={photoId && kind === "image" ? comment : undefined}
            locale={locale}
            align={align}
            wide={width === 100}
            alt={alt}
            href={href}
            fileName={fileNameOf(String(attrs.src ?? ""))}
            setAlign={(value) => updateAttributes({ align: value })}
            setAlt={(value) => updateAttributes({ alt: value })}
            editCaption={editCaption}
            show={setViewer}
            replace={replace}
            remove={deleteNode}
          />
        )}
      </div>
      {editable && (captionOpen || caption) ? (
        <div className="latent-image-meta" contentEditable={false}>
          <ComposedInput
            ref={captionRef}
            className="latent-image-caption"
            value={caption}
            placeholder={t(locale, "imageCaptionPlaceholder")}
            aria-label={t(locale, "imageCaptionAria")}
            onFocus={() => setCaptionOpen(true)}
            onCommit={(value) => updateAttributes({ caption: value })}
            onBlur={() => setCaptionOpen(false)}
            onKeyDown={(event) => {
              if (
                !isCompositionKey(event.nativeEvent) &&
                ["Enter", "Escape"].includes(event.key)
              ) {
                event.preventDefault();
                event.stopPropagation();
                event.currentTarget.blur();
              }
            }}
          />
        </div>
      ) : (
        !editable &&
        caption.trim() !== "" && (
          <p className="latent-image-caption-view" contentEditable={false}>
            {caption}
          </p>
        )
      )}
      {viewer && (
        <MediaViewer
          src={attrs.src}
          alt={alt}
          locale={locale}
          original={crop}
          save={
            viewer === "crop" && editable
              ? (value) => updateAttributes({ crop: value })
              : undefined
          }
          onClose={() => setViewer(null)}
          returnFocus={editable ? () => {
            if (!editor.isDestroyed && editor.view.dom.isConnected) editor.view.focus();
          } : undefined}
        />
      )}
    </NodeViewWrapper>
  );
}
