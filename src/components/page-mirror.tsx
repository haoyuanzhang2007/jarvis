"use client";

import { useEffect, useState } from "react";
import { liveEditors } from "@/lib/live-pages";
import { getPageContentAction } from "@/server/actions/pages";
import { safeAction } from "@/lib/actions-client";
import { desktopLabel } from "@/lib/desktop-locale";
import { DocRenderer } from "./doc-renderer";
import PageSkeleton from "./page-skeleton";

/** Opening a second viewport onto the same note must not register two writers
 * for its autosave queue, draft key, meeting recorder or comment anchors. */
export function PageMirror({ id, title, slug, locale }: {
  id: string; title: string; slug: string; locale: string;
}) {
  const [body, setBody] = useState<{ doc: unknown } | { error: string }>();
  const [heading, setHeading] = useState(title);
  useEffect(() => {
    let live = true;
    let timer = 0;
    let retry = 0;
    let unsubscribe: (() => void) | undefined;
    const input = document.querySelector<HTMLTextAreaElement>("#main .latent-page-title");
    const update = () => setHeading(input?.value || title);
    input?.addEventListener("input", update);
    update();
    function observe() {
      const editor = liveEditors.get(id)?.editor;
      if (!editor || editor.isDestroyed) {
        if (++retry < 30) timer = window.setTimeout(observe, 90);
        return;
      }
      const read = () => {
        if (live && !editor.isDestroyed) setBody({ doc: editor.getJSON() });
      };
      const schedule = () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(read, 160);
      };
      read();
      editor.on("update", schedule);
      unsubscribe = () => editor.off("update", schedule);
    }
    observe();
    if (!unsubscribe) void safeAction(() => getPageContentAction(id), { retries: 0 }).then(outcome => {
      if (live && !unsubscribe) setBody(outcome.ok && "content" in outcome.value ?
        { doc: outcome.value.content } : { error: desktopLabel(locale, "Preview unavailable") });
    });
    return () => {
      live = false;
      window.clearTimeout(timer);
      input?.removeEventListener("input", update);
      unsubscribe?.();
    };
  }, [id, locale, title]);
  if (!body) return <PageSkeleton/>;
  if ("error" in body) return <p className="p-8 text-muted">{body.error}</p>;
  return <div className="document-root page-mirror">
    <div className="document-bar sticky top-0 truncate bg-bg">{heading || desktopLabel(locale,"Untitled")}</div>
    <div className="document-column">
      <h1>{heading || desktopLabel(locale,"Untitled")}</h1>
      <DocRenderer doc={body.doc} locale={locale} workspaceSlug={slug}/>
    </div>
  </div>;
}
