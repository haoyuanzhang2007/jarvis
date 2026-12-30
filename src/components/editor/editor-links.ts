import { buildBlockDeepLink, parseBlockDeepLink } from "@/lib/deep-links";
import { linkDestination, openDesktopLink } from "@/lib/external-links";

type LinkContext = {
  pageId: string;
  workspaceSlug: string;
  reveal: (blockId: string) => boolean;
  navigate: (path: string) => void;
};

/**
 * ProseMirror's handleClick runs on mouseup. Use the actual click so the
 * desktop bridge and the browser both see that navigation was handled.
 */
export function clickEditorLink(event: MouseEvent, context: LinkContext | Pick<LinkContext, "navigate">): boolean {
  if (event.defaultPrevented || event.button !== 0 || !(event.target instanceof Element)) return false;
  const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
  if (!anchor || anchor.closest("[data-mention]") || anchor.hasAttribute("download")) return false;
  const href = anchor.getAttribute("href")?.trim();
  if (!href) return false;

  // A drag ending inside the link can dispatch a click as well. Keyboard
  // activation has detail=0 and must still work with an existing selection.
  // A bookmark is an atomic node. ProseMirror selects the entire card on
  // mouseup, even for a stationary click on its title, image or address.
  const selection = event.detail > 0 && !anchor.matches(".latent-bookmark-link") && window.getSelection();
  if (selection && !selection.isCollapsed && selection.containsNode(anchor, true)) {
    event.preventDefault();
    return true;
  }

  const url = linkDestination(href, window.location.href);
  event.preventDefault();
  if (!url) return true;
  if (url.origin !== window.location.origin) {
    if (!openDesktopLink(url)) {
      if (url.protocol === "tel:" || url.protocol === "mailto:") window.location.assign(url.href);
      else window.open(url.href, "_blank", "noopener,noreferrer");
    }
    return true;
  }
  if (url.hash && "pageId" in context) {
    const current = buildBlockDeepLink(context.pageId, undefined, { workspaceSlug: context.workspaceSlug });
    if (href.startsWith("#") || url.pathname === current) {
      const parsed = parseBlockDeepLink(current + url.hash);
      if (parsed.ok && parsed.blockId && context.reveal(parsed.blockId)) return true;
    }
  }
  if (href.startsWith("#")) {
    if (url.hash) window.location.hash = url.hash;
  } else if (!url.pathname.startsWith("//")) {
    context.navigate(url.pathname + url.search + url.hash);
  }
  return true;
}
