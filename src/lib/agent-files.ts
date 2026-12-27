import { audioExtensions, videoExtensions } from "./attachment-media";

/** Editable UTF-8 originals and read-only document formats have different
 * budgets. The server re-checks the file behind the native picker ticket. */
export const MAX_TEXT_BYTES = 1024 * 1024;
export const MAX_EDITABLE_OFFICE_BYTES = 2 * MAX_TEXT_BYTES;
export const MAX_DOCUMENT_BYTES = 16 * MAX_TEXT_BYTES;
export const MAX_INSERT_BYTES = 10 * MAX_TEXT_BYTES;

export function mediaAttachment(name: string) {
  if (!name.includes(".")) return;
  const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  if (["jpg", "jpeg", "png", "gif", "webp", "avif"].includes(ext))
    return "image";
  if (audioExtensions.some((x) => x === ext)) return "audio";
  if (videoExtensions.some((x) => x === ext)) return "video";
}

export function attachmentFormat(name: string) {
  const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  if (!name.includes(".")) return;
  if (mediaAttachment(name)) return "media";
  if (
    ext === "zip" ||
    ext === "pdf" ||
    ext === "docx" ||
    ext === "pptx" ||
    ext === "xlsx"
  )
    return ext;
  if (["md", "markdown", "mdown", "txt", "csv", "tsv"].includes(ext))
    return "text";
}

export function attachmentLimit(name: string) {
  const format = attachmentFormat(name);
  return !format
    ? -1
    : format === "text"
      ? MAX_TEXT_BYTES
      : format === "media"
        ? MAX_INSERT_BYTES
        : MAX_DOCUMENT_BYTES;
}

export function officeFormat(name: string) {
  const type = attachmentFormat(name);
  return type === "docx" || type === "pptx" || type === "xlsx" ? type : null;
}

export function attachmentHint(
  name: string,
  chinese: boolean,
  editable?: boolean,
) {
  const media = mediaAttachment(name);
  if (media === "image")
    return chinese
      ? "可看图并插入页面，保留原文件"
      : "View or insert this image. Original stays unchanged";
  if (media)
    return chinese
      ? "可将副本插入页面，不会转录或修改原文件"
      : "Insert a copy into a page. No transcription or edits";
  if (editable && officeFormat(name))
    return chinese
      ? "可修改原件中的文字或单元格，可撤销"
      : "Edit original text or cells with Undo";
  if (editable === false)
    return chinese ? "只读，保留原文件" : "Read-only attachment";
  if (attachmentFormat(name) === "zip")
    return chinese
      ? "只读，可查看压缩包内的支持文档"
      : "Read supported documents in this archive";
  if (attachmentFormat(name) === "text")
    return chinese
      ? "可直接编辑原件并撤销"
      : "Agent can edit the original with Undo";
  return chinese ? "只读，保留原文件" : "Read-only attachment";
}
