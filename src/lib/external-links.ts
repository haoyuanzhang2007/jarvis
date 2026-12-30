import { isTauri } from "@tauri-apps/api/core";
import { sanitizeHref } from "./validation";

/** Resolve the actual href, before the DOM can turn //host into an absolute URL. */
export function linkDestination(href: string, base: string): URL | null {
  const raw = href.trim();
  if (!sanitizeHref(raw) || /[\u0000-\u001f\u007f\\]/.test(raw)) return null;
  if (/^https?:/i.test(raw) && !/^https?:\/\/[^/]/i.test(raw)) return null;
  try {
    const url = new URL(raw, base);
    if (url.username || url.password || url.hostname === "tauri.localhost") return null;
    if (url.protocol === "mailto:" &&
        (!/^[^/]*@/.test(url.pathname) || /%(?:0a|0d|00)/i.test(raw))) return null;
    if (url.protocol === "tel:" &&
        (!/^tel:[+\d.() -]+$/i.test(raw) || !/\d/.test(raw))) return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * The native navigation guard cancels external navigations and passes them
 * to the OS. A popup bypasses that guard. Only use this path inside Tauri,
 * never in a browser connected to the same local development server.
 */
export function openDesktopLink(url: URL): boolean {
  if (typeof window === "undefined" || !isTauri()) return false;
  if (url.origin === window.location.origin || !/^(https?|mailto|tel):$/.test(url.protocol)) return false;
  window.location.assign(url.href);
  return true;
}

/** Run before the shell's window-level target=_blank listener. Node views
 * and other components can claim the click first via preventDefault(). */
export function handleDesktopLink(event: MouseEvent) {
  if (event.defaultPrevented || event.button > 1 || !(event.target instanceof Element)) return;
  const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
  if (!anchor || anchor.hasAttribute("download") || anchor.closest("[data-mention]")) return;
  const href = anchor.getAttribute("href") ?? "";
  // Leave blob downloads, document controls and application-specific
  // handlers alone. Internal target=_blank links also need a current
  // window on desktop, otherwise the shell tries to open them externally.
  const internalTab = anchor.target === "_blank" && /^(?:\/w\/|#)/.test(href);
  if (!internalTab && !/^(https?|mailto|tel):/i.test(href.trim())) return;
  const url = linkDestination(href, window.location.href);
  if (!url || openDesktopLink(url)) {
    event.preventDefault();
  } else if (anchor.target === "_blank" && url.origin === window.location.origin &&
             (url.pathname.startsWith("/w/") || href.startsWith("#"))) {
    event.preventDefault();
    if (href !== "#") window.location.assign(url.href);
  }
}

export function listenDesktopLinks() {
  if (!isTauri()) return;
  document.addEventListener("click", handleDesktopLink);
  document.addEventListener("auxclick", handleDesktopLink);
  return () => {
    document.removeEventListener("click", handleDesktopLink);
    document.removeEventListener("auxclick", handleDesktopLink);
  };
}
