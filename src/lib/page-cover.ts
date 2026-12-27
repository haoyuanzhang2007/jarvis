/**
 * Page cover model — the banner at the top of a page
 * (docs/MISSING_FEATURES.md §1 "Editor & blocks", row "Page cover":
 * "Banner image on a page.").
 *
 * A stored `coverUrl` string cannot say whether it holds an uploaded image, a
 * gradient preset or an Unsplash photo, so this module makes the cover a small
 * tagged value:
 *
 * ```
 * { type: "image",    url }          — an uploaded/external raster image
 * { type: "gradient", gradientId }   — one of the {@link GRADIENTS} presets
 * { type: "unsplash", url }          — an Unsplash photo (allow-listed host)
 * ```
 *
 * Everything here is pure and dependency-free. Parsing/validation never throws:
 * garbage fails closed with a reason, and CSS emission returns `""` rather than
 * ever interpolating an unvalidated string (no CSS injection). Callers keep
 * their own objects — no helper mutates its input.
 */

import { COVER_ART, isUploadedPicture } from "@/lib/page-visuals";
import { isImageIcon } from "@/lib/page-icon";
import { DEFAULT_COVER_POSITION, formatObjectPosition, parseCoverPosition, type CoverPosition } from "@/lib/cover-position";

/** The three ways a page can be covered. */
export const COVER_TYPES = ["image", "gradient", "unsplash"] as const;

export type CoverType = (typeof COVER_TYPES)[number];

/**
 * Gradient preset catalog: stable id → CSS `background-image` value. The original CSS
 * is also the storage format, so existing values must remain stable.
 */
export const GRADIENTS = {
  graphite: "linear-gradient(#a8a8a6, #a8a8a6)",
  clay: "linear-gradient(#b68465, #b68465)",
  apricot: "linear-gradient(#f3ac76, #f3ac76)",
  wheat: "linear-gradient(#f0d497, #f0d497)",
  sage: "linear-gradient(#79a191, #79a191)",
  cornflower: "linear-gradient(#8eade1, #8eade1)",
  iris: "linear-gradient(#ae9bc9, #ae9bc9)",
  rose: "linear-gradient(#e6a2a6, #e6a2a6)",
  ocean: "linear-gradient(120deg, #89f7fe 0%, #66a6ff 100%)",
  sunset: "linear-gradient(120deg, #f6d365 0%, #fda085 100%)",
  sky: "linear-gradient(120deg, #a1c4fd 0%, #c2e9fb 100%)",
  lime: "linear-gradient(120deg, #d4fc79 0%, #96e6a1 100%)",
  candy: "linear-gradient(120deg, #fbc2eb 0%, #a6c1ee 100%)",
  blush: "linear-gradient(120deg, #fda4af 0%, #fecdd3 100%)",
  mint: "linear-gradient(120deg, #c1dfc4 0%, #deecdd 100%)",
  lavender: "linear-gradient(120deg, #e0c3fc 0%, #8ec5fc 100%)",
} as const;

export type GradientId = keyof typeof GRADIENTS;

/** Preset used when a cover is switched to `gradient` without naming one. */
export const DEFAULT_COVER_GRADIENT_ID: GradientId = "ocean";

/** Unsplash image CDNs the `unsplash` type is allowed to point at. */
export const ALLOWED_UNSPLASH_HOSTS: readonly string[] = ["images.unsplash.com", "plus.unsplash.com"];

/** A page cover as persisted/held in state. Only `type` is mandatory; the
 * relevant payload field (`url` for image/unsplash, `gradientId` for gradient)
 * is required by {@link validateCover}. */
export interface CoverValue {
  type: CoverType;
  url?: string;
  gradientId?: string;
}

/** Outcome of {@link validateCover}; `errors` are stable machine tokens. */
export interface CoverValidation {
  valid: boolean;
  errors: string[];
}

/** A cover that validates produces a background-image; a bad one is `""`. */
function isGradientId(value: unknown): value is GradientId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(GRADIENTS, value);
}

/**
 * Normalise a candidate URL to a safe `http(s)` href, or `null`. Uses the URL
 * parser for remote images. Local artwork and authenticated attachments are
 * limited to the application paths above. A
 * non-http(s) scheme (`javascript:`, `data:`, …) and relative paths are
 * rejected.
 */
function safeCoverUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (isUploadedPicture(raw) || COVER_ART.some(item => item.url === raw)) return raw;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
}

/** Hostname of a candidate URL, or `null` when it cannot be parsed. */
function hostnameOf(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    return new URL(raw.trim()).hostname;
  } catch {
    return null;
  }
}

/**
 * Validate an untrusted cover value, failing closed with reasons. Rules:
 * - `image` requires an `http(s)` URL,
 * - `gradient` requires a {@link GRADIENTS} id,
 * - `unsplash` requires an `http(s)` URL on an {@link ALLOWED_UNSPLASH_HOSTS}
 *   host.
 *
 * Never throws; `null`, non-objects and unknown types are all invalid.
 */
export function validateCover(value: unknown): CoverValidation {
  if (value === null || typeof value !== "object") {
    return { valid: false, errors: ["missing-cover"] };
  }
  const type = (value as { type?: unknown }).type;
  if (type !== "image" && type !== "gradient" && type !== "unsplash") {
    return { valid: false, errors: ["unknown-type"] };
  }

  if (type === "gradient") {
    const gradientId = (value as { gradientId?: unknown }).gradientId;
    if (gradientId === undefined || gradientId === null || gradientId === "") {
      return { valid: false, errors: ["missing-gradient"] };
    }
    if (!isGradientId(gradientId)) {
      return { valid: false, errors: ["unknown-gradient"] };
    }
    return { valid: true, errors: [] };
  }

  const rawUrl = (value as { url?: unknown }).url;
  if (rawUrl === undefined || rawUrl === null || rawUrl === "") {
    return { valid: false, errors: ["missing-url"] };
  }
  if (safeCoverUrl(rawUrl) === null) {
    return { valid: false, errors: ["invalid-url"] };
  }
  if (type === "unsplash") {
    const host = hostnameOf(rawUrl);
    if (host === null || !ALLOWED_UNSPLASH_HOSTS.includes(host)) {
      return { valid: false, errors: ["host-not-allowed"] };
    }
  }
  return { valid: true, errors: [] };
}

