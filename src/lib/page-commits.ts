// Browser history may mount an old route while a previous editor is saving.
// Keep bounded timestamps only, never a second document or an unsaved draft.
// The local server and its WebView share the same wall clock.
const committed = new Map<string, { observedAt: number; localUpdatedAt?: string }>();
const listeners = new Set<() => void>();

export function markPagesCommitted(ids: readonly string[], observedAt = Date.now(), localUpdatedAt?: string) {
  for (const id of ids) {
    const previous = committed.get(id);
    committed.delete(id);
    committed.set(id, { observedAt, localUpdatedAt: localUpdatedAt ?? previous?.localUpdatedAt });
  }
  while (committed.size > 512) committed.delete(committed.keys().next().value!);
  if (localUpdatedAt) listeners.forEach(notify => notify());
}

export function committedSince(id: string, readAt: number) {
  return (committed.get(id)?.observedAt ?? -Infinity) >= readAt;
}

export function localEditTime(id: string) {
  return committed.get(id)?.localUpdatedAt;
}

export function subscribeLocalEdits(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}
