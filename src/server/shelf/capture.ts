import { readBodyBytes } from "@/lib/body-limit";
import type { RichNode } from "@/lib/blocks";
import { safeFetchGuarded, type HostResolver } from "@/lib/feed-guard";
import { xPostLink, XPostError } from "@/lib/x-post";
import { loadXPost } from "../x-post/load";
import { previewResolver } from "../bookmark/resolve";
import { bookmarkPicture } from "../bookmark/picture";
import {
  article,
  paragraph,
  pasted,
  ShelfError,
  sourceOf,
  type Draft,
} from "./parse";

type FilePart = {
  target: RichNode;
  kind: string;
  name: string;
  bytes: Buffer;
  ext: string;
  mime: string;
};
export type Capture = Draft & { files: FilePart[] };
async function download(
  url: string,
  resolve: HostResolver,
  signal: AbortSignal,
  captions = false,
) {
  const res = await safeFetchGuarded(
    url,
    {
      signal,
      headers: {
        "accept-encoding": "identity",
        "user-agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      },
    },
    { resolve, allowDevLoopback: false },
  );
  if (!res.ok) throw new ShelfError("fetch");
  const { response, finalUrl } = res;
  const mime = response.headers.get("content-type") || "";
  if (
    !response.ok ||
    (!captions &&
      !/^(text\/(html|plain)|application\/xhtml\+xml)\b/i.test(mime))
  ) {
    await response.body?.cancel();
    throw new ShelfError("fetch");
  }
  const bytes = Buffer.from(await readBodyBytes(response, 5 * 1024 * 1024));
  const charset = /charset\s*=\s*["']?([\w.-]+)/i.exec(
    mime + " " + bytes.toString("latin1", 0, 1024),
  )?.[1];
  let body: string;
  try {
    body = new TextDecoder(charset).decode(bytes);
  } catch {
    body = bytes.toString("utf8");
  }
  return { body, finalUrl, plain: mime.startsWith("text/plain") };
}
// Read the JSON value only. Never evaluate script from a saved page.
export function playerData(html: string, page = false) {
  const match = page
    ? /\bytInitialData\s*=\s*\{/.exec(html)
    : /\bytInitialPlayerResponse\s*=\s*\{/.exec(html);
  if (!match) throw new ShelfError("empty");
  const start = match.index + match[0].length - 1;
  let depth = 0,
    quoted = false;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (quoted && c === "\\") {
      i++;
      continue;
    }
    if (c === '"') quoted = !quoted;
    if (!quoted && c === "{") depth++;
    if (!quoted && c === "}" && !--depth)
      return JSON.parse(html.slice(start, i + 1));
  }
  throw new ShelfError("empty");
}
export function videoInfo(html: string, id: string) {
  let data;
  try {
    data = playerData(html);
  } catch {
    data = {};
  }
  const details = data.videoDetails;
  if (details?.videoId && details.videoId !== id) throw new ShelfError("empty");
  if (details?.videoId === id && details.title && details.shortDescription)
    return data;
  // Public title and description may be in the watch page alone. Never
  // take text from a recommended video or load an embedded player.
  try {
    const page = playerData(html, true);
    const rows =
      page.contents?.twoColumnWatchNextResults?.results?.results?.contents;
    if (
      page.currentVideoEndpoint?.watchEndpoint?.videoId === id &&
      Array.isArray(rows)
    ) {
      const primary = rows.find(
        (r) => r.videoPrimaryInfoRenderer,
      )?.videoPrimaryInfoRenderer;
      const secondary = rows.find(
        (r) => r.videoSecondaryInfoRenderer,
      )?.videoSecondaryInfoRenderer;
      const title = primary?.title?.runs?.[0]?.text;
      const description = secondary?.attributedDescription?.content;
      if (typeof title === "string" && typeof description === "string") {
        return {
          ...data,
          videoDetails: {
            videoId: id,
            title,
            shortDescription: description,
            author: secondary.owner?.videoOwnerRenderer?.title?.runs?.[0]?.text,
          },
        };
      }
    }
  } catch {
    /* Missing or unavailable public page. */
  }
  return data;
}
async function video(
  html: string,
  url: string,
  resolve: HostResolver,
  signal: AbortSignal,
  zh: boolean,
): Promise<Draft> {
  const data = videoInfo(html, new URL(url).searchParams.get("v") || ""),
    v = data.videoDetails;
  if (!v?.title || v.videoId !== new URL(url).searchParams.get("v"))
    throw new ShelfError("empty");
  const description = String(v.shortDescription || "").trim();
  const blocks: RichNode[] = description
    .split(/\n+/)
    .filter(Boolean)
    .map(paragraph);
  const tracks = data.captions?.playerCaptionsTracklistRenderer?.captionTracks;
  const track =
    Array.isArray(tracks) &&
    (tracks.find((t) => t.languageCode?.startsWith(zh ? "zh" : "en")) ||
      tracks[0]);
  let captioned = false;
  if (track?.baseUrl) {
    try {
      const u = new URL(track.baseUrl);
      if (
        u.origin === "https://www.youtube.com" &&
        u.pathname === "/api/timedtext" &&
        !u.username &&
        !u.password
      ) {
        u.searchParams.set("fmt", "json3");
        const { body } = await download(
          u.href,
          resolve,
          AbortSignal.any([signal, AbortSignal.timeout(4500)]),
          true,
        );
        const events = JSON.parse(body).events;
        const lines: string[] = [];
        for (const e of events) {
          const s = e.segs
            ?.map((part: { utf8: string }) => part.utf8)
            .join("")
            .trim();
          if (s) lines.push(s);
        }
        if (lines.length) {
          captioned = true;
          blocks.push({
            type: "heading",
            attrs: { level: 2 },
            content: [{ type: "text", text: zh ? "字幕" : "Transcript" }],
          });
          for (let i = 0; i < lines.length; i += 10)
            blocks.push(paragraph(lines.slice(i, i + 10).join(" ")));
        }
      }
    } catch {
      signal.throwIfAborted();
    }
  }
  if (
    !captioned &&
    description.replace(/https?:\/\/\S+/g, "").trim().length < 12
  )
    throw new ShelfError("empty");
  const target: RichNode = {
    type: "image",
    attrs: { alt: v.title, mediaType: "image" },
  };
  blocks.unshift(target);
  return {
    title: v.title,
    source: "YouTube",
    author: String(v.author || ""),
    blocks,
    images: [
      { target, url: "https://i.ytimg.com/vi/" + v.videoId + "/hqdefault.jpg" },
    ],
    capture: captioned ? "captions" : "description",
  };
}
export async function capture(
  url: string,
  text: string,
  zh: boolean,
  signal: AbortSignal,
): Promise<Capture> {
  if (text || !url) return { ...pasted(text, url), files: [] };
  const x = xPostLink(url);
  if (x) {
    let partial = false;
    const post = await loadXPost(x.id, zh, false, signal).catch((error) => {
      if (
        !(error instanceof XPostError) ||
        !["picture", "large"].includes(error.issue)
      )
        throw error;
      partial = true;
      return loadXPost(x.id, zh, true, signal);
    });
    const author =
      String(post.block.attrs?.author || x.handle) + " @" + x.handle;
    const title =
      post.block.content
        ?.find((b) => b.content?.[0]?.text)
        ?.content?.map((t) => t.text)
        .join("")
        .slice(0, 85) || author;
    return {
      title,
      author,
      blocks: [post.block],
      files: post.files,
      images: [],
      source: "X",
      capture: partial ? "partial" : "post",
    };
  }
  const resolve = previewResolver(signal, true);
  const { body, finalUrl, plain } = await download(url, resolve, signal);
  const source = sourceOf(url);
  if (source === "WeChat" && sourceOf(finalUrl) !== source)
    throw new ShelfError("empty");
  const draft =
    source === "YouTube"
      ? await video(body, url, resolve, signal, zh)
      : plain
        ? { ...pasted(body, url), capture: "article" }
        : article(body, finalUrl);
  const files: FilePart[] = [];
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(14000)]);
  let bytes = 0;
  for (
    let i = 0;
    i < Math.min(24, draft.images.length) && !deadline.aborted;
    i += 3
  ) {
    const photos = await Promise.all(
      draft.images
        .slice(i, i + 3)
        .map((pic) =>
          bookmarkPicture(pic.url, "image", resolve, deadline, "article"),
        ),
    );
    photos.forEach((data, j) => {
      if (!data || bytes + data.length > 24 * 1024 * 1024) return;
      bytes += data.length;
      files.push({
        kind: "photo",
        name: "article-" + (i + j) + ".webp",
        bytes: data,
        ext: "webp",
        mime: "image/webp",
        target: draft.images[i + j].target,
      });
    });
  }
  const kept = new Set(files.map((f) => f.target));
  draft.blocks = draft.blocks.filter((b) => b.type !== "image" || kept.has(b));
  if (files.length < draft.images.length && draft.capture === "article")
    draft.capture = "partial";
  return { ...draft, files };
}
