"use client";

import { useRef, useState, type PointerEvent } from "react";
import { Portal, Root, Overlay, Content, Title } from "@radix-ui/react-dialog";
import {
  Circle,
  ExternalLink,
  Minus,
  Plus,
  RotateCcw,
  Square,
  RectangleHorizontal,
  X,
} from "lucide-react";
import {
  frameCrop,
  hasCrop,
  moveCrop,
  originalCrop,
  readCrop,
  type Crop,
  type Handle,
  type Mask,
} from "@/lib/media-crop";
import { t } from "@/lib/i18n";
import { Z } from "@/lib/design-tokens";
import { sanitizeHref } from "@/lib/validation";

type Props = {
  src: string;
  alt: string;
  locale: string;
  onClose: () => void;
  returnFocus?: () => void;
  original: Crop | null;
  save?: (value: Crop | null) => void;
};
const corners = ["nw", "ne", "sw", "se"] as const;
const masks: [Mask, typeof Square, string, string][] = [
  ["rect", Square, "Rectangle", "矩形"],
  ["round", RectangleHorizontal, "Rounded corners", "圆角"],
  ["circle", Circle, "Circle", "圆形"],
];
const ratios = [
  [1, "1:1"],
  [4 / 3, "4:3"],
  [16 / 9, "16:9"],
  [3 / 4, "3:4"],
] as const;

