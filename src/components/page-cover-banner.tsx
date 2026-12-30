"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { coverPreviewUrl } from "@/lib/cover-preview";
import { coverCss, resolveCoverUrl, encodeCover, type StoredCover } from "@/lib/page-cover";
import { coverOverflow, dragCover, formatObjectPosition, nudgePosition, type CoverPosition } from "@/lib/cover-position";
import { t } from "@/lib/i18n";

type Drag = {
  id: number;
  x: number;
  y: number;
  start: CoverPosition;
  travel: { x: number; y: number };
};

export function PageCoverBanner({ cover, editable, locale, onChange, onSave, open, card }: {
  cover: StoredCover;
  editable: boolean;
  locale: string;
  onChange?: React.MouseEventHandler<HTMLButtonElement>;
  onSave?: (value: string) => void;
  open?: boolean;
  card?: { fit: boolean; onPosition: (position: CoverPosition) => void };
}) {
  const [draft, setDraft] = useState<CoverPosition | null>(null);
  const image = useRef<HTMLImageElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const reposition = useRef<HTMLButtonElement>(null);
  const drag = useRef<Drag | null>(null);
  const url = resolveCoverUrl(cover.value);
  const editing = !!draft && !!url && editable;
  const wasEditing = useRef(false);
  useLayoutEffect(() => {
    if (editing) frame.current?.focus({ preventScroll: true });
    if (!editing && wasEditing.current) reposition.current?.focus({ preventScroll: true });
    wasEditing.current = editing;
  }, [editing]);
  const finish = (save: boolean) => {
    if (editing && draft && save) {
      if (card) card.onPosition(draft);
      else onSave?.(encodeCover(cover.value, draft));
    }
    drag.current = null;
    setDraft(null);
  };
  const zh = locale.startsWith("zh");
  return <div className="document-cover-wrap" data-card={!!card || undefined} data-active={editing || open || undefined}
    onKeyDown={event => {
      if (!editing || event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      finish(false);
    }}>
    <div ref={frame} className="document-cover animate-fade" data-reposition={editing || undefined}
      tabIndex={editing ? 0 : undefined} role={editing ? "group" : "img"}
      aria-label={t(locale, editing ? "pageCoverDragHint" : "pageCover")}
      style={{ animationDuration: "var(--dur-2)", backgroundImage: url ? undefined : coverCss(cover.value) }}
      onKeyDown={event => {
        if (!editing || !draft) return;
        if (event.key === "Enter") {
          event.preventDefault();
          finish(true);
        } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
          event.preventDefault();
          const step = event.shiftKey ? 10 : 1;
          setDraft(nudgePosition(draft, event.key === "ArrowLeft" ? step : event.key === "ArrowRight" ? -step : 0,
            event.key === "ArrowUp" ? step : event.key === "ArrowDown" ? -step : 0));
        }
      }}
      onPointerDown={event => {
        if (!editing || !draft || !image.current || event.button !== 0 || !event.isPrimary) return;
        const rect = event.currentTarget.getBoundingClientRect();
        drag.current = { id: event.pointerId, start: draft, x: event.clientX, y: event.clientY,
          travel: coverOverflow(rect.width, rect.height, image.current.naturalWidth, image.current.naturalHeight) };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const from = drag.current;
        if (!from || from.id !== event.pointerId || !editing) return;
        setDraft(dragCover(from.start, from.travel, event.clientX - from.x, event.clientY - from.y));
      }}
      onPointerCancel={event => {
        if (drag.current?.id === event.pointerId) setDraft(drag.current.start);
      }}
      onLostPointerCapture={event => {
        if (drag.current?.id === event.pointerId) drag.current = null;
      }}>
      {url && (
        // Keep the same aspect ratio for CSS object-fit and drag distance.
        // eslint-disable-next-line @next/next/no-img-element
        <img ref={image} src={coverPreviewUrl(url)} decoding="async" alt="" draggable={false} referrerPolicy="no-referrer"
          loading={card ? "lazy" : "eager"}
          className={card && !card.fit && !editing
            ? "pointer-events-none size-full select-none object-cover u-transform group-hover:scale-[1.02]"
            : "pointer-events-none size-full select-none object-cover"}
          style={{ objectFit: card?.fit ? "contain" : "cover", objectPosition: formatObjectPosition(editing && draft ? draft : cover.position) }} />
      )}
    </div>
    {editing && <span className="cover-drag-hint">{zh ? "拖动图片调整位置" : "Drag image to reposition"}</span>}
    {editable && <div className="cover-toolbar">
      {editing ? <>
        <button type="button" onClick={() => finish(true)}>{zh ? "保存位置" : "Save position"}</button>
        <button type="button" onClick={() => finish(false)}>{t(locale, "cancel")}</button>
      </> : <>
        {onChange && <button type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={zh ? "更换封面" : "Change cover"} onClick={onChange}>{zh ? "更换" : "Change"}</button>}
        {url && <button ref={reposition} type="button" onClick={() => setDraft(cover.position)}>{zh ? "重新定位" : "Reposition"}</button>}
        {url && !card && <a href={url} className="focus-ring" rel="noreferrer noopener" target="_blank"
          download={url.startsWith("/") ? "" : undefined}
          aria-label={url.startsWith("/") ? (zh ? "下载封面" : "Download cover") : (zh ? "打开原图" : "Open original image")}><Download size={14}/></a>}
      </>}
    </div>}
  </div>;
}
