import { parse, type DefaultTreeAdapterTypes as Html } from "parse5";
import { resolveUrl } from "./link-preview-values";

export { decodeEntities, resolveUrl } from "./link-preview-values";

/** The preview-card shape consumed by the bookmark block / doc renderer. */
export type LinkPreviewMeta = {
  title?: string;
  description?: string;
  image?: string;
  favicon?: string;
  siteName?: string;
  url?: string;
};

/** Options for {@link parseLinkMeta}; `baseUrl` resolves relative hrefs. */
export type ParseLinkMetaOptions = {
  /** Absolute page URL the markup was fetched from, e.g. `https://a.com/p/1`. */
  baseUrl?: string;
};

/** Options for {@link truncateMeta}. */
export type TruncateMetaOptions = {
  /** Maximum character length kept for each text field. */
  max: number;
};

/** Never scan more than this much markup; preview data lives in `<head>`. */
const MAX_HTML_SCAN = 200_000;

function clean(value?: string) {
  return value?.replace(/<[^<>]*>/g, " ").replace(/\s+/g, " ").trim() || undefined;
}

function textOf(root: Html.Element) {
  let result = "";
  const stack: Html.Node[] = [root];
  while (stack.length && result.length < 2048) {
    const node = stack.pop()!;
    if ("value" in node) result += node.value;
    if ("childNodes" in node && node.nodeName !== "script" && node.nodeName !== "style")
      for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]);
  }
  return clean(result);
}

/** Read only the small set of fields used by the card. No linked JSON-LD
 * contexts or other resources are resolved by the parser. */
function articleInfo(json: string) {
  try {
    const value = JSON.parse(json);
    const items = Array.isArray(value) ? value : Array.isArray(value?.["@graph"]) ? value["@graph"] : [value];
    for (const item of items) {
      const type = item?.["@type"];
      if (typeof type !== "string" || !/(?:Article|Posting|WebPage|Product|VideoObject|Recipe)$/i.test(type)) continue;
      const text = (s: unknown) => typeof s === "string" ? clean(s) : undefined;
      const images = item.image ?? item.thumbnailUrl ?? item.primaryImageOfPage;
      const image = Array.isArray(images) ? images[0] : images;
      return {
        title: text(item.headline) ?? text(item.name),
        description: text(item.description),
        image: text(image?.url) ?? text(image?.contentUrl) ?? text(image),
      };
    }
  } catch {
    // Malformed or truncated structured data is optional.
  }
}

/** Parse an inert, bounded document in source order. In particular, snippets
 * of HTML inside comments, scripts, templates or SVG must not become cards. */
