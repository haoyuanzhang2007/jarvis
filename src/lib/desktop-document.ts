import { t } from "./i18n";

const endpoint = "/api/desktop/document";

function headers(workspaceId: string, pageId: string) {
  return { "x-latent-workspace": workspaceId, "x-latent-page": pageId };
}

export async function readDesktopDocument(workspaceId: string, pageId: string, signal: AbortSignal) {
  const response = await fetch(endpoint, {
    cache: "no-store", mode: "same-origin", headers: headers(workspaceId, pageId),
    signal: typeof AbortSignal.any === "function" ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : signal,
  });
  if (!response.ok) return null;
  const page = await response.json();
  if (!page || !("content" in page) || typeof page.editable !== "boolean") return null;
  return { content: page.content as unknown, editable: page.editable as boolean };
}

async function save(
  method: "POST" | "PATCH", scope: Record<string, string>, body: string, locale: string,
): Promise<{ ok: true; updatedAt?: string } | { error: string }> {
  const response = await fetch(endpoint, {
    method, mode: "same-origin",
    headers: { ...scope, "Content-Type": "application/json" },
    body,
    // The browser has a small shared keepalive budget. Larger documents
    // still have ordered writes and their local recovery draft.
    keepalive: body.length <= 20_000,
    signal: AbortSignal.timeout(30_000),
  });
  if (response.ok) {
    const result = await response.json();
    if (result?.ok === true || typeof result?.error === "string") return result;
  }
  return { error: t(locale, "saveFailed") };
}

export function saveDesktopDocument(
  workspaceId: string, pageId: string, content: string, base: string, locale: string,
) {
  return save("POST", { ...headers(workspaceId, pageId), "x-latent-base": base }, content, locale);
}

export function saveDesktopTitle(
  workspaceId: string, pageId: string, title: string, ifTitleMatches: string, locale: string,
) {
  return save("PATCH", headers(workspaceId, pageId), JSON.stringify({ title, ifTitleMatches }), locale);
}
