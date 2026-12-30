import { randomUUID } from "node:crypto";
import type { Browser, Page } from "playwright";
import { prisma } from "@/lib/db";
import { readBodyBytes } from "@/lib/body-limit";
import { MAX_INSERT_BYTES } from "@/lib/agent-files";
import { parsePageContent } from "@/lib/validation";
import { conversationsFromHTML } from "@/lib/chat-import/html";
import { conversationCard } from "@/lib/chat-import/document";
import { ImportProblem, object, shareURL } from "@/lib/chat-import/transcript";
import {
  chatTable,
  inlinePicture,
  type ResolvedMedia,
  type ShareAsset,
} from "@/lib/chat-import/media";
import { AssetBatch } from "./agent/asset-batch";
import { inspectPicture } from "./agent/media-content";
import { canFileIn, type DestinationActor } from "./page-destination";

const maxBytes = 64 * 1024 * 1024;
const maxFiles = 96;

// References come only from visible attachments in this same public response.
// File IDs never cross the IPC boundary or become part of the saved document.
export function publicMedia(html: string, source: string) {
  const assets: ShareAsset[] = [];
  const [chat] = conversationsFromHTML(html, false, (file, turn, slot) => {
    const kind = file.kind;
    if (kind !== "image" && kind !== "table") return;
    const ref = object(kind === "image" ? file.sharedImage : file.target);
    const id = kind === "image" ? ref.fileId : file.fileId;
    if (
      ref.publicShareId !== source.slice(-36) ||
      typeof id !== "string" ||
      !/^file[-_][a-zA-Z0-9_-]{8,100}$/.test(id) ||
      assets.length >= maxFiles
    )
      return;
    assets.push({
      turn,
      slot,
      kind,
      id,
      title: typeof file.name === "string" ? file.name.slice(0, 140) : "",
    });
  });
  if (!chat) throw new ImportProblem("unavailable");
  return { chat: { ...chat, source }, assets };
}

export function downloadInfo(raw: unknown) {
  const data = object(raw);
  if (
    data.status !== "success" ||
    typeof data.download_url !== "string" ||
    data.download_url.length > 8192
  )
    return;
  let url;
  try {
    url = new URL(data.download_url);
  } catch {
    return;
  }
  if (
    url.protocol !== "https:" ||
    !/^(?:files\d*|sdmntpr[a-z0-9]{2,32})\.oaiusercontent\.com$/.test(
      url.hostname,
    ) ||
    url.username ||
    url.password ||
    url.port ||
    url.hash
  )
    return;
  const size = data.file_size_bytes;
  if (
    typeof size !== "number" ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > MAX_INSERT_BYTES
  )
    return;
  return { url, size };
}

// Chromium is a disposable HTTP reader. No scripts, subresources, origin
// changes, persistent profile, uploads or redirects are allowed.
async function read(page: Page, url: string, limit: number, referer?: string) {
  const res = await page.goto(url, {
    waitUntil: "commit",
    timeout: 14500,
    referer,
  });
  if (
    !res ||
    res.status() !== 200 ||
    res.url() !== url ||
    Number(res.headers()["content-length"]) > limit
  )
    return;
  const bytes = await res.body();
  if (bytes.length <= limit) return bytes.toString("utf8");
}

type Photo = { asset: ShareAsset; bytes: Buffer; ext: string; mime: string };
async function fetchMedia(source: string, signal: AbortSignal) {
  const { chromium } = await import("playwright");
  const browser: Browser = await chromium.launch({
    headless: true,
    chromiumSandbox: true,
    timeout: 18000,
  });
  const close = () => {
    void browser.close().catch(() => {});
  };
  signal.addEventListener("abort", close, { once: true });
  const media: ResolvedMedia = new Map();
  const photos: Photo[] = [];
  try {
    signal.throwIfAborted();
    const ctx = await browser.newContext({
      javaScriptEnabled: false,
      serviceWorkers: "block",
      acceptDownloads: false,
    });
    const allowed = new Set([source]);
    await ctx.route("**/*", (route) => {
      const r = route.request();
      return r.method() === "GET" &&
        r.isNavigationRequest() &&
        !r.redirectedFrom() &&
        allowed.has(r.url())
        ? route.continue()
        : route.abort();
    });
    const first = await ctx.newPage();
    const html = await read(first, source, 12 * 1024 * 1024);
    if (!html) throw new ImportProblem("unavailable");
    const { chat, assets } = publicMedia(html, source);
    const prefix =
      "https://chatgpt.com/backend-anon/share/" + source.slice(-36) + "/file/";
    let next = 0,
      budget = maxBytes;
    async function worker(page: Page) {
      while (next < assets.length) {
        signal.throwIfAborted();
        const asset = assets[next++];
        const url = prefix + asset.id;
        allowed.add(url);
        try {
          const body = await read(page, url, 32768, source);
          const info = body && downloadInfo(JSON.parse(body));
          if (
            !info ||
            info.size > budget ||
            (asset.kind === "table" && info.size > 180000)
          )
            continue;
          budget -= info.size;
          const res = await fetch(info.url, {
            credentials: "omit",
            redirect: "error",
            cache: "no-store",
            signal: AbortSignal.any([signal, AbortSignal.timeout(12500)]),
          });
          let mime =
            res.headers
              .get("content-type")
              ?.split(";")[0]
              .trim()
              .toLowerCase() ?? "";
          if (
            !res.ok ||
            Number(res.headers.get("content-length")) > info.size
          ) {
            await res.body?.cancel();
            continue;
          }
          const bytes = Buffer.from(await readBodyBytes(res, info.size));
          if (bytes.length !== info.size) continue;
          // Some regional file responses omit Content-Type. A signature
          // selects a decoder only. inspectPicture still checks and decodes it.
          if (
            asset.kind === "image" &&
            (!mime || mime === "application/octet-stream")
          ) {
            const header = bytes.subarray(0, 12).toString("hex");
            if (header.startsWith("89504e470d0a1a0a")) mime = "image/png";
            else if (header.startsWith("ffd8ff")) mime = "image/jpeg";
            else if (/^52494646.{8}57454250$/.test(header)) mime = "image/webp";
          }
          if (asset.kind === "image" && /^image\/(png|jpeg|webp)$/.test(mime)) {
            const ext = mime === "image/jpeg" ? "jpg" : mime.slice(6);
            await inspectPicture("chat." + ext, bytes, signal);
            photos.push({ asset, bytes, mime, ext });
          } else if (
            asset.kind === "table" &&
            /^(?:text\/(?:csv|tab-separated-values|plain)|application\/csv)$/.test(
              mime,
            )
          ) {
            const node = chatTable(
              new TextDecoder("utf8", { fatal: true }).decode(bytes),
              mime === "text/tab-separated-values",
            );
            const slots = media.get(asset.turn) ?? new Map();
            slots.set(asset.slot, node);
            media.set(asset.turn, slots);
          }
        } catch {
          signal.throwIfAborted();
        }
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(5, assets.length) }, async (_, i) =>
        worker(i ? await ctx.newPage() : first),
      ),
    );
    return { chat, media, photos };
  } finally {
    signal.removeEventListener("abort", close);
    await browser.close().catch(() => {});
  }
}

