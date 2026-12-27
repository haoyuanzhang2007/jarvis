import { fileKeyFromUrl } from "./asset-key";

export type CommentFile = { name: string; url: string };

export function attachmentName(name: string) {
  return (
    name
      .replace(/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]+/gu, " ")
      .trim() || "File"
  );
}

// Preserve the existing wire format, including old attachments inserted at
// the caret. Only exact local upload lines qualify. A pasted external URL
// can never create an image request. A render must supply its workspace.
function replaceAttachments(
  body: string,
  workspaceId: string | undefined,
  visit: (match: string, file: CommentFile) => string,
) {
  if (!body.includes("📎 ")) return body;
  return body.replace(
    /📎 ([^\r\n]+)\r?\n(\/api\/files\/[^\r\n]+)(?:\r?\n|$)/g,
    (match, name: string, url: string) => {
      const scope = workspaceId ?? url.split("/")[3];
      if (!scope || !fileKeyFromUrl(url, scope)) return match;
      return visit(match, { name: attachmentName(name), url });
    },
  );
}

export function splitCommentFiles(body: string, workspaceId?: string) {
  const files: CommentFile[] = [];
  const text = replaceAttachments(body, workspaceId, (_, file) => {
    files.push(file);
    return "";
  });
  return { text: files.length ? text.trimEnd() : text, files };
}

export function withCommentFiles(text: string, files: CommentFile[]) {
  if (!files.length) return text;
  return [
    text,
    ...files.map((file) => `📎 ${attachmentName(file.name)}\n${file.url}`),
  ]
    .filter(Boolean)
    .join("\n");
}

// Keep source offsets identical so actual mentions still select the right
// substring. File names are data, never a prompt or a page/user mention.
export function maskCommentFiles(body: string) {
  return replaceAttachments(body, undefined, (match) =>
    match.replace(/[^\r\n]/g, " "),
  );
}

export function canPreviewCommentImage(url: string) {
  return /\.(?:avif|bmp|gif|jpe?g|png|webp)$/i.test(url);
}
