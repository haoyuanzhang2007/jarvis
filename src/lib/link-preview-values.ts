// Shared with the browser-side oEmbed utilities. Keep the HTML parser
// on the server side of the module boundary.
/** Named entities worth decoding in preview text (the common `&…;` set). */
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "\u00A9",
  reg: "\u00AE",
  trade: "\u2122",
  deg: "\u00B0",
  pound: "\u00A3",
  euro: "\u20AC",
  yen: "\u00A5",
  cent: "\u00A2",
  sect: "\u00A7",
  middot: "\u00B7",
  bull: "\u2022",
  hellip: "\u2026",
  mdash: "\u2014",
  ndash: "\u2013",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201C",
  rdquo: "\u201D",
};

/** Coerce a numeric code point without ever throwing (D800–DFFF are invalid). */
function fromCodePoint(code: number): string {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return "\uFFFD";
  if (code >= 0xd800 && code <= 0xdfff) return "\uFFFD";
  try {
    return String.fromCodePoint(code);
  } catch {
    return "\uFFFD";
  }
}

/**
 * Decode HTML entities in a single pass: decimal (`&#39;`), hex (`&#x27;`) and
 * the named set above. Unknown names and malformed escapes (`&`, `&amp` with no
 * semicolon, `&;`) are left verbatim. Single-pass decoding means `&amp;lt;`
 * yields the literal `&lt;` rather than `<`.
 */
export function decodeEntities(value: string): string {
  return value.replace(
    /&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z][a-zA-Z0-9]*));/g,
    (whole, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
      if (dec !== undefined) return fromCodePoint(Number.parseInt(dec, 10));
      if (hex !== undefined) return fromCodePoint(Number.parseInt(hex, 16));
      const known = name ? NAMED_ENTITIES[name.toLowerCase()] : undefined;
      return known !== undefined ? known : whole;
    },
  );
}

/**
 * Resolve an href from page markup against an absolute base URL.
 *
 * Returns the absolute `http(s)` URL, or `null` when the href is empty, when a
 * relative href has no usable base, or when the result uses any other scheme
 * (`javascript:`, `mailto:`, `data:` …). Total: never throws.
 */
export function resolveUrl(base: string | undefined, href: string): string | null {
  const raw = typeof href === "string" ? href.trim() : "";
  if (raw === "") return null;

  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)
    ? raw
    : (() => {
        const baseText = typeof base === "string" ? base.trim() : "";
        if (baseText === "") return null;
        try {
          return new URL(raw, baseText).toString();
        } catch {
          return null;
        }
      })();

  if (candidate === null) return null;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}
