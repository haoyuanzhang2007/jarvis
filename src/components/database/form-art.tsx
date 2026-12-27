"use client";

import { PageGlyph } from "@/components/page-glyph";
import { pageIconToCss } from "@/lib/page-icon";
import { coverCss, decodeCover } from "@/lib/page-cover";
import { coverBannerStyle, shareIcon } from "@/lib/share-page";
import type { FormSchema } from "@/lib/form-view";

export function FormArt({ schema, publicMode }: { schema: FormSchema; publicMode?: boolean }) {
  const backgroundImage = publicMode ? coverBannerStyle(schema.cover)?.backgroundImage :
    coverCss(decodeCover(schema.cover ?? null)?.value);
  const icon = publicMode && shareIcon(schema.icon);
  return <>
    {backgroundImage && <div className="form-cover" style={{ backgroundImage }} />}
    {schema.icon && (!icon || icon.kind !== "none") && <div className="form-emblem">
      {icon && icon.kind === "image" ? <span className="page-glyph" style={pageIconToCss(icon)} /> :
        <PageGlyph icon={schema.icon} />}
    </div>}
  </>;
}

