/** The two participant options form a union. A reply from the local agent
 * has the owner's database author, but isn't a message written by the owner. */
export type DiscussionFilter = {
  comments: boolean;
  suggestions: boolean;
  unread: boolean;
  read: boolean;
  resolved: boolean;
  mine: boolean;
  agent: boolean;
};

export const allDiscussions: DiscussionFilter = {
  comments: true, suggestions: true, read: true, unread: true, resolved: true,
  mine: false, agent: false,
};

type Message = {
  id: string;
  author: { id: string };
  agent?: { kind: string } | null;
};
type Conversation = Message & { resolved: boolean; replies: Message[]; suggestion?: unknown };

export function matchesDiscussion(
  filter: DiscussionFilter,
  root: Conversation,
  viewerId: string,
  unread: ReadonlySet<string>,
) {
  if (root.suggestion ? !filter.suggestions : !filter.comments) return false;
  const messages = [root, ...root.replies];
  if (root.resolved) {
    if (!filter.resolved) return false;
  } else if (messages.some(item => unread.has(item.id)) ? !filter.unread : !filter.read) {
    return false;
  }
  return (!filter.agent && !filter.mine) ||
    messages.some(item =>
      (filter.agent && !!item.agent) ||
      (filter.mine && item.author.id === viewerId && item.agent?.kind !== "reply"));
}

// A local editing session exposes pending changes. Accepted and dismissed
// changes leave the session, so there is no second copy of the document.
export function matchesReview(filter: DiscussionFilter, mine: boolean) {
  return filter.suggestions && filter.read &&
    ((!filter.agent && !filter.mine) || (filter.mine && mine));
}