export function MediaViewer({
  src,
  alt,
  locale,
  onClose,
  returnFocus,
  original,
  save,
}: Props) {
  const zh = locale.startsWith("zh");
  const [zoom, setZoom] = useState(1);
  const root = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const ratio = size.height ? size.width / size.height : 1;
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [drag, setDrag] = useState(false);
  const origin = useRef<{
    x: number;
    y: number;
    offset: typeof offset;
    handle: Handle;
    crop: Crop;
  } | null>(null);
  const [draft, setDraft] = useState<Crop | null>(original);
  const [preset, setPreset] = useState<number>();
  const crop = draft ?? originalCrop(ratio);
  const href = sanitizeHref(src);
  const title = save
    ? zh
      ? "裁剪图片"
      : "Crop image"
    : alt || (zh ? "全屏" : "Full screen");
  const zoomTo = (delta: number) => {
    setZoom((value) => Math.min(Math.max(1, value + delta), 6));
    if (delta < 0 && zoom + delta <= 1) setOffset({ x: 0, y: 0 });
  };
  const fit = () => {
    setOffset({ x: 0, y: 0 });
    setZoom(1);
  };
  const reset = () => {
    setDraft(null);
    setPreset(undefined);
  };
  const commit = () => {
    if (!save || !size.width) return;
    const valid = readCrop({...crop, natural:size.width, ratio});
    save(valid && hasCrop(valid) ? valid : null);
    onClose();
  };
  const move = (dx: number, dy: number, value = offset) => {
    const rect = root.current?.getBoundingClientRect();
    if (!rect) return;
    const x = (rect.width * (zoom - 1)) / 2,
      y = (rect.height * (zoom - 1)) / 2;
    setOffset({
      x: Math.max(-x, Math.min(x, value.x + dx)),
      y: Math.max(-y, Math.min(y, value.y + dy)),
    });
  };
  const start = (event: PointerEvent<HTMLElement>, handle: Handle) => {
    if (event.button !== 0 || !size.width) return;
    event.preventDefault();
    event.stopPropagation();
    origin.current = {
      x: event.clientX,
      y: event.clientY,
      offset,
      handle,
      crop,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag(true);
  };
  const update = (event: PointerEvent<HTMLElement>) => {
    const ref = origin.current;
    if (!ref || !root.current) return;
    const dx = event.clientX - ref.x,
      dy = event.clientY - ref.y;
    if (!save) return move(dx, dy, ref.offset);
    const bounds = root.current.getBoundingClientRect();
    setDraft(
      moveCrop(
        ref.crop,
        ref.handle,
        dx / bounds.width,
        dy / bounds.height,
        preset,
      ),
    );
  };
  const stop = (cancel = false) => {
    if (cancel && origin.current) {
      if (save) setDraft(origin.current.crop);
      else setOffset(origin.current.offset);
    }
    origin.current = null;
    setDrag(false);
  };
  return (
    <Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Portal>
        <Overlay className="media-shade" style={{ zIndex: Z.modal + 8 }} />
        <Content
          className="media-viewer"
          aria-describedby={undefined}
          style={{ zIndex: Z.modal + 9 }}
          data-crop={!!save || undefined}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter" && e.target === root.current && save) {
              e.preventDefault();
              commit();
            }
            if (
              ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(
                e.key,
              )
            ) {
              e.preventDefault();
              const dx =
                Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft");
              const dy =
                Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp");
              if (save) {
                const step = e.shiftKey ? 0.05 : 0.005;
                setDraft(moveCrop(crop, "move", dx * step, dy * step));
              } else move(-dx * 48, -dy * 48);
            }
            if (!save) {
              if (e.key === "+" || e.key === "=") zoomTo(0.25);
              if (e.key === "-") zoomTo(-0.25);
              if (e.key === "0") fit();
              if (
                e.code === "Space" &&
                !(e.target instanceof HTMLButtonElement)
              ) {
                e.preventDefault();
                onClose();
              }
            }
          }}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            root.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={returnFocus && (event => {
            event.preventDefault();
            returnFocus();
          })}
        >
          <Title className="sr-only">{title}</Title>
          <div className="media-viewer-top">
            {save ? (
              <>
                <div className="media-presets">
                  {masks.map(([key, Icon, en, cn]) => (
                    <button
                      key={key}
                      type="button"
                      title={zh ? cn : en}
                      aria-label={zh ? cn : en}
                      aria-pressed={crop.mask === key}
                      onClick={() => {
                        if (key === "circle") {
                          setDraft(frameCrop(ratio, 1, "circle"));
                          setPreset(1);
                        } else setDraft({ ...crop, mask: key });
                      }}
                    >
                      <Icon />
                    </button>
                  ))}
                </div>
                <div className="media-presets">
                  <button
                    type="button"
                    aria-pressed={!preset}
                    onClick={() => {
                      setPreset(undefined);
                      setDraft({
                        ...crop,
                        mask: crop.mask === "circle" ? "rect" : crop.mask,
                      });
                    }}
                  >
                    {zh ? "自由" : "Free"}
                  </button>
                  {ratios.map(([value, name]) => (
                    <button
                      key={name}
                      type="button"
                      aria-pressed={preset === value}
                      onClick={() => {
                        setPreset(value);
                        setDraft(
                          frameCrop(
                            ratio,
                            value,
                            crop.mask === "circle" && value !== 1
                              ? "rect"
                              : crop.mask,
                          ),
                        );
                      }}
                    >
                      {name}
                    </button>
                  ))}
                </div>
                <button type="button" onClick={reset}>
                  <RotateCcw />
                  {zh ? "还原" : "Reset"}
                </button>
              </>
            ) : (
              <>
                <span className="truncate">{title}</span>
                {href && (
                  <a href={href} target="_blank" rel="noopener noreferrer">
                    {zh ? "查看原图" : "View original"}
                    <ExternalLink />
                  </a>
                )}
              </>
            )}
            <button
              type="button"
              className="viewer-close"
              aria-label={t(locale, "close")}
              onClick={onClose}
            >
              <X />
            </button>
          </div>
          <div
            className="media-stage"
            onClick={(event) => {
              if (!save && event.target === event.currentTarget) onClose();
            }}
          >
            <div
              className="media-source"
              tabIndex={-1}
              ref={root}
              data-drag={drag || undefined}
              onPointerDown={(e) => {
                if (!save && zoom > 1) start(e, "move");
              }}
              onPointerMove={update}
              onPointerUp={() => stop()}
              onPointerCancel={() => stop(true)}
              onDoubleClick={() => {
                if (!save) {
                  if (zoom === 1) zoomTo(1);
                  else fit();
                }
              }}
              style={
                save
                  ? undefined
                  : {
                      transform: `translate(${offset.x}px,${offset.y}px) scale(${zoom})`,
                      cursor: zoom > 1 ? "grab" : "zoom-in",
                    }
              }
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- use native size for the crop geometry */}
              <img
                src={src}
                alt={alt}
                referrerPolicy="no-referrer"
                draggable={false}
                onLoad={(e) =>
                  setSize({
                    width: e.currentTarget.naturalWidth,
                    height: e.currentTarget.naturalHeight,
                  })
                }
                style={
                  save && size.width
                    ? { width: `min(82vw,${ratio * 70}vh)` }
                    : undefined
                }
              />
              {save && size.width > 0 && (
                <div
                  className="media-crop-box"
                  data-mask={crop.mask}
                  style={{
                    left: crop.x * 100 + "%",
                    top: crop.y * 100 + "%",
                    width: crop.w * 100 + "%",
                    height: crop.h * 100 + "%",
                  }}
                  onPointerDown={(e) => start(e, "move")}
                >
                  {corners.map((corner) => (
                    <i
                      key={corner}
                      data-handle={corner}
                      onPointerDown={(e) => start(e, corner)}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="media-viewer-bottom">
            {save ? (
              <>
                <button type="button" onClick={onClose}>
                  {t(locale, "cancel")}
                </button>
                <button
                  type="button"
                  className="media-viewer-save"
                  onClick={commit}
                  disabled={!size.width}
                >
                  {t(locale, "save")}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  aria-label={zh ? "缩小" : "Zoom out"}
                  disabled={zoom <= 1}
                  onClick={() => zoomTo(-0.25)}
                >
                  <Minus />
                </button>
                <button type="button" onClick={fit}>
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  aria-label={zh ? "放大" : "Zoom in"}
                  disabled={zoom >= 6}
                  onClick={() => zoomTo(0.25)}
                >
                  <Plus />
                </button>
              </>
            )}
          </div>
        </Content>
      </Portal>
    </Root>
  );
}