let busy = false;
export async function prepareShareMedia(
  actor: DestinationActor,
  pageId: string,
  url: string,
  zh: boolean,
  signal: AbortSignal,
) {
  const source = shareURL(url);
  if (!source || !(await canFileIn(actor, pageId, "PAGE")))
    throw new ImportProblem("denied");
  if (busy) throw new ImportProblem("unavailable");
  busy = true;
  const batch = new AssetBatch(actor);
  let saved = false;
  try {
    const { chat, media, photos } = await fetchMedia(source, signal);
    if (!photos.length && !media.size) return null;
    signal.throwIfAborted();
    const block = await prisma.$transaction(
      async (tx) => {
        if (!(await canFileIn(actor, pageId, "PAGE", tx)))
          throw new ImportProblem("denied");
        for (const { asset, bytes, mime, ext } of photos) {
          signal.throwIfAborted();
          const name =
            "ChatGPT-" + (asset.turn + 1) + "-" + (asset.slot + 1) + "." + ext;
          const { url } = await batch.copy(tx, pageId, name, bytes, ext, mime);
          const slots = media.get(asset.turn) ?? new Map();
          slots.set(asset.slot, {
            type: "image",
            attrs: {
              id: "blk_" + randomUUID(),
              src: url,
              alt: name,
              mediaType: "image",
              align: "right",
            },
          });
          media.set(asset.turn, slots);
        }
        const item = conversationCard(chat, zh, media);
        if (
          !parsePageContent(JSON.stringify({ type: "doc", content: [item] })).ok
        )
          throw new ImportProblem("large");
        signal.throwIfAborted();
        return item;
      },
      { timeout: 30000 },
    );
    saved = true;
    return block;
  } finally {
    busy = false;
    await batch.finish(saved);
  }
}

/** The client sends just the explicitly imported illustration URLs. No private
 * conversation URL, pasted message, cookies or referrer are sent to the CDN. */
export async function importIllustrations(
  actor: DestinationActor,
  pageId: string,
  urls: unknown,
  signal: AbortSignal,
) {
  if (
    !Array.isArray(urls) ||
    !urls.length ||
    urls.length > 16 ||
    !urls.every(inlinePicture)
  )
    throw new ImportProblem("format");
  if (!(await canFileIn(actor, pageId, "PAGE")))
    throw new ImportProblem("denied");
  const batch = new AssetBatch(actor);
  let saved = false;
  try {
    const copies: (string | null)[] = Array(urls.length).fill(null);
    const pictures: { i: number; bytes: Buffer; mime: string; ext: string }[] =
      [];
    let left = maxBytes;
    for (const [i, url] of urls.entries()) {
      signal.throwIfAborted();
      if (!left) break;
      try {
        const response = await fetch(url, {
          redirect: "error",
          credentials: "omit",
          cache: "no-store",
          signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
          headers: { accept: "image/webp,image/png,image/jpeg" },
        });
        const mime = response.headers.get("content-type")?.split(";")[0] ?? "";
        if (!response.ok || !/^image\/(webp|png|jpeg)$/.test(mime)) {
          await response.body?.cancel();
          continue;
        }
        const bytes = Buffer.from(
          await readBodyBytes(response, Math.min(left, MAX_INSERT_BYTES)),
        );
        const ext = mime === "image/jpeg" ? "jpg" : mime.slice(6);
        await inspectPicture("inline." + ext, bytes, signal);
        left -= bytes.length;
        pictures.push({ i, bytes, mime, ext });
      } catch {
        signal.throwIfAborted();
      }
    }
    if (!pictures.length) return copies;
    await prisma.$transaction(
      async (tx) => {
        if (!(await canFileIn(actor, pageId, "PAGE", tx)))
          throw new ImportProblem("denied");
        for (const { i, bytes, mime, ext } of pictures) {
          signal.throwIfAborted();
          copies[i] = (
            await batch.copy(
              tx,
              pageId,
              "ChatGPT-" + (i + 1) + "." + ext,
              bytes,
              ext,
              mime,
            )
          ).url;
        }
        signal.throwIfAborted();
      },
      { timeout: 30000 },
    );
    saved = true;
    return copies;
  } finally {
    await batch.finish(saved);
  }
}
