"use client";

import { useState } from "react";
import { LoaderCircle } from "lucide-react";
import { externalImageSrc } from "@/lib/external-image";
import { sanitizeHref } from "@/lib/validation";

type BookmarkLinkProps = {
  url?: string | null;
  title?: string | null;
  description?: string | null;
  host?: string | null;
  image?: string | null;
  icon?: string | null;
  refreshing?: boolean;
};

function Picture({ src, icon = false }: { src: string; icon?: boolean }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return null;
  const picture = (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      loading="lazy"
      decoding="async"
      alt=""
      draggable={false}
      onError={() => setFailed(true)}
      className={icon ? "latent-bookmark-favicon" : "latent-bookmark-image"}
    />
  );
  return icon ? picture : <span className="latent-bookmark-thumbnail">{picture}</span>;
}

/** Identical content in the editor and the read-only document. Old externally
 * hosted images still have to pass through the existing image proxy. */
export function BookmarkLink({
  url,
  title,
  description,
  host,
  icon,
  image,
  refreshing,
}: BookmarkLinkProps) {
  const href = sanitizeHref(url);
  const internal = href?.startsWith("/w/");
  const legacyIcon =
    internal &&
    icon &&
    /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/icon\.svg(?:\?[^#]*)?$/.test(icon);
  const favicon = legacyIcon ? "/icon.svg" : externalImageSrc(icon);
  const cover = externalImageSrc(image);
  const address = internal ? "Jarvis" : href || host;
  const label = title?.trim() || host || address;
  const summary = description?.trim();
  return (
    <a href={href ?? "#"} target="_blank" rel="noreferrer noopener" className="latent-bookmark-link" draggable={false}>
      <span className="latent-bookmark-text">
        <span className="latent-bookmark-site" aria-hidden="true">
          {favicon && <Picture key={favicon} src={favicon} icon />}
        </span>
        <span dir="auto" className="latent-bookmark-title" title={label ?? undefined}>
          {label}
        </span>
        <span className="latent-bookmark-excerpt">
          {summary && summary !== label && summary !== address && (
            <span dir="auto" className="latent-bookmark-desc">
              {summary}
            </span>
          )}
        </span>
        <span className="latent-bookmark-host" title={href ?? undefined}>
          <span dir="ltr">{address}</span>
          {refreshing && <LoaderCircle size={13} aria-hidden="true" />}
        </span>
      </span>
      {cover && <Picture key={cover} src={cover} />}
    </a>
  );
}
