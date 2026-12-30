import { XPostError, xPostLink } from "@/lib/x-post";
import type { RichNode } from "@/lib/blocks";

type Row = Record<string, unknown>;
const record = (x: unknown): Row =>
  x && typeof x === "object" && !Array.isArray(x) ? (x as Row) : {};
const rows = (x: unknown): Row[] => (Array.isArray(x) ? x.map(record) : []);
const str = (x: unknown) =>
  typeof x === "string" ? x.replace(/\0/g, "").replace(/\r\n?/g, "\n") : "";
const line = (x: unknown) => str(x).replace(/\s+/g, " ").trim();

export type Picture = {
  kind: "photo" | "avatar";
  path: string;
  target: RichNode;
};
export const videoLabels = [
  "在 X 查看原帖中的视频或动图",
  "Watch the video or GIF on X",
] as const;
export type XDocument = {
  videos: {
    id: string;
    items: unknown[];
    parent: RichNode;
    fallback: RichNode;
  }[];
  block: RichNode;
  pictures: Picture[];
  photos: number;
};

/** The server constructs media requests from these paths on one fixed CDN.
 * Ignore all supplied query strings, credentials, ports and other hosts. */
export function picturePath(input: unknown, kind: Picture["kind"]) {
  try {
    const url = new URL(str(input));
    if (url.origin !== "https://pbs.twimg.com" || url.username || url.password)
      return "";
    const path = url.pathname;
    if (kind === "avatar")
      return /^\/profile_images\/\d{1,22}\/[\w-]{1,120}\.(?:jpe?g|png|webp)$/i.test(
        path,
      )
        ? path
        : "";
    if (/^\/media\/[\w-]{1,120}\.(?:jpe?g|png|webp)$/i.test(path)) return path;
    const format = url.searchParams.get("format") || "";
    return /^\/media\/[\w-]{1,120}$/.test(path) &&
      /^(?:jpg|png|webp)$/.test(format)
      ? path + "." + format
      : "";
  } catch {
    return "";
  }
}

function text(value: string, href?: string): RichNode {
  const node: RichNode = { type: "text", text: value };
  if (href && /^https?:\/\//i.test(href) && href.length <= 2048) {
    try {
      const url = new URL(href);
      if (!url.username && !url.password)
        node.marks = [
          { type: "link", attrs: { href: url.href, target: "_blank" } },
        ];
    } catch {
      /* Preserve the label as text. */
    }
  }
  return node;
}

