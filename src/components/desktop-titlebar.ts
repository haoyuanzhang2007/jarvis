"use client";

import { useLayoutEffect } from "react";
import { invokeShell } from "@/lib/runtime-mode";

type Bounds = [left: number, top: number, right: number, bottom: number];
const widgets = [
  "button",
  "a[href]",
  "input",
  "textarea",
  "select",
  "summary",
  "[role=button]",
  "[role=tab]",
  "[role=separator]",
  "[data-tab-id]",
  "[contenteditable=true]",
  "[data-window-control]",
].join(",");

// Only exclude actual controls. In particular the blank space created by
// margin-inline-start:auto between Show sidebar and Inbox is draggable.
export function titlebarLayout(root: HTMLElement) {
  const width = root.getBoundingClientRect().width;
  const bar = root.querySelector<HTMLElement>(".workspace-bar");
  const height = bar?.getBoundingClientRect().bottom ?? 0;
  const controls: Bounds[] = [];
  const layout = { width, height, controls };
  // While both bars are hidden, let the first mouse move reach the webview
  // even when the pointer lands directly in a normally draggable gap.
  if (
    !height ||
    root.dataset.editingBars === "hidden" ||
    document.body.hasAttribute("data-scroll-locked")
  )
    return { ...layout, height: 0 };
  const band = root.querySelectorAll<HTMLElement>(
    ".workspace-bar,.workspace-sidebar .sidebar-cap",
  );
  function exclude(rect: DOMRect, clip: DOMRect) {
    const left = Math.max(rect.left, clip.left, 0);
    const right = Math.min(rect.right, clip.right, width);
    const top = Math.max(rect.top, clip.top, 0);
    const bottom = Math.min(rect.bottom, clip.bottom, height);
    if (right > left && bottom > top) controls.push([left, top, right, bottom]);
  }
  for (const container of band) {
    if (container.closest("[inert]") || !container.getClientRects().length)
      continue;
    const strip = container.querySelector<HTMLElement>(".tab-scroll");
    const clip = strip?.getBoundingClientRect();
    const bounds = container.getBoundingClientRect();
    // A real document tab owns its full width (drag reordering, preview and
    // context menu). A breadcrumb/route tab only owns its actual buttons.
    for (const element of container.querySelectorAll<HTMLElement>(widgets)) {
      if (element.parentElement?.closest("[data-tab-id]")) continue;
      exclude(
        element.getBoundingClientRect(),
        clip && strip?.contains(element) ? clip : bounds,
      );
    }
  }
  const divider = root.querySelector<HTMLElement>(
    '[data-testid="sidebar-resize"]',
  );
  if (divider && !divider.closest("[inert]"))
    exclude(divider.getBoundingClientRect(), root.getBoundingClientRect());
  return layout;
}

export function zoomStep(
  event: Pick<
    KeyboardEvent,
    | "key"
    | "code"
    | "metaKey"
    | "ctrlKey"
    | "altKey"
    | "shiftKey"
    | "isComposing"
  >,
) {
  if (!event.metaKey || event.altKey || event.ctrlKey || event.isComposing)
    return null;
  if (
    event.key === "+" ||
    event.key === "=" ||
    event.code === "NumpadAdd" ||
    (event.code === "Equal" && event.shiftKey)
  )
    return 1;
  if (event.key === "-" || event.code === "NumpadSubtract") return -1;
  if (event.key === "0" && !event.shiftKey) return 0;
  return null;
}

export function useDesktopTitlebar(enabled: boolean) {
  useLayoutEffect(() => {
    if (!enabled) return;
    const root = document.querySelector<HTMLElement>(".workspace-root");
    const bar = root?.querySelector<HTMLElement>(".workspace-bar");
    if (!root || !bar) return;
    let frame = 0;
    let previous = "";
    let current = 0;
    let stopped = false;
    const measure = () => {
      frame = 0;
      const layout = titlebarLayout(root);
      const signature = JSON.stringify(layout);
      if (signature === previous) return;
      previous = signature;
      const serial = ++current;
      void invokeShell("window_chrome", {
        request: { action: "layout", layout },
      })?.then((scale) => {
        if (
          stopped ||
          serial !== current ||
          typeof scale !== "number" ||
          !(scale > 0)
        )
          return;
        // Traffic lights stay in AppKit points even when WebKit zooms.
        const zoom = Math.min(3, Math.max(0.5, Math.round(scale * 10) / 10));
        root.style.setProperty("--window-scale", String(zoom));
      });
    };
    const request = () => {
      if (!stopped && !frame) frame = requestAnimationFrame(measure);
    };
    const sizes = new ResizeObserver(request);
    const observe = () => {
      sizes.disconnect();
      for (const el of root.querySelectorAll(
        ".workspace-bar,.workspace-drag,.tab-scroll,.sidebar-cap,.workspace-sidebar,[data-testid=nav-history]",
      ))
        sizes.observe(el);
      request();
    };
    const changes = new MutationObserver(observe);
    changes.observe(bar, { childList: true, subtree: true });
    const modal = new MutationObserver(request);
    modal.observe(document.body, {
      attributes: true,
      attributeFilter: ["data-scroll-locked"],
    });
    modal.observe(root, {
      attributes: true,
      attributeFilter: ["data-editing-bars"],
    });
    // Native menu accelerators consume Cmd+= / - / 0 before dispatch to WebKit.
    // Handle the shifted '+' and alternate layouts which reach the document.
    const key = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        (event.target instanceof Element &&
          event.target.closest("[data-recording]"))
      )
        return;
      if (
        event.metaKey &&
        event.ctrlKey &&
        !event.shiftKey &&
        !event.altKey &&
        !event.isComposing &&
        event.code === "KeyF"
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat)
          void invokeShell("window_chrome", {
            request: { action: "toggleFullScreen" },
          });
        return;
      }
      const step = zoomStep(event);
      if (step === null) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void invokeShell("window_chrome", { request: { action: "zoom", step } });
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("resize", request);
    bar.addEventListener("scroll", request, true);
    observe();
    return () => {
      stopped = true;
      if (frame) cancelAnimationFrame(frame);
      sizes.disconnect();
      changes.disconnect();
      modal.disconnect();
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", request);
      bar.removeEventListener("scroll", request, true);
    };
  }, [enabled]);
}
