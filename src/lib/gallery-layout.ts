import { normalizeCoverPosition, type CoverPosition } from "./cover-position";
import type { RichNode } from "./blocks";
import { isUploadedPicture } from "./page-visuals";
import { extractFirstImage } from "./gallery-preview";

export type GallerySource = "auto" | "cover" | "content" | "none";
export type GalleryLayout = {
  source?: GallerySource;
  fit?: boolean;
  hideTitle?: boolean;
  hideIcon?: boolean;
  wrap?: boolean;
  /** Manual ordering and image crops belong to the view, not the source page. */
  order?: string[];
  positions?: Record<string, CoverPosition>;
};

const validId = (value: unknown): value is string =>
  typeof value === "string" && /^[\w-]{1,128}$/.test(value) && !Object.hasOwn(Object.prototype, value);

function object(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

/** Persist only supported settings, with a bounded size even for malformed imports. */
export function galleryLayout(input: unknown): GalleryLayout | undefined {
  if (!object(input)) return;
  const output: GalleryLayout = {};
  const source = input.source;
  if (source === "cover" || source === "content" || source === "none" || source === "auto") output.source = source;
  for (const flag of ["fit", "hideTitle", "hideIcon", "wrap"] as const) {
    if (typeof input[flag] === "boolean") output[flag] = input[flag];
  }
  if (Array.isArray(input.order) && input.order.length <= 10000) {
    const ids = Array.from(new Set(input.order.filter(validId)));
    if (ids.length) output.order = ids;
  }
  if (object(input.positions)) {
    const entries = Object.entries(input.positions);
    if (entries.length <= 10000) {
      const positions: Record<string, CoverPosition> = {};
      for (const [id, point] of entries) {
        if (validId(id) && object(point) && Number.isFinite(point.x) && Number.isFinite(point.y)) {
          positions[id] = normalizeCoverPosition(point);
        }
      }
      if (Object.keys(positions).length) output.positions = positions;
    }
  }
  return Object.keys(output).length ? output : undefined;
}

export { inViewOrder as galleryOrder, moveToSlot as moveGalleryCard } from "./view-order";

export function galleryImage(value: unknown): string | undefined {
  if (typeof value === "string" && isUploadedPicture(value)) return value;
  if (object(value)) {
    if (Array.isArray(value.files)) {
      for (const file of value.files) {
        if (object(file) && typeof file.type === "string" && file.type.includes("/") && !file.type.startsWith("image/")) continue;
        const src = object(file) ? file.url ?? file.src ?? file.href : file;
        if (typeof src === "string" && isUploadedPicture(src)) return src;
        const href = extractFirstImage(src);
        if (href) return href;
      }
      return;
    }
    for (const url of [value.url, value.src, value.text]) {
      if (typeof url === "string" && isUploadedPicture(url)) return url;
    }
    return extractFirstImage(value) ?? extractFirstImage(value.text);
  }
  return extractFirstImage(value);
}

export type GalleryBody = {
  text: string;
  heading?: boolean;
  image?: string;
};

/** Send a compact, inert preview rather than the document for every row. */
export function galleryBody(content: unknown): GalleryBody | undefined {
  if (!object(content) || !Array.isArray(content.content)) return;
  const lines: string[] = [];
  let heading = false;
  let image: string | undefined;
  let budget = 96;
  function read(node: RichNode, depth: number): string {
    if (--budget < 0 || depth > 12 || !object(node)) return "";
    if (node.type === "text" && typeof node.text === "string") return node.text.slice(0, 400);
    if (node.type === "hardBreak") return "\n";
    if (node.type === "image" && !image && !lines.length) image = galleryImage(node.attrs?.src);
    if (node.type === "video" && !image && !lines.length) image = galleryImage(node.attrs?.poster);
    if (node.type === "mention" && typeof node.attrs?.label === "string") return node.attrs.label.slice(0, 120);
    if (!Array.isArray(node.content)) return "";
    const parts: string[] = [];
    for (const child of node.content) {
      if (budget < 0) break;
      parts.push(read(child, depth + 1));
    }
    const row = parts.join(/List$/.test(node.type ?? "") ? "\n" : "");
    if (node.type === "listItem") return "• " + row;
    if (node.type === "taskItem") return (node.attrs?.checked ? "☑ " : "☐ ") + row;
    return row;
  }
  for (const block of content.content) {
    const text = read(block, 0).trim();
    if (text) {
      if (!lines.length) heading = block.type === "heading";
      lines.push(text);
    }
    if (image || lines.length === 6 || budget < 0) break;
  }
  if (!image && !lines.length) return;
  return { text: lines.join("\n").slice(0, 400), ...(image ? { image } : {}), ...(heading ? { heading } : {}) };
}