/**
 * CSS `background-image` value for a cover — a gradient preset or a
 * `url("…")` for an image. Invalid/empty covers emit `""` so a bad stored value
 * can never inject CSS or paint a broken banner. Position/size are separate
 * (`cover-position.ts` supplies the focal point).
 */
/**
 * A stable string identifying a cover.
 *
 * Used as a React key so *changing* the cover replays its crossfade while
 * repositioning the same cover does not (the key only moves when the cover itself
 * does). Two covers are the same cover when their type and its identifying field
 * match — the object identity of a freshly parsed value is irrelevant.
 */
export function coverKey(value: CoverValue | null | undefined): string {
  if (!value || isCoverEmpty(value)) return "";
  if (value.type === "gradient") return `gradient:${value.gradientId ?? ""}`;
  return `${value.type}:${value.url ?? ""}`;
}

export function coverCss(value: CoverValue | null | undefined): string {
  const result = validateCover(value);
  if (!result.valid) return "";
  const cover = value as CoverValue;
  if (cover.type === "gradient") {
    return GRADIENTS[cover.gradientId as GradientId];
  }
  const href = safeCoverUrl(cover.url);
  return href === null ? "" : `url("${href}")`;
}

/**
 * A renderable URL for a cover, or `null` when there is none (gradients and
 * empty covers). `image` passes through unchanged; an `unsplash` URL gains the
 * CDN transform params (`w`, `q`, `auto=format`, `fit=crop`) so the banner
 * downloads at display size. A non-finite/non-positive `width` is ignored
 * rather than emitted as a broken query.
 */
export function resolveCoverUrl(
  value: CoverValue | null | undefined,
  options: { width?: number } = {},
): string | null {
  const result = validateCover(value);
  if (!result.valid) return null;
  const cover = value as CoverValue;
  const href = safeCoverUrl(cover.url);
  if (href === null) return null;
  if (cover.type !== "unsplash") return href;

  const width = options.width;
  if (typeof width !== "number" || !Number.isFinite(width) || width <= 0) return href;

  const url = new URL(href);
  url.searchParams.set("w", String(Math.round(width)));
  url.searchParams.set("q", "80");
  url.searchParams.set("auto", "format");
  url.searchParams.set("fit", "crop");
  return url.href;
}

/**
 * True when a cover would render nothing — absent, unknown, or missing its
 * payload. The editor uses this to decide between "Add cover" and "Remove
 * cover".
 */
export function isCoverEmpty(value: CoverValue | null | undefined): boolean {
  return coverCss(value) === "";
}

/** A persisted cover decoded into its tagged value plus the focal point. */
export type StoredCover = { value: CoverValue; position: CoverPosition };

/** Reverse lookup `coverCss` output → gradient preset id (mirrors the menu). */
export const GRADIENT_ID_BY_CSS: ReadonlyMap<string, GradientId> = new Map(
  (Object.keys(GRADIENTS) as GradientId[]).map(
    (id) => [GRADIENTS[id], id] as const,
  ),
);

/**
 * Split a stored cover string into its CSS value and the focal point encoded
 * after it (`"<css> <x>% <y>%"`). A cover without a position decodes centred.
 */
export function splitCoverCss(raw: string): { css: string; position: CoverPosition } {
  const match = raw.match(/^(.*\S)\s+(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%$/);
  if (!match) return { css: raw, position: { ...DEFAULT_COVER_POSITION } };
  return {
    css: match[1],
    position: parseCoverPosition(`${match[2]}% ${match[3]}%`),
  };
}

/** `url("…")` / `url(…)` wrapper emitted by `coverCss` for an image cover. */
export const COVER_URL_CSS = /^url\(\s*(?:"([^"]+)"|'([^']+)'|([^"'\s]+))\s*\)$/i;

/**
 * Decode a persisted cover string through the page-cover engine, or `null` for
 * an absent/unrecognised value. Gradients match the catalog by CSS value; an
 * image's `url("…")` wrapper is unwrapped first and the href must pass
 * `isImageIcon`, so a hostile string never reaches the renderer as a banner.
 */
export function decodeCover(raw: string | null): StoredCover | null {
  if (!raw) return null;
  const { css, position } = splitCoverCss(raw);
  const gradientId = GRADIENT_ID_BY_CSS.get(css);
  if (gradientId) return { value: { type: "gradient", gradientId }, position };
  const imageMatch = COVER_URL_CSS.exec(css);
  const href = imageMatch ? (imageMatch[1] ?? imageMatch[2] ?? imageMatch[3]) : css;
  if ((isImageIcon(href) || COVER_ART.some(item => item.url === href)) && safeCoverUrl(href)) return { value: { type: "image", url: href }, position };
  return null;
}

/**
 * Encode a validated cover plus focal point back into the single `coverUrl`
 * column the save path persists. The centred default is omitted so a plain
 * preset round-trips byte-for-byte.
 */
export function encodeCover(value: CoverValue, position: CoverPosition): string {
  const css = coverCss(value);
  if (css === "") return "";
  const focal = formatObjectPosition(position);
  return focal === formatObjectPosition(DEFAULT_COVER_POSITION)
    ? css
    : `${css} ${focal}`;
}
