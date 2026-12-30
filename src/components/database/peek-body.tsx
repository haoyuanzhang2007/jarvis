"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { t } from "@/lib/i18n";
import { waitForPageSave } from "@/lib/page-save";
import { whenPageActive } from "@/lib/page-departure";
import { DiscussionDocument } from "@/components/discussions/document";
import {DeferredCommentPanel} from "@/components/deferred-comment-panel";
import { getPageContentAction } from "@/server/actions/pages";

const RowEditor = dynamic(() => import("@/components/editor/page-editor").then(m => m.PageEditor), {
  ssr: false,
  loading: () => <div className="db-body-loading" aria-busy="true" />,
});

type ContentResult = Awaited<ReturnType<typeof getPageContentAction>>;

/** Mounted by row ID. Opening a peek should only load that one document. */
export function PeekBody({ saved, pageId, workspaceId, workspaceSlug, locale, editable, onReady }: {
  saved?: import("@/lib/shelf").ShelfDiscussion;
  pageId: string;
  workspaceId: string;
  workspaceSlug: string;
  locale: string;
  editable: boolean;
  onReady?: (access: { pageId: string; editable: boolean }) => void;
}) {
  const [result, setResult] = useState<ContentResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let closed = false;
    let cancel: (() => void) | undefined;
    async function read() {
      try {
        const response = await getPageContentAction(pageId, true);
        if (!closed) setResult(response);
      } catch {
        if (!closed) setResult({ error: t(locale, "somethingWentWrongDot") });
      }
    }
    void waitForPageSave(pageId).then(() => {
      if (!closed) cancel = whenPageActive(() => { void read(); });
    });
    return () => {
      closed = true;
      cancel?.();
    };
  }, [pageId, locale, attempt]);

  useEffect(() => {
    if (result) onReady?.({ pageId, editable: !("error" in result) && result.editable });
  }, [result, onReady, pageId]);

  if (!result) return <div className="db-body-loading" role="status" aria-label={t(locale, "loading")} />;
  if ("error" in result) return (
    <div role="alert" className="flex items-center gap-2 text-sm text-muted">
      {result.error}
      <button type="button" className="focus-ring rounded-control px-2 py-1 hover:bg-surface-2"
        onClick={() => { setResult(null); setAttempt(n => n + 1); }}>
        {t(locale, "retry")}
      </button>
    </div>
  );
  const body = (<>
    {result.discussions && <DeferredCommentPanel
      saved={saved} key={"comments-"+pageId} pageId={pageId} workspaceSlug={workspaceSlug}
      locale={locale} workspaceId={workspaceId} alongsideEditor recordPage
      comments={result.discussions.comments} currentUserId={result.discussions.currentUserId}
      canComment={result.discussions.canComment}
    />}
    <RowEditor
      commentAnchors={result.discussions?.commentAnchors}
      inPeek
      pageId={pageId}
      workspaceId={workspaceId}
      workspaceSlug={workspaceSlug}
      locale={locale}
      initialContent={result.content}
      editable={editable && result.editable}
    />
  </>);
  return result.discussions ? (
    <DiscussionDocument pageId={pageId} userId={result.discussions.currentUserId} initial={result.discussions.comments}>
      {body}
    </DiscussionDocument>
  ) : body;
}