export function parseLinkMeta(html: string, options: ParseLinkMetaOptions = {}): LinkPreviewMeta {
  try {
    const source = typeof html === "string" ? html.slice(0, MAX_HTML_SCAN) : "";
    const original = typeof options?.baseUrl === "string" ? options.baseUrl : undefined;
    const metas = new Map<string, string>();
    let base: string | undefined;
    let icon: string | undefined, canonical: string | undefined, picture: string | undefined;
    let titleTag: string | undefined, heading: string | undefined, intro: string | undefined, hero: string | undefined;
    let article: ReturnType<typeof articleInfo>;
    const stack: [Html.Node, boolean][] = [[parse(source), false]];
    while (stack.length) {
      const [node, inContent] = stack.pop()!;
      if (!("childNodes" in node)) continue;
      const tag = node.nodeName;
      const content = inContent || tag === "main" || tag === "article";
      if ("attrs" in node) {
        const attr = (key: string) => node.attrs.find(a => a.name === key)?.value.trim();
        if (tag === "script") {
          if (!article && attr("type")?.toLowerCase() === "application/ld+json") {
            const child = node.childNodes[0];
            if (child && "value" in child) article = articleInfo(child.value);
          }
          continue;
        }
        if (["svg", "style", "template", "noscript", "nav", "footer", "aside"].includes(tag)) continue;
        switch (tag) {
          case "meta": {
            const key = (attr("property") || attr("name") || attr("itemprop"))?.toLowerCase();
            const value = attr("content");
            if (key && value && !metas.has(key)) metas.set(key, value);
            break;
          }
          case "base":
            base ??= resolveUrl(original, attr("href") ?? "") ?? undefined;
            break;
          case "title": titleTag ??= textOf(node); break;
          case "h1": heading ??= textOf(node); break;
          case "p": {
            if (content && !intro) {
              const paragraph = textOf(node);
              if (paragraph && paragraph.length >= 20) intro = paragraph;
            }
            break;
          }
          case "link": {
            const rel = attr("rel")?.toLowerCase().split(/\s+/) ?? [];
            if (rel.includes("icon") || rel.includes("apple-touch-icon")) icon ??= attr("href");
            if (rel.includes("canonical")) canonical ??= attr("href");
            if (rel.includes("image_src")) picture ??= attr("href");
            break;
          }
          case "img": {
            // Last resort only, for actual article pictures. Skip small icons,
            // decorative assets, lazy placeholders and tracking pixels.
            if (hero || !content || attr("aria-hidden") === "true") break;
            const width = parseInt(attr("width") || "0", 10);
            const height = parseInt(attr("height") || "0", 10);
            const src = attr("data-src") || attr("src");
            if (!src || /^(?:data|blob):/i.test(src) || (width && width < 180) || (height && height < 90)) break;
            if (/(?:^|[\/._-])(?:logo|avatar|icon|pixel|badge|emoji)(?:[\/._-]|$)/i.test(src)) break;
            if (width >= 240 || attr("fetchpriority") === "high" || attr("itemprop") === "image" || attr("alt")) hero = src;
            break;
          }
        }
      }
      for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push([node.childNodes[i], content]);
    }

    const text = (key: string) => clean(metas.get(key));
    const link = (value?: string) => resolveUrl(base ?? original, value ?? "") ?? undefined;
    const title = text("og:title") ?? text("twitter:title") ?? titleTag ?? article?.title ?? heading;
    const description = text("og:description") ?? text("twitter:description") ??
      text("description") ?? article?.description ?? intro;
    const image = ["og:image", "og:image:url", "og:image:secure_url", "twitter:image", "twitter:image:src", "image"]
      .map(key => link(metas.get(key))).find(Boolean) ?? link(picture) ?? link(article?.image) ?? link(hero);
    const favicon = link(icon);
    const siteName = text("og:site_name") ?? text("application-name");
    const url = link(metas.get("og:url")) ?? link(canonical) ?? resolveUrl(undefined, original ?? "");
    return {
      ...(title && { title }), ...(description && { description }),
      ...(image && { image }), ...(favicon && { favicon }),
      ...(siteName && { siteName }), ...(url && { url }),
    };
  } catch {
    return {};
  }
}

/** Truncate one text field to `max` characters, appending an ellipsis if cut. */
function capText(value: string | undefined, max: number): string | undefined {
  if (value === undefined || max <= 0) return undefined;
  if (value.length <= max) return value;
  if (max === 1) return "\u2026";
  return `${value.slice(0, max - 1).replace(/\s+$/, "")}\u2026`;
}

/**
 * Fit preview metadata to a fixed character budget. The prose fields (`title`,
 * `description`, `siteName`) are capped at `options.max` characters with a
 * trailing `…` when cut; URL-valued fields (`image`, `favicon`, `url`) are
 * preserved intact so links stay valid. A `max` of `0` (or less) drops the
 * prose fields entirely. Pure: returns a new object and never mutates or throws.
 */
export function truncateMeta(meta: LinkPreviewMeta, options: TruncateMetaOptions): LinkPreviewMeta {
  if (meta === null || typeof meta !== "object") return {};
  const raw = options?.max;
  if (typeof raw !== "number" || !Number.isFinite(raw)) return { ...meta };
  const max = Math.floor(raw);
  return {
    ...meta,
    title: capText(meta.title, max),
    description: capText(meta.description, max),
    siteName: capText(meta.siteName, max),
  };
}
