"use client";

import { PageCoverBanner } from "@/components/page-cover-banner";
import { decodeCover } from "@/lib/page-cover";
import { galleryImage, type GalleryLayout, type GallerySource } from "@/lib/gallery-layout";
import type { DBRow } from "./database-types";

export function CardPreview({
  row, locale, valueFor, gallery, source, coverId, automatic, fit, onChange, aspect, compact,
}: {
  row: DBRow;
  locale: string;
  valueFor: (row: DBRow, id: string) => unknown;
  gallery: GalleryLayout;
  source: GallerySource | "property";
  coverId?: string | null;
  automatic?: string;
  fit: boolean;
  onChange?: (patch: GalleryLayout) => void;
  aspect?: number | string;
  compact?: boolean;
}) {
  if (source === "none") return null;
  const pageCover = source === "cover" || source === "auto" ? decodeCover(row.coverUrl ?? null) : null;
  const previewId = coverId || (source === "auto" && !pageCover ? automatic : undefined);
  const attachment = previewId ? galleryImage(valueFor(row, previewId)) : undefined;
  const body = (source === "content" || (source === "auto" && !pageCover && !attachment)) ? row.preview : undefined;
  const url = pageCover?.value.url ?? attachment ?? body?.image;
  const position = gallery.positions?.[row.id] ?? pageCover?.position ?? { x: 50, y: 50 };
  if (compact && !pageCover && !url && !body?.text) return null;
  return (
    <div className="db-gallery-banner" data-testid="gallery-banner" style={{ aspectRatio: aspect }}>
      {pageCover || url ? (
        <PageCoverBanner
          key={url ?? pageCover?.value.gradientId}
          cover={{ position, value: pageCover?.value ?? { type: "image", url } }}
          locale={locale}
          editable={!!url && !!onChange && !fit}
          card={{ fit, onPosition: next => onChange?.({
            positions: { ...gallery.positions, [row.id]: next },
          }) }}
        />
      ) : body?.text ? (
        <div className="db-gallery-excerpt" data-heading={body.heading} aria-hidden>{body.text}</div>
      ) : <div className="db-gallery-blank" />}
    </div>
  );
}
