/**
 * What the generalised media node view renders. The node type stays `image`
 * (so `setImage()`, stored documents and HTML parsing are untouched); the kind
 * only decides which element the node view paints.
 */
export type MediaKind = "image" | "video" | "audio" | "file";

const MEDIA_KINDS: readonly MediaKind[] = ["image", "video", "audio", "file"];

const VIDEO_EXTENSION = /\.(mp4|m4v|webm|ogv|mov)$/;
const AUDIO_EXTENSION = /\.(mp3|wav|m4a|aac|oga|ogg|flac)$/;
const IMAGE_EXTENSION = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico|tiff?)$/;
const FILE_EXTENSION =
  /\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|csv|tsv|txt|md|json|zip|rar|7z|tar|gz)$/;

/** Normalise a stored `mediaType` (an explicit declaration wins over the URL). */
export function mediaKindAttr(value: unknown): MediaKind | null {
  return typeof value === "string" &&
    (MEDIA_KINDS as readonly string[]).includes(value)
    ? (value as MediaKind)
    : null;
}

/** Lower-case path of a src, without query string or fragment. */
function srcPath(src: string): string {
  return src.split(/[?#]/)[0].toLowerCase();
}

/**
 * Decide how to render a media node: an explicit `mediaType` wins, otherwise
 * infer from the URL extension. Anything unrecognised stays an image, so the
 * existing upload/setImage path keeps rendering exactly as before.
 */
export function mediaKindOf(src: string, explicit?: unknown): MediaKind {
  const forced = mediaKindAttr(explicit);
  if (forced) return forced;
  const path = srcPath(src);
  if (VIDEO_EXTENSION.test(path)) return "video";
  if (AUDIO_EXTENSION.test(path)) return "audio";
  if (IMAGE_EXTENSION.test(path)) return "image";
  if (FILE_EXTENSION.test(path)) return "file";
  return "image";
}

/** Best-effort display name for a file block, taken from the URL's last segment. */
export function fileNameOf(src: string): string {
  const segment = src.split(/[?#]/)[0].split("/").filter(Boolean).pop();
  if (!segment) return src;
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
