import { MAX_INSERT_BYTES } from "@/lib/agent-files";
import { BodyTooLargeError, readBodyBytes } from "@/lib/body-limit";
import { XPostError } from "@/lib/x-post";
import { inspectPicture } from "../agent/media-content";
import { downloadClips } from "./video";
import { parseXPost, type Picture } from "./parse";

const request = (signal: AbortSignal, accept: string): RequestInit => ({
  headers: { accept, "accept-encoding": "identity" },
  credentials: "omit",
  cache: "no-store",
  redirect: "error",
  signal,
});

// This is a fixed API client. No request uses a URL from the clipboard,
// article text, a redirect or the provider's raw response.
async function getStatus(id: string, signal: AbortSignal) {
  if (!/^[1-9]\d{0,19}$/.test(id)) throw new XPostError("link");
  try {
    const response = await fetch(
      "https://api.fxtwitter.com/2/status/" + id,
      request(
        AbortSignal.any([signal, AbortSignal.timeout(13000)]),
        "application/json",
      ),
    );
    if (
      !response.ok ||
      !response.headers.get("content-type")?.includes("application/json")
    ) {
      await response.body?.cancel();
      throw new XPostError("unavailable");
    }
    return JSON.parse(
      new TextDecoder().decode(await readBodyBytes(response, 2 * 1024 * 1024)),
    ) as unknown;
  } catch (e) {
    signal.throwIfAborted();
    throw new XPostError(
      e instanceof BodyTooLargeError ? "large" : "unavailable",
    );
  }
}

async function download(
  picture: Picture,
  id: string,
  index: number,
  signal: AbortSignal,
) {
  const { kind, path, target } = picture;
  const avatar = kind === "avatar";
  const name = "x-" + id + "-" + (avatar ? "avatar-" : "photo-") + index;
  // Only a validated raster path on pbs.twimg.com. Retain full resolution
  // whenever it fits the same size and decoding limits as AI attachments.
  for (const size of avatar ? [""] : ["?name=orig", "?name=large"]) {
    signal.throwIfAborted();
    try {
      const response = await fetch(
        "https://pbs.twimg.com" + path + size,
        request(
          AbortSignal.any([signal, AbortSignal.timeout(avatar ? 3500 : 9500)]),
          "image/jpeg,image/png,image/webp",
        ),
      );
      const mime = response.headers
        .get("content-type")
        ?.split(";")[0]
        .toLowerCase();
      if (!response.ok || !mime || !/^image\/(jpeg|png|webp)$/.test(mime)) {
        await response.body?.cancel();
        continue;
      }
      const bytes = Buffer.from(
        await readBodyBytes(response, avatar ? 512 * 1024 : MAX_INSERT_BYTES),
      );
      const ext = mime === "image/jpeg" ? "jpg" : mime.slice(6);
      const filename = name + "." + ext;
      await inspectPicture(filename, bytes, signal);
      return { target, kind, name: filename, bytes, ext, mime };
    } catch {
      signal.throwIfAborted();
    }
  }
  if (!avatar) throw new XPostError("picture");
  return null;
}

export async function loadXPost(
  id: string,
  zh: boolean,
  textOnly: boolean,
  signal: AbortSignal,
) {
  const { videos, ...doc } = parseXPost(
    await getStatus(id, signal),
    id,
    zh,
    textOnly,
  );
  const files = [];
  let bytes = 0;
  for (let i = 0; i < doc.pictures.length; i += 3) {
    const batch = await Promise.all(
      doc.pictures
        .slice(i, i + 3)
        .map((item, j) => download(item, id, i + j, signal)),
    );
    for (const asset of batch) {
      if (!asset) continue;
      bytes += asset.bytes.length;
      if (bytes > 40 * 1024 * 1024) throw new XPostError("large");
      files.push(asset);
    }
  }
  if (!textOnly && videos.length) {
    const timer = AbortSignal.any([signal, AbortSignal.timeout(16000)]);
    for (const { id: postId, items, parent, fallback } of videos) {
      const clips = await downloadClips(
        items,
        postId,
        timer,
        40 * 1024 * 1024 - bytes,
      ).catch(() => []);
      signal.throwIfAborted();
      if (!clips.length) continue;
      const content = parent.content!;
      content.splice(
        content.indexOf(fallback),
        1,
        ...clips.map((c) => c.target),
      );
      files.push(...clips);
      for (const clip of clips) bytes += clip.bytes.length;
    }
  }
  return { ...doc, files };
}

export async function loadMissingClips(id: string, signal: AbortSignal) {
  const { videos } = parseXPost(await getStatus(id, signal), id, false, true);
  const group = videos.find((v) => v.id === id);
  return group ? downloadClips(group.items, id, signal, 40 * 1024 * 1024) : [];
}
