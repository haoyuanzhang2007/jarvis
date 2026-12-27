"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import dynamic from "next/dynamic";
import {
  PRESENT_PAGE,
  pageSlides,
  startSlide,
  linkedSlide,
} from "@/lib/presentation";
import { useWorkspacePages } from "../workspace-pages";
import type { Deck } from "./presentation-view";
import { defaultBlockIdFactory } from "./extensions/block-ids";

const PresentationView = dynamic(() => import("./presentation-view"), {
  ssr: false,
});

export function PresentationLauncher({
  editor,
  pageId,
  workspaceSlug,
  locale,
  inPeek,
}: {
  editor: Editor;
  pageId: string;
  workspaceSlug: string;
  locale: string;
  inPeek?: boolean;
}) {
  const [deck, setDeck] = useState<Deck | null>(null);
  const pages = useWorkspacePages();
  const [fullscreen, setFullscreen] = useState(false);
  const pending = useRef(false);
  const owner = useRef(false);
  const exit = useCallback(() => {
    if (
      owner.current &&
      document.fullscreenElement === document.documentElement
    )
      void document.exitFullscreen?.().catch(() => {});
    owner.current = false;
    setFullscreen(false);
    pending.current = false;
    setDeck(null);
  }, []);
  const enter = useCallback(() => {
    const root = document.documentElement;
    if (
      !document.fullscreenEnabled ||
      !root.requestFullscreen ||
      document.fullscreenElement
    )
      return;
    owner.current = true;
    void root.requestFullscreen().then(
      () => {
        if (!pending.current && document.fullscreenElement === root) {
          void document.exitFullscreen?.().catch(() => {});
        } else if (pending.current && owner.current)
          setFullscreen(document.fullscreenElement === root);
      },
      () => {
        owner.current = false;
      },
    );
  }, []);
  const toggle = () => {
    if (
      owner.current &&
      document.fullscreenElement === document.documentElement
    ) {
      void document.exitFullscreen?.().catch(() => {});
    } else enter();
  };
  const close = () => {
    const url = new URL(location.href);
    if (
      url.searchParams.has("slide") &&
      url.pathname.endsWith("/" + encodeURIComponent(pageId))
    ) {
      url.searchParams.delete("slide");
      history.replaceState(history.state, "", url);
    }
    exit();
  };
  useEffect(() => {
    const start = (block?: number, fromLink = false) => {
      if (
        pending.current ||
        editor.isDestroyed ||
        document.querySelector(".presentation-stage")
      )
        return;
      const source = editor.view.dom;
      const root = source.closest(".document-root");
      const page = pages.get(pageId);
      const field =
        !inPeek &&
        root?.querySelector<HTMLTextAreaElement>(
          ".document-header h1 textarea",
        );
      const slides = pageSlides(editor.getJSON().content ?? []);
      const first = fromLink
        ? linkedSlide(location.href, slides)
        : startSlide(slides, block);
      if (first === null) return;
      const url = new URL(
        "/w/" +
          encodeURIComponent(workspaceSlug) +
          "/" +
          encodeURIComponent(pageId),
        location.href,
      );
      pending.current = true;
      // Do not enter fullscreen on a deep link. An explicit user gesture
      // can enter fullscreen while the slide renderer is still loading.
      if (!fromLink && !document.fullscreenElement) enter();
      setDeck({
        title:
          (field && field.value.trim()) ||
          page?.title ||
          (locale.startsWith("zh") ? "无标题" : "Untitled"),
        icon: page?.icon ?? null,
        slides,
        first,
        workspaceSlug,
        locale,
        href: url.href,
        id: defaultBlockIdFactory(),
        font: root?.classList.contains("latent-font-serif")
          ? "latent-font-serif"
          : root?.classList.contains("latent-font-mono")
            ? "latent-font-mono"
            : "",
      });
    };
    const launch = (event: Event) => {
      const detail = (
        event as CustomEvent<{ pageId: string; blockIndex?: number }>
      ).detail;
      if (detail?.pageId === pageId) start(detail.blockIndex);
    };
    const shortcut = (event: KeyboardEvent) => {
      if (
        pending.current ||
        editor.isDestroyed ||
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        !event.altKey ||
        event.shiftKey ||
        !(event.metaKey || event.ctrlKey) ||
        !(event.code === "KeyP" || event.key.toLowerCase() === "p")
      )
        return;
      const peek = document.querySelector(".db-peek");
      const parent = editor.view.dom.closest("[data-document-active]");
      if (
        peek
          ? !peek.contains(editor.view.dom)
          : parent
            ? parent.getAttribute("data-document-active") !== "true"
            : inPeek
      )
        return;
      if (
        event.target instanceof Element &&
        event.target.closest(
          '[role="dialog"]:not([data-center-peek]), .assistant-panel',
        )
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      start();
    };
    const screenChanged = () => {
      if (!owner.current) return;
      const now = document.fullscreenElement === document.documentElement;
      setFullscreen(now);
      if (!now) owner.current = false;
    };
    if (
      !inPeek &&
      location.pathname.endsWith("/" + encodeURIComponent(pageId)) &&
      new URL(location.href).searchParams.has("slide")
    ) {
      start(undefined, true);
    }
    window.addEventListener(PRESENT_PAGE, launch);
    window.addEventListener("keydown", shortcut, true);
    document.addEventListener("fullscreenchange", screenChanged);
    return () => {
      window.removeEventListener(PRESENT_PAGE, launch);
      window.removeEventListener("keydown", shortcut, true);
      document.removeEventListener("fullscreenchange", screenChanged);
    };
  }, [editor, enter, inPeek, locale, pageId, pages, workspaceSlug]);
  useEffect(
    () => () => {
      exit();
    },
    [exit],
  );
  return deck ? (
    <PresentationView
      deck={deck}
      close={close}
      fullscreen={fullscreen}
      toggle={toggle}
    />
  ) : null;
}
