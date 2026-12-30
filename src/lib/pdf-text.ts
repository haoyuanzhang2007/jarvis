import type { PDFDocumentProxy, PDFPageProxy } from "unpdf/pdfjs";
import type { FindMatch } from "./find-in-page";

type Content = Awaited<ReturnType<PDFPageProxy["getTextContent"]>>;
type TextItem = Extract<Content["items"][number], { str: string }>;
type TextStyle = Content["styles"][string];

// A loopback app may pick a different port every time it starts. Use only
// same-origin static assets, including for imported documents opened offline.
export function pdfCharacterMaps() {
  return {
    cMapUrl: new URL("/vendor/pdfjs/cmaps/", window.location.origin).href,
    cMapPacked: true,
    useWorkerFetch: false,
  } as const;
}

export type PdfRun = { start: number; item: TextItem; style?: TextStyle };
export type PdfPageText = { text: string; runs: PdfRun[]; partial: boolean };
type Measure = (text: string, family: string) => number;

/** Use the same UTF-16 offsets for the search index and the selectable layer.
 * A word can span several glyph runs. PDF.js reports spaces and line breaks. */
export function pdfPageText(
  content: Pick<Content, "items" | "styles">,
): PdfPageText {
  let text = "";
  const runs: PdfRun[] = [];
  for (const item of content.items) {
    if (!("str" in item)) continue;
    // Bound DOM work per sheet, independently of the raster caps.
    if (runs.length >= 12000 || text.length + item.str.length > 200000)
      return { text, runs, partial: true };
    if (item.str) {
      runs.push({
        start: text.length,
        item,
        style: content.styles[item.fontName],
      });
      text += item.str;
    }
    if (item.hasEOL && !text.endsWith("\n")) text += "\n";
  }
  return { text, runs, partial: false };
}

const recent = new WeakMap<
  PDFDocumentProxy,
  Map<number, Promise<PdfPageText>>
>();
export function loadPdfText(pdf: PDFDocumentProxy, page: number) {
  let cache = recent.get(pdf);
  if (!cache) recent.set(pdf, (cache = new Map()));
  const loaded = cache.get(page);
  if (loaded) return loaded;
  const task = pdf
    .getPage(page)
    .then((p) => p.getTextContent())
    .then(pdfPageText);
  if (cache.size >= 5) cache.delete(cache.keys().next().value!);
  cache.set(page, task);
  void task.catch(() => cache.delete(page));
  return task;
}

/** Convert a PDF baseline (origin at bottom left) to CSS. The viewport
 * includes the crop box, intrinsic rotation and the user's quarter turns.
 * Derive positions from the CSS viewport, never the higher-DPI bitmap. */
export function pdfRunBox(
  { item, style }: PdfRun,
  viewport: readonly number[],
  measure: Measure,
) {
  const [a, b, c, d, e, f] = viewport;
  const [u, v, w, h, x, y] = item.transform;
  const angle =
    Math.atan2(b * u + d * v, a * u + c * v) +
    (style?.vertical ? Math.PI / 2 : 0);
  const size = Math.hypot(a * w + c * h, b * w + d * h);
  const width = (style?.vertical ? item.height : item.width) * Math.hypot(a, b);
  const raw = style?.ascent || (style?.descent ? 1 + style.descent : 0.8);
  const ascent = size * (raw > 0 && raw <= 1.5 ? raw : 0.8);
  const left = a * x + c * y + e + Math.sin(angle) * ascent;
  const top = b * x + d * y + f - Math.cos(angle) * ascent;
  if (
    ![size, width, left, top, angle].every(Number.isFinite) ||
    size <= 0 ||
    size > 4096 ||
    width <= 0 ||
    width > 100000
  )
    return null;
  const family =
    style?.fontFamily === "monospace"
      ? "monospace"
      : style?.fontFamily === "serif"
        ? "serif"
        : "sans-serif";
  // Measure at a stable size. Browser minimum font sizes should not move
  // glyphs in small previews or on Retina displays.
  const measured = measure(item.str, family);
  if (!Number.isFinite(measured) || measured <= 0) return null;
  return {
    left,
    top,
    family,
    angle,
    scaleX: width / measured,
    scaleY: size / 100,
  };
}

export function pdfSegments(
  runs: PdfRun[],
  matches: readonly FindMatch[],
  active: FindMatch | undefined,
) {
  let i = 0;
  return runs.map(({ item, start }) => {
    const end = start + item.str.length;
    while (i < matches.length && matches[i].end <= start) i++;
    const spans: { from: number; to: number; current: boolean }[] = [];
    for (let j = i; j < matches.length && matches[j].start < end; j++) {
      const match = matches[j];
      spans.push({
        from: Math.max(match.start - start, 0),
        to: Math.min(match.end, end) - start,
        current: match === active,
      });
    }
    return spans;
  });
}

/** An explicit request from the selection menu fills a draft. Preserve
 * document and page provenance, and distinguish quoted text from instructions. */
export function pdfQuote(
  title: string,
  page: number,
  selection: string,
  zh: boolean,
) {
  const name = title.replace(/[\r\n]+/g, " ").trim();
  const text = selection.trim();
  const excerpt =
    text.length <= 6000
      ? text
      : text.slice(0, 5999).replace(/[\uD800-\uDBFF]$/, "") + "…";
  const cited = excerpt
    .split(/\r?\n/)
    .map((line) => "> " + line)
    .join("\n");
  return zh
    ? `请解释这段摘录（${name}，第 ${page} 页）。\n\n${cited}`
    : `Explain this passage from ${name}, page ${page}.\n\n${cited}`;
}
