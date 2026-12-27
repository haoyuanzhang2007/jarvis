import { fileNameExt, mimeForExt } from "./file-type";

/** Known media formats shared by the desktop picker, the authenticated upload
 * allow-list and the local asset driver. Don't add a wildcard MIME here. */
export const videoExtensions = ["mp4", "mov", "webm"] as const;
export const audioExtensions = [
  "mp3",
  "m4a",
  "aac",
  "ogg",
  "wav",
  "flac",
] as const;
export const attachmentMedia = [...videoExtensions, ...audioExtensions].map(
  (ext) => ({
    ext,
    mime: mimeForExt(ext),
  }),
);

export function attachmentMime(type: string, name: string) {
  const declared = type.split(";", 1)[0].trim().toLowerCase();
  if (!declared) return mimeForExt(fileNameExt(name));
  const aliases: Record<string, string> = {
    "audio/x-wav": "audio/wav",
    "audio/x-m4a": "audio/mp4",
    "audio/mp3": "audio/mpeg",
    "audio/x-flac": "audio/flac",
    "video/x-m4v": "video/mp4",
  };
  return Object.hasOwn(aliases, declared) ? aliases[declared] : declared;
}
