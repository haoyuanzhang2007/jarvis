import { parse, type DefaultTreeAdapterTypes as Html } from "parse5";
import type { RichNode, Mark } from "@/lib/blocks";
import { webLink } from "@/lib/shelf";
import { xPostLink } from "@/lib/x-post";

export class ShelfError extends Error {}
export type Draft = {
  title: string;
  author: string;
  source: string;
  blocks: RichNode[];
  images: { url: string; target: RichNode }[];
  capture: string;
};
export function canonical(value: string) {
  if (!value) return "";
  const url = webLink(value);
  if (!url) throw new ShelfError("url");
  const x = xPostLink(url);
  if (x) return x.url;
  const u = new URL(url);
  if (/^(?:(?:www|m|music)\.)?youtube\.com$|^youtu\.be$/.test(u.hostname)) {
    const id =
      u.hostname === "youtu.be"
        ? u.pathname.slice(1)
        : u.searchParams.get("v") ||
          u.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1];
    if (!id || !/^[-\w]{11}$/.test(id)) throw new ShelfError("url");
    return "https://www.youtube.com/watch?v=" + id;
  }
  u.hash = "";
  for (const k of [...u.searchParams.keys()])
    if (/^(utm_.*|fbclid|gclid)$/i.test(k)) u.searchParams.delete(k);
  return u.href;
}
export function sourceOf(url: string) {
  if (!url) return "text";
  if (xPostLink(url)) return "X";
  const host = new URL(url).hostname;
  return host === "mp.weixin.qq.com"
    ? "WeChat"
    : host === "www.youtube.com"
      ? "YouTube"
      : "web";
}
export function paragraph(text: string): RichNode {
  return { type: "paragraph", content: [{ type: "text", text }] };
}
export function pasted(body: string, url: string): Draft {
  const lines = body.split(/\r?\n/);
  if (!lines.length || lines.every((line) => !line.trim() || webLink(line)))
    throw new ShelfError("empty");
  return {
    title: lines[0].slice(0, 80),
    author: "",
    source: sourceOf(url),
    blocks: lines.map((line) =>
      line ? paragraph(line) : { type: "paragraph" },
    ),
    images: [],
    capture: "paste",
  };
}
function attr(el: Html.Element, key: string) {
  return el.attrs.find((a) => a.name === key)?.value || "";
}
function absolute(raw: string, base: string) {
  if (!raw || raw.length > 8192) return "";
  try {
    return webLink(new URL(raw, base).href);
  } catch {
    return "";
  }
}
const skip =
  /^(script|style|noscript|svg|nav|aside|footer|form|iframe|template|button|canvas|audio|video|object)$/;
const boundary =
  /^(p|div|section|article|main|h[1-6]|blockquote|li|ul|ol|pre|figure|figcaption|tr|br|hr|address|header)$/;
