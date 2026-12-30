"use client";

import { lazyClient } from "@/components/ui/lazy-client";
import type { ComponentProps } from "react";
import { Skeleton } from "@/components/ui/skeleton";

type CommentPanelProps = ComponentProps<
  typeof import("@/components/comment-panel").CommentPanel
>;

const DesktopDiscussions = lazyClient(() => import("./discussions").then(m => m.Discussions));
export const preloadDesktopDiscussions = DesktopDiscussions.preload;

const CommentPanel = lazyClient(
  () => import("@/components/comment-panel").then(mod => mod.CommentPanel),
  () => (
    <div aria-busy="true" className="space-y-2 p-4">
      <Skeleton variant="block" className="h-5 w-32" />
      <Skeleton variant="block" className="h-16 w-full" />
    </div>
  ),
);

export function DeferredCommentPanel(props: CommentPanelProps & {saved?:import("@/lib/shelf").ShelfDiscussion;recordPage?:boolean; viewer?:import("./comment-panel").CommentAuthor}) {
  // Mount immediately rather than waiting for the viewport. The editor's
  // "Comment" action dispatches a window event that the panel must already be
  // listening for; a below-the-fold panel used to miss that event entirely and
  // the selected quote was silently dropped.
  if(props.workspaceId&&!props.loading&&!props.loadError)
    return <DesktopDiscussions key={props.pageId} {...props} workspaceId={props.workspaceId}/>;
  return <CommentPanel {...props} />;
}
