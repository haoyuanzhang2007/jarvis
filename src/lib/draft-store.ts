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

/** Never remove a different window's pending edit. */
export function clearMatchingDraft(storage: DraftStorage, pageId: string, payload: string) {
  if (readDraft(storage, pageId)?.payload === payload) clearDraft(storage, pageId);
}

type VersionStorage = DraftStorage & Pick<Storage, "key" | "length">;

// One immutable key per version, independent of the ordinary autosave slot.
// The marker avoids enumerating storage when visiting an unaffected page.
function versionPrefix(workspaceId: string, pageId: string) {
  return "versions:" + workspaceId + ":" + pageId + ":";
}

export function localVersions(storage: VersionStorage, workspaceId: string, pageId: string, now = Date.now()) {
  const prefix = versionPrefix(workspaceId, pageId);
  const versions: RecoverableDraft[] = [];
  try {
    if (!storage.getItem(draftKey(prefix))) return versions;
    const keys: string[] = [];
    for (let i = 0, count = storage.length; i < count; i++) {
      const name = storage.key(i);
      if (name?.startsWith(draftKey(prefix)) && name !== draftKey(prefix)) {
        keys.push(name.slice(draftKey("").length));
      }
    }
    for (const key of keys) {
      const draft = readDraft(storage, key, now);
      if (draft) versions.push(draft);
    }
  } catch {
    // Storage may become unavailable. A failed write must never authorize a switch.
  }
  return versions.sort((a, b) => b.savedAt - a.savedAt);
}

/** Reuse the seven-day recovery policy. Verify the actual bytes before
 * allowing a version switch, even when the browser silently rejects a write. */
export function keepLocalVersion(storage: VersionStorage, workspaceId: string, pageId: string, payload: string, now = Date.now()) {
  try {
    const prefix = versionPrefix(workspaceId, pageId);
    const key = prefix + crypto.randomUUID();
    storage.setItem(draftKey(prefix), "1");
    writeDraft(storage, key, payload, now);
    return storage.getItem(draftKey(prefix)) === "1" &&
      readDraft(storage, key, now)?.payload === payload;
  } catch {
    return false;
  }
}
