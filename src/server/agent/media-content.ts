import { extname } from "node:path";
import type { ToolImage } from "@/server/codex/session";
import {
  attachmentFormat,
  attachmentLimit,
  MAX_INSERT_BYTES,
  mediaAttachment,
  officeFormat,
} from "@/lib/agent-files";
import { mimeForExt } from "@/lib/file-type";
import { readZipDirectory } from "@/lib/zip-archive";
import { check, ToolError } from "./common";

const unsupported =
  "Unsupported or damaged attachment. Choose a supported original, up to 10 MB.";
const formatOf = (name: string) => extname(name).slice(1).toLowerCase();
const maxPixels = 40_000_000;
const codecs: Record<string, string> = {
  jpg: "jpeg",
  jpeg: "jpeg",
  png: "png",
  gif: "gif",
  avif: "heif",
  webp: "webp",
};

/** Reject mislabeled files before a native decoder or the asset store sees
 * the bytes. In particular, don't pass active/vector formats to an image
 * loader even if a selected filename happens to end with .png. */
function mediaHeader(ext: string, bytes: Buffer) {
  const matches = (text: string, offset = 0) =>
    bytes
      .subarray(offset, offset + text.length)
      .equals(Buffer.from(text, "latin1"));
  switch (ext) {
    case "jpeg":
    case "jpg":
      return matches("\xff\xd8\xff");
    case "png":
      return matches("\x89PNG\r\n\x1a\n");
    case "gif":
      return matches("GIF87a") || matches("GIF89a");
    case "webp":
      return matches("RIFF") && matches("WEBP", 8);
    case "avif":
      return matches("ftyp", 4) && (matches("avif", 8) || matches("avis", 8));
    case "mov":
    case "mp4":
    case "m4a":
      return matches("ftyp", 4);
    case "webm":
      return matches("\x1a\x45\xdf\xa3");
    case "wav":
      return matches("RIFF") && matches("WAVE", 8);
    case "flac":
      return matches("fLaC");
    case "ogg":
      return matches("OggS");
    case "mp3":
    case "aac":
      return (
        matches("ID3") || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
      );
    default:
      return false;
  }
}

/** Decode just the first frame and discard EXIF, location and color profile
 * metadata from the preview. The copy inserted into a page remains lossless. */
export async function inspectPicture(
  name: string,
  bytes: Buffer,
  signal?: AbortSignal,
) {
  const ext = formatOf(name);
  check(
    mediaAttachment(name) === "image" &&
      bytes.length <= MAX_INSERT_BYTES &&
      mediaHeader(ext, bytes),
    unsupported,
  );
  signal?.throwIfAborted();
  try {
    const sharp = (await import("sharp")).default;
    const input = sharp(bytes, {
      limitInputPixels: maxPixels,
      failOn: "error",
      pages: 1,
    });
    const info = await input.metadata();
    check(
      info.format === codecs[ext] &&
        info.width &&
        info.height &&
        info.width * info.height <= maxPixels,
      unsupported,
    );
    signal?.throwIfAborted();
    const make = async (size: number) =>
      input
        .clone()
        .rotate()
        .resize(size, size, { fit: "inside", withoutEnlargement: true })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 88 })
        .toBuffer();
    let preview = await make(1600);
    if (preview.length > 2_000_000) preview = await make(1080);
    check(preview.length && preview.length <= 2_000_000, unsupported);
    signal?.throwIfAborted();
    const image: ToolImage = {
      mimeType: "image/jpeg",
      data: preview.toString("base64"),
    };
    return {
      image,
      value: {
        name,
        width: info.autoOrient?.width ?? info.width,
        height: info.autoOrient?.height ?? info.height,
        ...(info.pages && info.pages > 1 ? { firstFrameOnly: true } : {}),
      },
    };
  } catch (error) {
    signal?.throwIfAborted();
    throw error instanceof ToolError ? error : new ToolError(unsupported);
  }
}

export async function verifyAttachment(
  name: string,
  bytes: Buffer,
  signal?: AbortSignal,
) {
  const format = attachmentFormat(name);
  const given = formatOf(name);
  const ext = ["mdown", "markdown"].includes(given) ? "md" : given;
  const media = mediaAttachment(name);
  check(
    format &&
      bytes.length > 0 &&
      bytes.length <= Math.min(MAX_INSERT_BYTES, attachmentLimit(name)),
    unsupported,
  );
  if (media) check(mediaHeader(ext, bytes), unsupported);
  if (media === "image") await inspectPicture(name, bytes, signal);
  if (format === "pdf")
    check(bytes.subarray(0, 5).toString("latin1") === "%PDF-", unsupported);
  const office = officeFormat(name);
  if (office || format === "zip") {
    const zip = readZipDirectory(bytes);
    check(zip.ok && zip.entries.length <= 3500, unsupported);
    if (office) {
      const root = {
        docx: "word/document.xml",
        xlsx: "xl/workbook.xml",
        pptx: "ppt/presentation.xml",
      }[office];
      check(
        zip.entries.some((e) => e.name === root),
        unsupported,
      );
    }
  }
  return {
    ext,
    mime: mimeForExt(ext),
    kind: media ?? (format === "pdf" ? "pdf" : "file"),
  } as const;
}
