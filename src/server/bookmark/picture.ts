import { readBodyBytes } from "@/lib/body-limit";
import { safeImageUrl } from "@/lib/embeds";
import { safeFetchGuarded, type HostResolver } from "@/lib/feed-guard";
import { isSvgSafe } from "@/lib/svg-safety";

type Kind = "icon" | "image";
const png = (b: Buffer) => b.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));

/** ICO files may contain PNGs or uncompressed, bottom-up BGRA bitmaps.
 * Extract only those two bounded formats. Never serve the original file. */
function iconFrame(file: Buffer) {
  const count = file.readUInt16LE(4);
  if (count > 64 || file.length < 6 + 16 * count) return;
  const entries = Array.from({ length: count }, (_, i) => 6 + 16 * i);
  for (const start of entries.sort((a, b) => (file[b] || 256) - (file[a] || 256))) {
    const width = file[start] || 256,
      height = file[start + 1] || 256;
    const offset = file.readUInt32LE(start + 12);
    const frame = file.subarray(offset, offset + file.readUInt32LE(start + 8));
    if (png(frame)) return { bytes: frame };
    if (
      frame.length < 40 + width * height * 4 ||
      frame.readUInt32LE() !== 40 ||
      frame.readUInt32LE(4) !== width ||
      frame.readUInt32LE(8) !== height * 2 ||
      frame.readUInt16LE(14) !== 32 ||
      frame.readUInt32LE(16) !== 0
    )
      continue;
    const bytes = Buffer.alloc(width * height * 4);
    let opaque = false;
    for (let i = 0; i < width * height; i++) {
      const j = 40 + ((height - 1 - Math.floor(i / width)) * width + (i % width)) * 4;
      bytes[i * 4] = frame[j + 2];
      bytes[i * 4 + 1] = frame[j + 1];
      bytes[i * 4 + 2] = frame[j];
      bytes[i * 4 + 3] = frame[j + 3];
      if (frame[j + 3]) opaque = true;
    }
    if (opaque) return { bytes, raw: { width, height, channels: 4 as const } };
  }
}

function pictureBytes(bytes: Buffer, mime: string, kind: Kind) {
  if (bytes.length < 12) return;
  if (kind === "icon" && bytes.readUInt32LE() === 0x00010000) return iconFrame(bytes);
  const header = bytes.toString("latin1", 0, 12);
  if (
    png(bytes) ||
    header.startsWith("\xff\xd8\xff") ||
    /^GIF8[79]a/.test(header) ||
    (header.startsWith("RIFF") && header.endsWith("WEBP")) ||
    /^ftypavi[fs]$/.test(header.slice(4))
  )
    return { bytes };
  if (mime === "image/svg+xml" && bytes.length <= 128 * 1024) {
    const svg = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (isSvgSafe(svg)) return { bytes };
  }
}

/** No remote image URL from markup is ever passed through to the webview.
 * Revalidate each hop, cap bytes and decoded pixels, discard metadata and
 * animation, and keep a small static rendition in workspace storage. */
export async function bookmarkPicture(
  source: string | undefined,
  kind: Kind,
  resolve: HostResolver,
  signal: AbortSignal,
  rendition: "preview" | "article" = "preview",
) {
  const url = safeImageUrl(source);
  if (!url || url.length > 8192) return null;
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password) return null;
    const result = await safeFetchGuarded(
      url,
      {
        signal,
        headers: {
          "user-agent": "JarvisBot/1.0 (+link-preview)",
          accept: "image/*",
          "accept-encoding": "identity",
        },
      },
      { resolve, allowDevLoopback: false },
    );
    if (!result.ok) return null;
    const { response } = result;
    const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
    if (!response.ok || !mime.startsWith("image/")) {
      await response.body?.cancel();
      return null;
    }
    const limit = (kind === "image" ? 4096 : 512) * 1024;
    const input = pictureBytes(Buffer.from(await readBodyBytes(response, limit)), mime, kind);
    if (!input) return null;
    signal.throwIfAborted();
    const sharp = (await import("sharp")).default;
    const src = sharp(input.bytes, {
      limitInputPixels: 20_000_000,
      failOn: "error",
      pages: 1,
      ...("raw" in input ? { raw: input.raw } : {}),
    });
    const { width, height } = await src.metadata();
    if (kind === "image" && (width < 96 || height < 48)) return null;
    const icon = kind === "icon";
    const thumbnail = await src
      .rotate()
      .resize(icon ? 40 : rendition === "article" ? 1800 : 540, icon ? 40 : rendition === "article" ? 4096 : 320, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: icon ? 90 : 80 })
      .timeout({ seconds: 2 })
      .toBuffer();
    return signal.aborted ? null : thumbnail;
  } catch {
    // An unavailable, blocked or malformed image never costs the link its text.
    return null;
  }
}
