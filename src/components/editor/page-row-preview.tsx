"use client";

import { memo, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import { PageGlyph } from "@/components/page-glyph";
import { useWorkspacePages } from "@/components/workspace-pages";
import { breadcrumbFromIndex } from "@/lib/breadcrumb";
import { desktopLabel } from "@/lib/desktop-locale";
import { t } from "@/lib/i18n";
import { renderEquation } from "@/lib/math-tex";
import { isDesktop } from "@/lib/runtime-mode";
import type { PreviewLine } from "@/lib/search-preview";
import { getPageRowPreviewAction } from "@/server/actions/pages";

const linkRow = "p[data-page-link-row] a.latent-mention[data-child-page][data-id]";
const dwell = 380;
const gap = 6;

async function excerpt(workspaceId: string, pageId: string, signal: AbortSignal) {
  if (!isDesktop()) return getPageRowPreviewAction(workspaceId, pageId);
  const response = await fetch("/api/desktop/page-preview", {
    cache: "no-store", signal,
    headers: { "x-latent-workspace": workspaceId, "x-latent-page": pageId },
  });
  if (!response.ok) return null;
  return await response.json() as PreviewLine[];
}

function PreviewText({ line, locale }: { line: PreviewLine; locale: string }) {
  if (line.kind === "attachment") return <>{desktopLabel(locale, line.text)}</>;
  if (!line.equations?.length) return <>{line.text}</>;
  // Hovering never starts the native typesetter or an embedded document.
  return line.text.split("\uFFFC").map((text, i) => {
    const latex = line.equations?.[i];
    const math = latex && renderEquation(latex, { displayMode: false });
    return <span key={i}>{text}{math && (math.html && !math.error
      ? <span dangerouslySetInnerHTML={{ __html: math.html }} />
      : "…")}</span>;
  });
}

function Excerpt({ lines, locale }: { lines?: PreviewLine[] | null; locale: string }) {
  const pages = useWorkspacePages();
  if (lines === undefined) return <div className="tab-peek-loading" aria-busy><i /><i /><i /></div>;
  if (lines === null) return <div className="text-muted">{desktopLabel(locale, "Preview unavailable")}</div>;
  if (!lines.length) return <div className="text-muted">{t(locale, "emptyPage")}</div>;
  return lines.map((line, i) => {
    if (line.pageId) {
      const child = pages.get(line.pageId);
      return <div className="page-peek-link" key={i}>
        <PageGlyph icon={child?.icon} type={child?.type} />
        <span>{child ? child.title.trim() || t(locale, "untitled") : desktopLabel(locale, "Page")}</span>
      </div>;
    }
    return <div key={i} data-kind={line.kind}><PreviewText line={line} locale={locale} /></div>;
  });
}

type Anchor = {
  id: string;
  rect: DOMRect;
  lines?: PreviewLine[] | null;
  enter: () => void;
  leave: (event: PointerEvent | FocusEvent) => void;
};

// Delegate once per editor. Inline mentions, fast pointer travel and scrolling
// should not mount a preview component or read any page contents.
export const PageRowPreview = memo(function PageRowPreview({
  editor, workspaceId, pageId, locale,
}: { editor: Editor; workspaceId: string; pageId: string; locale: string }) {
  const token = useId();
  const card = useRef<HTMLDivElement | null>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const pages = useWorkspacePages();
  const page = anchor ? pages.get(anchor.id) : null;

  useEffect(() => {
    if (editor.isDestroyed) return;
    const root = editor.view.dom;
    let timer: number | undefined;
    let active: HTMLElement | null = null;
    let tracking: AbortController | undefined;
    const dismiss = () => {
      if (!active) return;
      window.clearTimeout(timer);
      tracking?.abort();
      editor.off("update", dismiss);
      if (active.getAttribute("aria-describedby") === token) active.removeAttribute("aria-describedby");
      active = null;
      setAnchor(null);
    };
    const over = (event: PointerEvent | FocusEvent) => {
      if (event instanceof PointerEvent && (event.pointerType === "touch" || event.buttons)) return;
      const link = event.target instanceof Element && event.target.closest<HTMLElement>(linkRow);
      if (!link || link.closest(".ProseMirror") !== root || !link.dataset.id) return;
      if (event.type === "focusin" && !link.matches(":focus-visible")) return;
      if (event.relatedTarget instanceof Node && link.contains(event.relatedTarget)) return;
      if (link === active && card.current) {
        window.clearTimeout(timer);
        return;
      }
      dismiss();
      const id = link.dataset.id;
      active = link;
      tracking = new AbortController();
      const { signal } = tracking;
      link.addEventListener("pointerleave", leave, { signal });
      link.addEventListener("focusout", leave, { signal });
      document.addEventListener("pointerdown", dismiss, { capture: true, signal });
      document.addEventListener("keydown", dismiss, { capture: true, signal });
      document.addEventListener("scroll", dismiss, { capture: true, passive: true, signal });
      window.addEventListener("resize", dismiss, { signal });
      window.addEventListener("blur", dismiss, { signal });
      editor.on("update", dismiss);
      timer = window.setTimeout(() => {
        if (!root.contains(link) || !link.matches(linkRow) || link.dataset.id !== id ||
            !link.matches(":hover, :focus-visible") || !link.getClientRects().length) return dismiss();
        const rect = link.getBoundingClientRect();
        link.setAttribute("aria-describedby", token);
        const open = { id, rect, enter: () => window.clearTimeout(timer), leave };
        setAnchor(open);
        void excerpt(workspaceId, id, signal).catch(() => null).then(lines => {
          if (!signal.aborted) setAnchor({ ...open, lines });
        });
      }, dwell);
    };
    const leave = (event: PointerEvent | FocusEvent) => {
      if (!active) return;
      const to = event.relatedTarget;
      if (to instanceof Node && (active.contains(to) || card.current?.contains(to))) return;
      if (!card.current) return dismiss();
      window.clearTimeout(timer);
      timer = window.setTimeout(dismiss, 125);
    };
    root.addEventListener("pointerover", over);
    root.addEventListener("focusin", over);
    return () => {
      dismiss();
      root.removeEventListener("pointerover", over);
      root.removeEventListener("focusin", over);
    };
  }, [editor, workspaceId, pageId, token]);

  if (!anchor || !page || page.parentId !== pageId) return null;
  const { rect } = anchor;
  const below = window.innerHeight - rect.bottom - gap - 10;
  const above = rect.top - gap - 10;
  const up = below < 200 && above > below;
  const left = Math.max(10, Math.min(rect.left, window.innerWidth - 272 - 10));
  const trail = breadcrumbFromIndex(pages, pageId).map(crumb => crumb.label).join(" / ");
  return createPortal(
    <div ref={card} onPointerEnter={anchor.enter} onPointerLeave={event => anchor.leave(event.nativeEvent)}
      id={token} role="tooltip" className="page-row-peek" data-side={up ? "top" : "bottom"}
      style={{
        left, maxHeight: Math.max(0, up ? above : below),
        ...(up ? { bottom: window.innerHeight - rect.top + gap } : { top: rect.bottom + gap }),
      }}>
      <PageGlyph icon={page.icon} type={page.type} />
      {trail && <div className="page-peek-trail">{trail}</div>}
      <div className="page-peek-title">{page.title.trim() || t(locale, "untitled")}</div>
      <div className="page-peek-body">
        <Excerpt lines={anchor.lines} locale={locale} />
      </div>
    </div>, document.body,
  );
});