function linkedLine(value: string) {
  const parts: RichNode[] = [];
  let end = 0;
  for (const hit of value.matchAll(/https?:\/\/[^\s<>"，。！？、]+/gi)) {
    const url = hit[0].replace(/[.!?,;:）】]+$/g, "");
    if (hit.index > end) parts.push(text(value.slice(end, hit.index)));
    parts.push(text(url, url));
    end = hit.index + url.length;
  }
  if (end < value.length) parts.push(text(value.slice(end)));
  return parts;
}

function paragraphs(value: string): RichNode[] {
  return value
    .trim()
    .split(/\n{2,}/)
    .filter(Boolean)
    .map((chunk) => ({
      type: "paragraph",
      content: chunk
        .split("\n")
        .flatMap((s, i) => [
          ...(i ? [{ type: "hardBreak" }] : []),
          ...linkedLine(s),
        ]),
    }));
}

function articleBlocks(
  article: Row,
  blocks: RichNode[],
  photo: (item: Row) => void,
) {
  const content = record(article.content);
  const sections = rows(content.blocks);
  if (!sections.length) throw new XPostError("unavailable");
  const entities = new Map(
    rows(content.entityMap).map((row) => [String(row.key), record(row.value)]),
  );
  const media = rows(article.media_entities);
  const embedded = new Set<string>();
  const insert = (item: Row) => {
    const info = record(item.media_info);
    if (info.__typename && info.__typename !== "ApiImage") return;
    const url = str(info.original_img_url);
    if (!url || embedded.has(url)) return;
    embedded.add(url);
    photo({ url, alt_text: info.alt_text ?? item.alt_text });
  };
  insert(record(article.cover_media));
  const title = line(article.title);
  if (title)
    blocks.push({
      type: "heading",
      attrs: { level: 1 },
      content: [text(title)],
    });
  let n = 0;
  for (const section of sections) {
    const value = str(section.text);
    const ranges = rows(section.entityRanges);
    if (section.type === "atomic") {
      for (const range of ranges) {
        const entity = entities.get(String(range.key));
        const data = record(entity?.data);
        if (entity?.type === "DIVIDER") blocks.push({ type: "horizontalRule" });
        else if (entity?.type === "MEDIA") {
          for (const ref of rows(data.mediaItems)) {
            const item = media.find(
              (m) => m.media_id === ref.mediaId || m.id === ref.mediaId,
            );
            if (item) insert(item);
          }
        } else if (entity?.type === "MARKDOWN") {
          const md = str(data.markdown);
          const code = /^```([^\n]*)\n([\s\S]*?)\n?```\s*$/.exec(md);
          if (code?.[2])
            blocks.push({
              type: "codeBlock",
              attrs: { language: code[1].trim() || "plaintext" },
              content: [text(code[2])],
            });
          else blocks.push(...paragraphs(md));
        } else if (
          entity?.type === "TWEET" &&
          /^\d{1,20}$/.test(str(data.tweetId))
        ) {
          blocks.push(
            ...paragraphs("https://x.com/i/web/status/" + data.tweetId),
          );
        }
      }
      continue;
    }
    if (!value.trim()) continue;
    const inlines: RichNode[] = [];
    n = section.type === "ordered-list-item" ? n + 1 : 0;
    if (n) inlines.push(text(n + ". "));
    if (section.type === "unordered-list-item") inlines.push(text("• "));
    let offset = 0;
    for (const range of ranges) {
      const entity = entities.get(String(range.key));
      const start = Number(range.offset),
        end = start + Number(range.length);
      if (
        entity?.type !== "LINK" ||
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < offset ||
        end <= start ||
        end > value.length
      )
        continue;
      if (start > offset) inlines.push(text(value.slice(offset, start)));
      inlines.push(text(value.slice(start, end), str(record(entity.data).url)));
      offset = end;
    }
    if (offset < value.length) inlines.push(...linkedLine(value.slice(offset)));
    blocks.push(
      str(section.type).startsWith("header-")
        ? {
            type: "heading",
            attrs: { level: section.type === "header-three" ? 3 : 2 },
            content: inlines,
          }
        : { type: "paragraph", content: inlines },
    );
  }
  // Earlier payloads omit inline placement information.
  for (const item of media) insert(item);
}

export function parseXPost(
  payload: unknown,
  id: string,
  zh: boolean,
  textOnly = false,
): XDocument {
  const root = record(record(payload).status);
  if (root.id !== id) throw new XPostError("unavailable");
  const pictures: Picture[] = [];
  const videos: XDocument["videos"] = [];
  let photos = 0;
  function append(post: Row, quoted: boolean): RichNode | null {
    const content: RichNode[] = [];
    const author = record(post.author);
    const handle = str(author.screen_name);
    const link = xPostLink(
      "https://x.com/" + handle + "/status/" + str(post.id),
    );
    if (!link || !/^\w{1,15}$/.test(handle) || author.protected === true)
      throw new XPostError("unavailable");
    const name = (line(author.name) || handle).slice(0, 100);
    const date = new Date(str(post.created_at));
    const stamp = Number.isNaN(date.getTime()) ? "" : date.toISOString();
    const article = record(post.article);
    const block: RichNode = {
      type: "xPost",
      attrs: { url: link.url, author: name, publishedAt: stamp, quoted },
      content,
    };
    const avatar = picturePath(author.avatar_url, "avatar");
    if (avatar && !textOnly)
      pictures.push({ kind: "avatar", path: avatar, target: block });
    const photo = (item: Row) => {
      if (textOnly) return;
      const path = picturePath(item.url, "photo");
      if (!path) throw new XPostError("picture");
      if (++photos > 32) throw new XPostError("large");
      const alt =
        line(item.altText ?? item.alt_text ?? item.description).slice(
          0,
          1000,
        ) ||
        (zh
          ? "@" + handle + " 的配图 " + photos
          : "Photo " + photos + " by @" + handle);
      const image: RichNode = {
        type: "image",
        attrs: { alt, mediaType: "image" },
      };
      pictures.push({ kind: "photo", path, target: image });
      content.push(image);
    };
    if (post.article) articleBlocks(article, content, photo);
    else {
      // FxEmbed's text already expands URLs and removes trailing media t.co links.
      const media = record(post.media);
      content.push(...paragraphs(str(post.text)));
      const images = Array.isArray(media.photos)
        ? rows(media.photos)
        : rows(media.all).filter((m) => m.type === "photo");
      for (const picture of images) photo(picture);
      const clips = rows(media.videos);
      const items = clips.length
        ? clips
        : rows(media.all).filter((m) => m.type === "video" || m.type === "gif");
      if (items.length) {
        const fallback: RichNode = {
          type: "paragraph",
          content: [text(videoLabels[zh ? 0 : 1], link.url)],
        };
        content.push(fallback);
        videos.push({ id: link.id, items, parent: block, fallback });
      }
    }
    if (!quoted && post.quote) {
      const quote = append(record(post.quote), true);
      if (quote) content.push(quote);
    }
    if (content.length > 4000) throw new XPostError("large");
    return content.length ? block : null;
  }
  const block = append(root, false);
  if (!block) throw new XPostError("empty");
  return { block, pictures, photos, videos };
}
