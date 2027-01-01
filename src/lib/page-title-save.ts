type Rename = (previous: string, next: string) => Promise<boolean>;

const TITLE_IDLE_MS = 600;

/** A title saves after a pause, on blur, or on navigation. A second rename can start before
 * the first server refresh, so compare against the last accepted name. */
export function pageTitleSave(initial: string) {
  let stored = initial;
  let draft: string | null = null;
  let pending: { title: string; done: Promise<boolean> } | undefined;

  let composing = false;
  let pausedEdit = false;
  let idle: ReturnType<typeof setTimeout> | undefined;

  function pause() {
    if (idle !== undefined) clearTimeout(idle);
    idle = undefined;
  }

  function save(rename: Rename): Promise<boolean> {
    if (composing) return Promise.resolve(false);
    pause();
    pausedEdit = false;
    const next = draft;
    if (!next?.trim()) {
      draft = null;
      return pending?.done ?? Promise.resolve(true);
    }
    if (pending?.title === next) return pending.done;
    const previous = pending?.done ?? Promise.resolve(true);
    const done = previous.then(async ok => {
      if (!ok || (next !== stored && !await rename(stored, next))) return false;
      stored = next;
      if (draft === next) draft = null;
      return true;
    }).catch(() => false).finally(() => {
      if (pending?.done === done) pending = undefined;
    });
    pending = { title: next, done };
    return done;
  }

  const writer = {
    save,
    edit(value: string): void {
      // Marked text only belongs in the live textarea. An older acknowledged
      // rename can finish while the user is still choosing the next word.
      if (composing) return;
      draft = value;
      pausedEdit = false;
      pause();
      // An empty page title may be mid-edit. Blur alone can restore it.
      if (value.trim() && mounted.has(writer)) {
        idle = setTimeout(() => {
          idle = undefined;
          void mounted.get(writer)?.();
        }, TITLE_IDLE_MS);
      }
    },
    composition(active: boolean) {
      composing = active;
      if (active && idle !== undefined) {
        pausedEdit = true;
        pause();
      }
    },
    composing: () => composing,
    leave() {
      // Unmount does not guarantee blur. Only flush a scheduled or paused
      // edit, never retry a rejected write simply because a tab closed.
      const commit = idle !== undefined || pausedEdit;
      pausedEdit = false;
      pause();
      composing = false;
      return commit;
    },
    current: () => pending?.title ?? stored,
    dirty: () => composing || !!pending || draft !== null,
    receive(title: string) {
      // Never silently change the conflict guard underneath a local draft.
      if (composing || pending || (draft !== null && draft !== title)) return false;
      stored = title;
      draft = null;
      return true;
    },
  };
  return writer;
}

const mounted = new Map<ReturnType<typeof pageTitleSave>, () => Promise<boolean>>();

export function registerTitle(writer: ReturnType<typeof pageTitleSave>, save: () => Promise<boolean>) {
  mounted.set(writer, save);
  return () => {
    if (mounted.get(writer) !== save) return;
    mounted.delete(writer);
    if (writer.leave()) void save();
  };
}

export async function flushTitles() {
  const saves = [...mounted].filter(([writer]) => writer.dirty()).map(([, save]) => save());
  if (!saves.length) return true;
  return (await Promise.all(saves)).every(Boolean);
}

export function titlesSaved() {
  return [...mounted.keys()].every(writer => !writer.dirty());
}