function plain(el: Html.Element): string {
  return el.childNodes
    .map((n) =>
      "value" in n
        ? n.value
        : "tagName" in n && !skip.test(n.tagName)
          ? plain(n)
          : "",
    )
    .join("")
    .trim();
}
// Translate selected article nodes into editor blocks. Raw HTML, scripts and
// external image URLs never enter the stored document.
export function article(html: string, base: string): Draft {
  const doc = parse(html);
  const meta = new Map<string, string>();
  let title = "",
    author = "",
    score = 0;
  let root: Html.Element | undefined;
  function scan(node: Html.Node, depth: number) {
    if (depth > 120) throw new ShelfError("large");
    if ("tagName" in node) {
      const tag = node.tagName,
        id = attr(node, "id");
      if (skip.test(tag)) return;
      if (tag === "meta")
        meta.set(
          (attr(node, "property") || attr(node, "name")).toLowerCase(),
          attr(node, "content").trim(),
        );
      if (tag === "title" || (!title && tag === "h1") || id === "activity-name")
        title = plain(node);
      if (id === "js_name" || attr(node, "rel") === "author")
        author = plain(node);
      const rank =
        id === "js_content"
          ? 6
          : attr(node, "itemprop") === "articleBody"
            ? 5
            : tag === "article"
              ? 4
              : /\b(post-content|entry-content|article-content)\b/.test(
                    attr(node, "class"),
                  )
                ? 3
                : tag === "main"
                  ? 2
                  : tag === "body"
                    ? 1
                    : 0;
      if (rank > score) {
        root = node;
        score = rank;
      }
    }
    if ("childNodes" in node)
      for (const child of node.childNodes) scan(child, depth + 1);
  }
  scan(doc, 0);
  title = (meta.get("og:title") || title).replace(/\s+/g, " ").trim();
  const source = sourceOf(base);
  if (
    !root ||
    (source === "WeChat" && score !== 6) ||
    /^(Just a moment|Access denied|Attention required|安全验证|环境异常|您访问的页面)/i.test(
      title,
    )
  )
    throw new ShelfError("empty");
  const images: Draft["images"] = [],
    blocks: RichNode[] = [];
  let line: RichNode[] = [];
  function flush(tag: string) {
    if (!line.length) return;
    const text = line
      .map((n) => n.text)
      .join("")
      .trim();
    const heading = /^h[1-6]$/.test(tag);
    if (text && !(heading && text === title))
      blocks.push(
        heading
          ? {
              type: "heading",
              attrs: { level: Math.min(3, Number(tag[1])) },
              content: line,
            }
          : { type: "paragraph", content: line },
      );
    line = [];
  }
  function walk(node: Html.Node, tag: string, marks: Mark[]) {
    if ("value" in node) {
      const text = tag === "pre" ? node.value : node.value.replace(/\s+/g, " ");
      if (text.trim() || (line.length && text))
        line.push({ type: "text", text, ...(marks.length ? { marks } : {}) });
      return;
    }
    if (!("tagName" in node)) return;
    const t = node.tagName;
    if (
      skip.test(t) ||
      node.attrs.some((a) => a.name === "hidden") ||
      attr(node, "aria-hidden") === "true" ||
      /^(?:comments?|related-posts|social-share|ad-container|cookie-banner)$/.test(
        attr(node, "id"),
      )
    )
      return;
    if (t === "img") {
      const url = absolute(
        attr(node, "data-src") ||
          attr(node, "data-original") ||
          attr(node, "src"),
        base,
      );
      if (url) {
        flush(tag);
        const target = {
          type: "image",
          attrs: { alt: attr(node, "alt").slice(0, 500), mediaType: "image" },
        };
        images.push({ url, target });
        blocks.push(target);
      }
      return;
    }
    const separate = boundary.test(t);
    if (separate) flush(tag);
    let next = marks;
    if (t === "a") {
      const href = absolute(attr(node, "href"), base);
      if (href) next = [...marks, { type: "link", attrs: { href } }];
    }
    const style =
      t === "strong" || t === "b"
        ? "bold"
        : t === "i" || t === "em"
          ? "italic"
          : t === "code"
            ? "code"
            : "";
    if (style && !marks.some((m) => m.type === style))
      next = [...marks, { type: style }];
    if (t === "li") line.push({ type: "text", text: "• " });
    if (t === "td" && line.length) line.push({ type: "text", text: "  " });
    for (const child of node.childNodes) walk(child, separate ? t : tag, next);
    if (separate) flush(t);
  }
  walk(root, "p", []);
  flush("p");
  const body = blocks
    .flatMap((b) => b.content?.map((n) => n.text) || [])
    .join("")
    .trim();
  if (
    body.length < (score > 1 ? 18 : 60) ||
    /^(?:please enable javascript|enable javascript|请完成验证|访问过于频繁)/i.test(
      body,
    )
  )
    throw new ShelfError("empty");
  return {
    title: title || body.slice(0, 80),
    author:
      author ||
      meta.get("author") ||
      meta.get("og:site_name") ||
      new URL(base).hostname,
    source,
    blocks,
    images,
    capture: "article",
  };
}
