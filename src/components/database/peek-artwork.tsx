"use client";

import { ImagePlus, Smile } from "lucide-react";
import { PageCoverBanner } from "@/components/page-cover-banner";
import { PageDecorationPopover, usePageDecorations } from "@/components/page-decoration-popover";
import { PageGlyph } from "@/components/page-glyph";
import { t } from "@/lib/i18n";
import { coverKey, decodeCover } from "@/lib/page-cover";
import { parsePageIcon } from "@/lib/page-icon";
import type { DBRow } from "./database-types";

export type ArtworkField = "icon" | "coverUrl";
export type SaveArtwork = (key: ArtworkField, value: string | null) => void;

export function PeekArtwork({ row, workspaceId, locale, onSave }: {
  row: DBRow;
  workspaceId: string;
  locale: string;
  onSave?: SaveArtwork;
}) {
  const hasIcon = parsePageIcon(row.icon).kind !== "none";
  const cover = decodeCover(row.coverUrl ?? null);
  const controls = usePageDecorations(!!onSave);
  const { picker, pickerOpen, showPicker, setPickerOpen } = controls;
  const iconOpen = picker === "icon" && pickerOpen;
  const coverOpen = picker === "cover" && pickerOpen;
  const choose = (key: ArtworkField, value: string | null) => {
    setPickerOpen(false);
    if ((row[key] ?? null) !== value) onSave?.(key, value);
  };

  return (
    <div className="db-peek-artwork" data-cover={!!cover || undefined} data-icon={hasIcon || undefined}>
      {cover && (
        <PageCoverBanner
          key={coverKey(cover.value)}
          cover={cover}
          editable={!!onSave}
          open={coverOpen}
          locale={locale}
          onChange={event => showPicker("cover", event)}
          onSave={value => choose("coverUrl", value)}
        />
      )}
      {hasIcon && (
        <button type="button" disabled={!onSave} aria-label={t(locale, "changeIcon")}
          className="db-peek-icon focus-ring" aria-haspopup="dialog" aria-expanded={iconOpen}
          onClick={event => showPicker("icon", event)}>
          <PageGlyph icon={row.icon} />
        </button>
      )}
      {onSave && (!hasIcon || !cover) && (
        <div className="db-peek-add">
          {!hasIcon && (
            <button type="button" aria-haspopup="dialog" aria-expanded={iconOpen} className="focus-ring"
              onClick={event => showPicker("icon", event)}>
              <Smile /> Add icon
            </button>
          )}
          {!cover && (
            <button type="button" aria-haspopup="dialog" aria-expanded={coverOpen} className="focus-ring"
              onClick={event => showPicker("cover", event)}>
              <ImagePlus /> Add cover
            </button>
          )}
        </div>
      )}
      {onSave && picker && (
        <PageDecorationPopover controls={controls} workspaceId={workspaceId} locale={locale}
          icon={row.icon} storedCover={cover}
          pickIcon={value => choose("icon", value)} pickCover={value => choose("coverUrl", value)} />
      )}
    </div>
  );
}
