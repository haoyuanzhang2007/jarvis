import { MAX_INSERT_BYTES } from "@/lib/agent-files";
import { readBodyBytes } from "@/lib/body-limit";
import type { RichNode } from "@/lib/blocks";
import { verifyAttachment } from "../agent/media-content";

// Only public MP4 paths on X's video CDN. Never follow redirects, copy
// arbitrary query parameters, or consume a remote playlist.
function variant(value: unknown) {
  if (typeof value !== "string" || value.length > 512) return;
  const match =
    /^https:\/\/video\.twimg\.com(\/(?:amplify_video|ext_tw_video|tweet_video)\/(?:\d{1,22}\/vid\/(?:avc1\/)?(\d{1,4})x(\d{1,4})\/)?[\w-]{1,120}\.mp4)(\?tag=\d{1,6})?$/.exec(
      value,
    );
  if (!match) return;
  const pixels = Number(match[2] ?? 0) * Number(match[3] ?? 0);
  if (pixels > 3840 * 2160) return;
  return {
    url: "https://video.twimg.com" + match[1] + (match[4] ?? ""),
    pixels,
  };
}

async function clip(
  item: { url?: unknown; formats?: unknown },
  name: string,
  signal: AbortSignal,
  budget: number,
) {
  const formats = Array.isArray(item.formats) ? item.formats.slice(0, 20) : [];
  const choices = [item.url, ...formats.map((f) => f?.url)]
    .map(variant)
    .filter((v) => !!v)
    .sort((a, b) => b.pixels - a.pixels);
  const urls = Array.from(new Set(choices.map((v) => v.url)));
  // Try two lower renditions when the original exceeds the attachment limit.
  for (const url of urls.slice(0, 3)) {
    signal.throwIfAborted();
    try {
      const res = await fetch(url, {
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        headers: { accept: "video/mp4", "accept-encoding": "identity" },
        signal,
      });
      if (
        res.status !== 200 ||
        res.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
          "video/mp4"
      ) {
        await res.body?.cancel();
        continue;
      }
      const bytes = Buffer.from(
        await readBodyBytes(res, Math.min(budget, MAX_INSERT_BYTES)),
      );
      if (
        Number(res.headers.get("content-length") ?? bytes.length) !==
          bytes.length ||
        bytes.length < 32 ||
        !bytes.includes(Buffer.from("moov")) ||
        !bytes.includes(Buffer.from("mdat"))
      )
        continue;
      await verifyAttachment(name, bytes, signal);
      const target: RichNode = {
        type: "image",
        attrs: { mediaType: "video", alt: name },
      };
      return {
        target,
        kind: "video" as const,
        name,
        bytes,
        ext: "mp4",
        mime: "video/mp4",
      };
    } catch {
      signal.throwIfAborted();
    }
  }
}

export async function downloadClips(
  items: unknown[],
  id: string,
  signal: AbortSignal,
  budget: number,
) {
  const files = [];
  if (!items.length || items.length > 4) return [];
  for (const [index, item] of items.entries()) {
    if (!item || typeof item !== "object" || budget <= 0) return [];
    const file = await clip(
      item,
      "x-" + id + "-video-" + index + ".mp4",
      signal,
      budget,
    );
    if (!file) return [];
    files.push(file);
    budget -= file.bytes.length;
  }
  return files;
}
