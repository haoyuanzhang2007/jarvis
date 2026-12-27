import { documentFormat, documentProblem } from "./document-import";
import { fileNameExt } from "./file-type";
import type { ImportCounts } from "./importers";

export type TransferResult =
  | { error: string }
  | { id: string; counts: ImportCounts; warnings?: string[]; pages?: number };

export async function transferDocument(
  workspaceId: string,
  file: File,
  title?: string,
  pdfText = false,
  parentId?:string|null,
): Promise<TransferResult> {
  const problem = documentProblem(file);
  if (problem) return { error: problem };
  const form = new FormData();
  form.set("workspaceId", workspaceId);
  form.set("file", file);
  if (parentId) form.set("parentId", parentId);
  if (title) form.set("title", title);
  if (pdfText) form.set("textLayer", "pdf");
  return transfer("documents", form);
}

export async function transfer(
  kind: "documents" | "tables",
  body: FormData | string,
): Promise<TransferResult> {
  const response = await fetch("/api/import/" + kind, {
    method: "POST",
    mode: "same-origin",
    redirect: "error",
    body,
    headers: {
      "x-latent-import": kind,
      ...(typeof body === "string"
        ? { "content-type": "application/json" }
        : {}),
    },
  });
  const result = await response.json().catch(() => null);
  if (response.status === 413)
    return { error: "This file is too large to import." };
  if (response.status === 429)
    return { error: "Too many imports. Wait a minute and try again." };
  if (typeof result?.error === "string") return { error: result.error };
  if (!response.ok || typeof result?.id !== "string" || !result.id)
    return { error: "The import could not be completed." };
  return {
    id: result.id,
    counts: result.counts ?? {
      imported: 1,
      failed: 0,
      skippedCells: 0,
      skippedColumns: 0,
    },
    warnings: result.warnings,
    pages: result.pages,
  };
}

/** Identify the source before any network request. Chat exports always go to
 * the local reader, so an archive is never sent whole to the pages API. */
export async function detectFileSource(file: File) {
  const ext = fileNameExt(file.name);
  if (ext === "zip") {
    const { containsConversations } = await import("./chat-import/archive");
    if (await containsConversations(file)) return "chatgpt";
  }
  if (ext === "json") {
    if (/^conversations?(?:[-_]\d+)?\.json$/i.test(file.name)) return "chatgpt";
    const start = await file.slice(0, 64 * 1024).text();
    if (/"(mapping|current_node|conversation_id)"\s*:/.test(start))
      return "chatgpt";
    if (/"(cards|lists|idOrganization|idBoard)"\s*:/.test(start))
      return "trello";
    if (/"(projects|assignee|data|tasks)"\s*:/.test(start)) return "asana";
    return "chatgpt";
  }
  if (/^(chat|conversations?)\.html?$/i.test(file.name)) {
    const start = await file.slice(0, 256 * 1024).text();
    if (
      /ChatGPT|data-message-author-role=|jsonData\s*=|conversation_id/i.test(
        start,
      )
    )
      return "chatgpt";
  }
  if (ext === "csv" || ext === "xlsx" || ext === "enex") return ext;
  if (
    file.type.startsWith("audio/") ||
    /^(mp3|wave?|m4a|aac|flac|ogg|vtt|srt)$/i.test(ext)
  )
    return "audio";
  return documentFormat(file.name);
}
