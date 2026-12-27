"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createReviewStore } from "./review-store";
import type { CommentNode } from "../comment-panel";
import type { PageDiscussions } from "@/server/page-discussions";
import { useRouter } from "next/navigation";
import {
  discussionReader,
  recentlyDiscussed,
  subscribeToReplies,
} from "@/lib/discussion-updates";
import { getPageDiscussionsAction } from "@/server/actions/pages";

export type DiscussionSnapshot = PageDiscussions & { pageId: string };
type DocumentState = {
  reviews: ReturnType<typeof createReviewStore>;
  pageId: string;
  snapshot?: DiscussionSnapshot;
  receive: (snapshot: DiscussionSnapshot) => void;
};
const Context = createContext<DocumentState | null>(null);
const changed = new Set<string>();

/** Keep the note rail and editor decorations in one render. A fresh server
 * navigation supersedes the local snapshot. Back/forward may restore a
 * previously cached page, so re-read just its discussions when necessary. */
export function DiscussionDocument({
  children,
  pageId,
  userId,
  initial,
}: {
  children: ReactNode;
  pageId: string;
  userId: string;
  initial: CommentNode[];
}) {
  const [reviews] = useState(createReviewStore);
  const [local, setLocal] = useState<{
    source: CommentNode[];
    snapshot: DiscussionSnapshot;
  }>();
  // A body autosave can stream an older route after a newer comment action
  // has completed. A re-serialized copy of the same initial discussions
  // must not erase that action. A genuinely different route still wins.
  const snapshot = useMemo(() => {
    if (!local) return undefined;
    if (local.source === initial) return local.snapshot;
    return JSON.stringify(local.source) === JSON.stringify(initial)
      ? local.snapshot
      : undefined;
  }, [initial, local]);
  const router = useRouter();
  const reload = useRef<ReturnType<
    typeof discussionReader<DiscussionSnapshot | null>
  > | null>(null);
  const visit = useRef(initial);
  const cacheKey = userId + "/" + pageId;
  const receive = useCallback(
    (next: DiscussionSnapshot) => {
      if (next.pageId !== pageId || next.currentUserId !== userId) return;
      reload.current?.supersede();
      if (changed.size >= 256) changed.delete(changed.values().next().value!);
      changed.add(cacheKey);
      setLocal({ source: initial, snapshot: next });
    },
    [pageId, userId, initial, cacheKey],
  );

  useEffect(() => {
    const reader = discussionReader(
      () => getPageDiscussionsAction(pageId),
      (next) => {
        if (next) receive(next);
        else router.refresh();
      },
      () => router.refresh(),
    );
    reload.current = reader;
    const off = subscribeToReplies(pageId, reader.request);
    if (
      initial === visit.current &&
      (changed.has(cacheKey) || recentlyDiscussed(pageId))
    )
      reader.request();
    return () => {
      off();
      reader.close();
      reload.current = null;
    };
  }, [initial, cacheKey, pageId, receive, router]);
  const state = useMemo(
    () => ({ pageId, snapshot, receive, reviews }),
    [pageId, snapshot, receive, reviews],
  );
  return <Context.Provider value={state}>{children}</Context.Provider>;
}

export function useDiscussionDocument(pageId: string) {
  const state = useContext(Context);
  return state?.pageId === pageId ? state : undefined;
}
