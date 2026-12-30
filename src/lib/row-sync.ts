/** Reads and reloads wait for cell and view writes already in flight. A
 * failure is reported by the initiating UI, never replayed by the assistant. */
const writes = new Set<Promise<boolean>>();

export function hasPendingRowWrites() {
  return writes.size > 0;
}

export function trackRowWrite<T>(operation: Promise<T>): Promise<T> {
  const settled = operation.then(
    (result) => !(result && typeof result === "object" && "error" in result),
    () => false,
  );
  writes.add(settled);
  void settled.then(() => writes.delete(settled));
  return operation;
}

export async function waitForRowWrites() {
  while (writes.size) {
    if (!(await Promise.all([...writes])).every(Boolean)) return false;
  }
  return true;
}

type Subscriber = (
  ids: readonly string[],
  remote: boolean,
  membership?: string,
) => void;
const observers = new Map<Subscriber, string | undefined>();

function refreshView(viewId: string, remote: boolean) {
  // A view membership change needs a fresh projection, but contains no
  // row ids. Other views and unfiltered reports can retain their snapshots.
  if (!viewId) return;
  for (const [observer, watched] of observers) {
    if (watched === viewId) observer([], remote);
  }
}
const channel = "latent:modified-rows";
let receiver: BroadcastChannel | undefined;

function openChannel() {
  // Isolated webviews can have BroadcastChannel disabled.
  try {
    if (typeof BroadcastChannel !== "undefined")
      return new BroadcastChannel(channel);
  } catch {}
}

/** A window receives identifiers, never values. Each active table intersects
 * them with its own rows and re-reads through the normal authenticated action.
 * A membership hint is for a row added to or removed from this database. */
export function watchRowChanges(callback: Subscriber, viewId?: string) {
  observers.set(callback, viewId);
  if (!receiver) {
    receiver = openChannel();
    if (receiver)
      receiver.onmessage = ({ data }) => {
        if (typeof data?.viewId === "string") {
          refreshView(data.viewId, true);
          return;
        }
        if (
          !data ||
          !Array.isArray(data.ids) ||
          !data.ids.every((id: unknown) => typeof id === "string")
        )
          return;
        for (const observer of observers.keys())
          observer(
            data.ids,
            true,
            typeof data.membership === "string" ? data.membership : undefined,
          );
      };
  }
  return () => {
    observers.delete(callback);
    if (!observers.size) {
      receiver?.close();
      receiver = undefined;
    }
  };
}

export function notifyRowChanges(ids: readonly string[], membership?: string) {
  if (!ids.length) return;
  const unique = [...new Set(ids)];
  for (const observer of observers.keys()) observer(unique, false, membership);
  announce({ ids: unique, membership });
}

export function notifyViewChange(viewId: string) {
  if (!viewId) return;
  refreshView(viewId, false);
  announce({ viewId });
}

function announce(
  message: { ids: string[]; membership?: string } | { viewId: string },
) {
  // An existing subscriber channel won't receive a message posted on itself.
  const sender = receiver ?? openChannel();
  if (sender) {
    try {
      sender.postMessage(message);
    } finally {
      if (sender !== receiver) sender.close();
    }
  }
}
