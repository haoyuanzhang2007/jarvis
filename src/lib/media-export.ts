import { mediaKindOf, fileNameOf } from "./media-kind";
import { readCrop, cropStyles } from "./media-crop";
import { alignOf } from "./media";
import { sanitizeHref } from "./validation";

type Node = { type?: string; attrs?: Record<string, unknown> };
const plain = (value: unknown) => (typeof value === "string" ? value : "");
const mdText = (text: string) =>
  text.replace(/[\r\n]+/g, " ").replace(/[\\\[\]]/g, "\\$&");

export function exportedMedia(node: Node) {
  const attrs = node.attrs ?? {};
  const pdf = node.type === "pdfPreview";
  const raw = plain(pdf ? attrs.url : attrs.src);
  const kind = pdf
    ? "file"
    : mediaKindOf(raw, attrs.mediaType === "pdf" ? "file" : attrs.mediaType);
  const alt = plain(attrs.alt);
  const caption = plain(attrs.caption).trim();
  const title = pdf ? plain(attrs.title) : alt || plain(attrs.title);
  const href =
    sanitizeHref(raw) ??
    (kind === "image" &&
    /^data:image\/(?:png|jpeg|webp|gif|avif);base64,[a-z0-9+/]+=*$/i.test(raw)
      ? raw
      : "");
  const label = title || (kind === "image" ? "" : fileNameOf(href));
  return { kind, caption, href, label };
}

export function mediaMarkdown(node: Node, base?: string, escape = mdText) {
  const { kind, caption, href, label } = exportedMedia(node);
  const text = escape(label);
  if (!href) return [text, escape(caption)].filter(Boolean).join(" ");
  const target = (
    base && !/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(href)
      ? base.replace(/\/+$/, "") + "/" + href.replace(/^\.?\//, "")
      : href
  )
    .replace(/\s/g, "%20")
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29")
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E");
  const tip = caption
    .replace(/[\r\n]+/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"');
  const link = "[" + text + "](" + target + (tip ? ' "' + tip + '"' : "") + ")";
  return (kind === "image" ? "!" : "") + link;
}

/** Render a portable download anchor for non-image files. Only static, bounded
 * numeric layout values may enter style attributes. Media exports keep the
 * original URL and never embed a PDF viewer or autoplay external content. */
export function mediaHtml(
  node: Node,
  escape: (value: string) => string,
  compact = false,
) {
  const { kind, caption, href, label } = exportedMedia(node);
  if (!href) return escape(label);
  const url = escape(href),
    name = escape(label);
  const link = `<a href="${url}">${name || url}</a>`;
  const cap = caption ? `<figcaption>${escape(caption)}</figcaption>` : "";
  const rawWidth = node.attrs?.width;
  const width =
    typeof rawWidth === "number" &&
    Number.isFinite(rawWidth) &&
    rawWidth >= 1 &&
    rawWidth <= 100
      ? Math.round(rawWidth)
      : null;
  const crop = kind === "image" ? readCrop(node.attrs?.crop) : null;
  const align = alignOf(node.attrs?.align);
  const margin =
    align === "center" ? "auto" : align === "right" ? "auto 0" : "0 auto";
  const image = kind === "image";
  const simple = !crop && !cap && !width && align === "left";
  if (!image && simple) return "<p>" + link + "</p>";
  const wrap = `width:${width ? width + "%" : crop?.natural ? Math.round(crop.natural * crop.w) + "px" : "fit-content"};max-width:100%;margin-inline:${margin}`;
  let content = link;
  if (image) {
    if (crop) {
      const { image: img, frame } = cropStyles(crop);
      const style = `position:absolute;max-width:none;width:${img.width};height:${img.height};top:${img.top};left:${img.left}`;
      const radius = crop.mask === "rect" ? "0" : frame.borderRadius;
      content = `<div style="position:relative;overflow:hidden;aspect-ratio:${frame.aspectRatio};border-radius:${radius}"><img src="${url}" alt="${name}" style="${style}" /></div>`;
    } else {
      content = `<img src="${url}" alt="${name}"${simple ? "" : ' style="display:block;width:100%;max-width:100%"'}${compact ? "/>" : " />"}`;
    }
    if (simple) return content;
  }
  return `<figure style="${wrap}">${content}${cap}</figure>`;
}

/** The stand-alone media syntax emitted by our Markdown exporters. An
 * ordinary web link stays a link. Never turn user text into a remote player. */
export function parseMediaLine(line: string) {
  if (!line.startsWith("![") && !line.startsWith("[")) return;
  const match =
    /^(!?)\[((?:[^\\\]\n]|\\.)*)\]\(([^\s)]+)(?:[ \t]+"((?:[^"\\\n]|\\.)*)")?\)(?:\{width=(\d{1,4})\})?\s*$/.exec(
      line,
    );
  if (!match) return;
  const image = match[1] === "!";
  const src = sanitizeHref(match[3]);
  if (!src || /[\p{Cc}\\]/u.test(match[3]) || /^(?:mailto|tel):/i.test(src))
    return;
  const alt = match[2].replace(/\\([\\[\]_*~`#.!<>|-])/g, "$1");
  const caption = (match[4] ?? "").replace(/\\(["\\])/g, "$1");
  const width = Number(match[5]);
  if (image) {
    return {
      type: "image" as const,
      attrs: {
        src,
        alt,
        caption,
        ...(width > 0 && width <= 100 ? { width } : {}),
      },
    };
  }
  if (!/^\/api\/files\/[\w-]+\/[\w-][\w.-]*$/.test(src) || src.includes(".."))
    return;
  if (/\.pdf$/i.test(src) && !caption)
    return { type: "pdfPreview" as const, attrs: { url: src, title: alt } };
  const kind = mediaKindOf(src);
  if (kind === "image") return;
  return {
    type: "image" as const,
    attrs: { src, alt, caption, mediaType: kind },
  };
}
