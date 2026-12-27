import { MAX_DOCUMENT_BYTES, MAX_TEXT_BYTES } from "./agent-files";
import { fileNameExt } from "./file-type";

const formats = {
  pdf: "pdf",
  docx: "docx",
  pptx: "pptx",
  epub: "epub",
  md: "markdown",
  markdown: "markdown",
  txt: "text",
  html: "html",
  htm: "html",
  zip: "zip",
} as const;
export type DocumentFormat = (typeof formats)[keyof typeof formats];
export type ImportFormat =
  | DocumentFormat
  | "chatgpt"
  | "notion"
  | "trello"
  | "csv"
  | "xlsx"
  | "asana"
  | "enex"
  | "confluence"
  | "gdocs"
  | "audio";

export const BATCH_SIZE = 30;
export const DOCUMENT_FORM_LIMIT = MAX_DOCUMENT_BYTES + 64 * 1024;
export const DOCUMENT_ACCEPT = Object.keys(formats)
  .map((ext) => "." + ext)
  .join(",");

export function documentFormat(filename: string): DocumentFormat | null {
  const ext = fileNameExt(filename);
  return Object.hasOwn(formats, ext)
    ? formats[ext as keyof typeof formats]
    : null;
}

export function documentProblem(file: Pick<File, "name" | "size">) {
  const format = documentFormat(file.name);
  if (!format || file.name.length > 255 || /[\\/\u0000-\u001f]/.test(file.name))
    return "Choose a supported document.";
  if (!file.size) return "That file is empty.";
  const max =
    format === "text" || format === "markdown"
      ? MAX_TEXT_BYTES
      : format === "html"
        ? 5 * MAX_TEXT_BYTES
        : MAX_DOCUMENT_BYTES;
  if (file.size > max) {
    return max === MAX_TEXT_BYTES
      ? "Text and Markdown files can be up to 1 MB."
      : max === MAX_DOCUMENT_BYTES
        ? "Documents can be up to 16 MB."
        : "HTML files can be up to 5 MB.";
  }
  return null;
}

export type ImportRecord = {
  id: string;
  targetId: string;
  source: string;
  count: number;
  createdAt: string;
};
