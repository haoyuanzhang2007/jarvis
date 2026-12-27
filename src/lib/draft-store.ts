/** Client-side unsaved-editor draft recovery. Pure over a storage adapter. */

export const DRAFT_VERSION = 1;
export const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type DraftStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

export type RecoverableDraft = { payload: string; savedAt: number };

export function draftKey(pageId: string): string {
  return `latent:draft:${pageId}`;
}

/** Read a valid, recent draft; malformed/stale data is discarded. */
export function readDraft(
  storage: DraftStorage,
  pageId: string,
  now = Date.now(),
): RecoverableDraft | null {
  try {
    const raw = storage.getItem(draftKey(pageId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      version?: unknown;
      payload?: unknown;
      savedAt?: unknown;
    };
    if (
      parsed.version !== DRAFT_VERSION ||
      typeof parsed.payload !== "string" ||
      typeof parsed.savedAt !== "number" ||
      now - parsed.savedAt > DRAFT_MAX_AGE_MS
    ) {
      storage.removeItem(draftKey(pageId));
      return null;
    }
    return { payload: parsed.payload, savedAt: parsed.savedAt };
  } catch {
    return null;
  }
}

/** Optional pre-quoted JSON string from the editor's immutable snapshot. */
export type DraftSnapshot = { payload: string; quoted?: string };

export function writeDraft(
  storage: DraftStorage,
  pageId: string,
  snapshot: string | DraftSnapshot,
  now = Date.now(),
): void {
  try {
    const payload = typeof snapshot === "string" ? snapshot : snapshot.payload;
    const quoted = typeof snapshot === "string" ? undefined : snapshot.quoted;
    // Keep the existing wire format, including older drafts and the string
    // comparison used to avoid clearing someone else's pending save.
    storage.setItem(
      draftKey(pageId),
      quoted === undefined
        ? JSON.stringify({ version: DRAFT_VERSION, payload, savedAt: now })
        : '{"version":' + DRAFT_VERSION + ',"payload":' + quoted + ',"savedAt":' + JSON.stringify(now) + '}',
    );
  } catch {
    // Quota/private mode: the server autosave remains the source of truth.
  }
}

export function clearDraft(storage: DraftStorage, pageId: string): void {
  try {
    storage.removeItem(draftKey(pageId));
  } catch {
    // Nothing to do.
  }
}
