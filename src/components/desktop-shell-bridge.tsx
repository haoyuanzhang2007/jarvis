"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { isDesktop, listenShell } from "@/lib/runtime-mode";
import { isApplePlatform } from "@/lib/use-is-mac";
import { listenDesktopLinks } from "@/lib/external-links";
import { hasPendingRowWrites, waitForRowWrites } from "@/lib/row-sync";
import { armTextPaste } from "./editor/plain-paste-intent";
import {
  SHELL_MENU_EVENTS,
  shellEventName,
  shellWindowEvent,
  shouldReloadWindow,
} from "@/lib/shell-events";

/**
 * Translate the desktop shell's native menu into window events.
 *
 * Rendered once, near the document root, and inert everywhere else: on the site
 * there is no shell, `listenShell` returns `null`, and the effect does nothing.
 *
 * The shell emits `shell://<id>` when a menu item is clicked (`src-tauri/src/
 * shell.rs`); this turns each into `latent:shell:<id>` so any surface in the tree
 * can serve the ones it can and ignore the rest. That is why this component
 * knows nothing about workspaces, routing or quick find — the surfaces that do
 * subscribe to the window events.
 *
 * Kept separate from `DesktopThemeSync`, which pushes state *out* to the shell.
 * This one only listens *in*.
 */
export function DesktopShellBridge() {
  useEffect(listenDesktopLinks, []);

  useEffect(() => {
    if (!isDesktop()) return;
    const mac = isApplePlatform(navigator.userAgent);
    const reload = async () => {
      const href = window.location.href;
      if (!hasPendingRowWrites() && !document.querySelector("[data-editor-page], textarea.latent-page-title")) {
        window.location.reload();
        return;
      }
      try {
        // Capture even a failed write that settles while the module loads.
        const [saved, { reloadAfterSaving }] = await Promise.all([
          waitForRowWrites(), import("@/lib/editor-reload"),
        ]);
        if (window.location.href !== href || (saved && await reloadAfterSaving())) return;
      } catch {
        // Keep editing if the save service itself could not load.
      }
      if (window.location.href !== href) return;
      toast.error(document.documentElement.lang.startsWith("zh")
        ? "还有更改未保存。已保留当前页面，请保存后重试。"
        : "Unsaved changes. Save your work before reloading.", { id: "reload-unsaved" });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!shouldReloadWindow(event, mac)) return;
      event.preventDefault();
      void reload();
    };
    const pastePlain = () => armTextPaste(document.activeElement, "plain");
    const pasteMatch = () => armTextPaste(document.activeElement, "match");
    window.addEventListener(shellWindowEvent("paste-plain"), pastePlain);
    window.addEventListener(shellWindowEvent("paste-match"), pasteMatch);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(shellWindowEvent("reload"), reload);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(shellWindowEvent("paste-plain"), pastePlain);
      window.removeEventListener(shellWindowEvent("paste-match"), pasteMatch);
      window.removeEventListener(shellWindowEvent("reload"), reload);
    };
  }, []);

  useEffect(() => {
    const unsubscribes = SHELL_MENU_EVENTS.map((id) =>
      listenShell(shellEventName(id), () => {
        window.dispatchEvent(new CustomEvent(shellWindowEvent(id)));
      }),
    ).filter((off): off is () => void => typeof off === "function");

    return () => {
      for (const off of unsubscribes) off();
    };
  }, []);

  return null;
}
