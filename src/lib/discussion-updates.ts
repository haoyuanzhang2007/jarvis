import { isPageDeparting, whenPageActive } from "./page-departure";

// Comments and database badges use the same channel. A successful server
// action already delivered the current discussion to its author. Only other
// windows need to read this page again.
const name = "latent:discussion-updated";
type Listener = (pageId: string, remote: boolean, refresh: boolean) => void;
const listeners = new Set<Listener>();
// Browser back/forward can restore an older server-rendered window of rows.
const recent = new Set<string>();
export function recentlyDiscussed(id: string) {
  return recent.has(id);
}
let receiver: BroadcastChannel | undefined;

function connect() {
  try {
    if (typeof BroadcastChannel !== "undefined")
      return new BroadcastChannel(name);
  } catch {
    // A private webview may not allow communication between tabs.
  }
}

function dispatch(pageId: string, remote: boolean, refresh: boolean) {
  recent.delete(pageId);
  recent.add(pageId);
  if (recent.size > 512) recent.delete(recent.values().next().value!);
  for (const callback of listeners) callback(pageId, remote, refresh);
}

/** Tables subscribe once and intersect ids with their currently loaded rows.
 * The only thing crossing the channel is a page id. */
export function watchDiscussions(callback: Listener) {
  const listener: Listener = (id, remote, refresh) =>
    callback(id, remote, refresh);
  listeners.add(listener);
  if (!receiver) {
    receiver = connect();
    if (receiver)
      receiver.onmessage = ({ data }) => {
        if (typeof data === "string") dispatch(data, true, true);
      };
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      receiver?.close();
      receiver = undefined;
    }
  };
}

export function subscribeToReplies(pageId: string, refresh: () => void) {
  return watchDiscussions((updated, _remote, shouldRead) => {
    if (shouldRead && updated === pageId) refresh();
  });
}

export function notifyDiscussion(pageId: string, local = true) {
  dispatch(pageId, false, local);
  const sender = receiver ?? connect();
  if (!sender) return;
  try {
    sender.postMessage(pageId);
  } finally {
    if (sender !== receiver) sender.close();
  }
}

/** One authorized read at a time. A notification during an in-flight read
 * requires a trailing read even if the router merged concurrent refreshes.
 * A locally returned write response supersedes any older read. */
export function discussionReader<T>(
  read: () => Promise<T>,
  accept: (value: T) => void,
  onFailure: () => void,
) {
  let running = false,
    requested = false,
    closed = false,
    revision = 0;
  let cancelResume: (() => void) | undefined;

  function request() {
    if (closed || cancelResume) return;
    requested = true;
    if (!running) void drain();
  }

  // Reload can interrupt a read that started on an active page. Avoid
  // triggering a full router refresh from its failure handler on the way
  // out. On return one fresh read covers all intervening notifications.
  function pauseForNavigation() {
    if (!isPageDeparting()) return false;
    cancelResume = whenPageActive(() => {
      cancelResume = undefined;
      request();
    });
    return true;
  }

  async function drain() {
    running = true;
    try {
      while (!closed && requested) {
        requested = false;
        if (pauseForNavigation()) break;
        const start = revision;
        const current = () =>
          !closed && !requested && start === revision && !pauseForNavigation();
        try {
          const result = await read();
          if (current()) accept(result);
        } catch {
          if (current()) onFailure();
        }
      }
    } finally {
      running = false;
    }
  }
  return {
    request,
    supersede() {
      revision++;
      requested = false;
      cancelResume?.();
      cancelResume = undefined;
    },
    close() {
      closed = true;
      cancelResume?.();
    },
  };
}
