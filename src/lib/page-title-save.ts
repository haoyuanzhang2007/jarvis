type Rename = (previous: string, next: string) => Promise<boolean>;

/** A title field saves on blur or reload. A second rename can start before
 * the first server refresh, so compare against the last accepted name. */
export function pageTitleSave(initial: string) {
  let stored = initial;
  let draft: string | null = null;
  let pending: { title: string; done: Promise<boolean> } | undefined;

  function save(rename: Rename): Promise<boolean> {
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

  return {
    save,
    edit(value: string) { draft = value; },
    current: () => pending?.title ?? stored,
    dirty: () => !!pending || draft !== null,
    receive(title: string) {
      // Never silently change the conflict guard underneath a local draft.
      if (pending || (draft !== null && draft !== title)) return false;
      stored = title;
      draft = null;
      return true;
    },
  };
}

const mounted = new Map<ReturnType<typeof pageTitleSave>, () => Promise<boolean>>();

export function registerTitle(writer: ReturnType<typeof pageTitleSave>, save: () => Promise<boolean>) {
  mounted.set(writer, save);
  return () => { mounted.delete(writer); };
}

export async function flushTitles() {
  const saves = [...mounted].filter(([writer]) => writer.dirty()).map(([, save]) => save());
  if (!saves.length) return true;
  return (await Promise.all(saves)).every(Boolean);
}

export function titlesSaved() {
  return [...mounted.keys()].every(writer => !writer.dirty());
}
