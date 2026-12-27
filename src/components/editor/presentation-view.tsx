"use client";

import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Share,
  X,
  Check,
} from "lucide-react";
import { toast } from "sonner";
import { DocRenderer } from "../doc-renderer";
import { PageGlyph } from "../page-glyph";
import { Tooltip } from "../ui/tooltip";
import { useIsMac } from "@/lib/use-is-mac";
import {
  slideKey,
  slideScale,
  presentationLink,
  type PageSlide,
} from "@/lib/presentation";

export type Deck = {
  title: string;
  icon: string | null;
  slides: PageSlide[];
  first: number;
  locale: string;
  workspaceSlug: string;
  href: string;
  id: string;
  font: string;
};

const Slide = memo(function Slide({
  deck,
  index,
  fit,
  direction,
}: {
  deck: Deck;
  index: number;
  fit: boolean;
  direction: number;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [measure, setMeasure] = useState({ height: 0, scale: 1 });
  useLayoutEffect(() => {
    const el = body.current,
      area = viewport.current;
    if (!el || !area) return;
    function update() {
      if (!el || !area) return;
      const height = el.offsetHeight;
      const scale = fit
        ? slideScale(area.clientWidth, area.clientHeight, height)
        : Math.min(1, (area.clientWidth - 48) / 720);
      setMeasure((last) =>
        last.height === height && Math.abs(last.scale - scale) < 0.001
          ? last
          : { height, scale },
      );
    }
    const observer = new ResizeObserver(update);
    observer.observe(area);
    observer.observe(el);
    update();
    return () => observer.disconnect();
  }, [fit]);
  const { height, scale } = measure;
  const slide = deck.slides[index - 1];
  return (
    <div
      className="presentation-scroll scrollbar-thin"
      ref={viewport}
      data-direction={direction < 0 ? "prev" : "next"}
    >
      <div className="presentation-center">
        <div
          className="presentation-measure"
          style={{
            height: Math.ceil(height * scale),
            width: Math.ceil(720 * scale),
          }}
        >
          <div
            className={"presentation-content " + deck.font}
            ref={body}
            style={{ transform: `scale(${scale})` }}
          >
            {slide ? (
              <DocRenderer
                doc={{ type: "doc", content: slide.content }}
                locale={deck.locale}
                workspaceSlug={deck.workspaceSlug}
                presentationSession={deck.id + "-" + index}
              />
            ) : (
              <div className="presentation-cover">
                {deck.icon && <PageGlyph icon={deck.icon} />}
                <h1 dir="auto">{deck.title}</h1>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});

export default function PresentationView({
  deck,
  close,
  fullscreen,
  toggle,
}: {
  deck: Deck;
  close: () => void;
  fullscreen: boolean;
  toggle: () => void;
}) {
  const zh = deck.locale.startsWith("zh");
  const t = (en: string, cn: string) => (zh ? cn : en);
  const stage = useRef<HTMLDivElement>(null);
  const nav = useRef<HTMLDivElement>(null);
  const isMac = useIsMac();
  const [fit, setFit] = useState(true);
  const canFullscreen = !!document.fullscreenEnabled;
  const [controls, show] = useState(true);
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const copiedTimer = useRef<number | undefined>(undefined);
  const [{ index, direction }, step] = useState({
    index: deck.first,
    direction: 1,
  });
  const count = deck.slides.length + 1;
  const go = (next: number) => {
    if (next === index || next < 0 || next >= count) return;
    if (!nav.current?.contains(document.activeElement))
      stage.current?.focus({ preventScroll: true });
    step({ index: next, direction: next - index });
  };
  const reveal = useCallback(() => {
    show(true);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (!nav.current?.matches(":hover,:focus-within")) show(false);
    }, 2100);
  }, []);
  useEffect(() => {
    reveal();
    return () => {
      clearTimeout(timer.current);
      clearTimeout(copiedTimer.current);
    };
  }, [reveal]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(
        presentationLink(deck.href, deck.slides, index),
      );
      setCopied(true);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error(t("Couldn't copy link", "无法复制链接"));
    }
  }
  const position = zh
    ? `第 ${index + 1} 页，共 ${count} 页`
    : `${index + 1} of ${count}`;
  const fitLabel = fit
    ? t("Actual size", "实际大小")
    : t("Zoom to fit", "适合窗口");
  const linkLabel = t("Copy slide link", "复制幻灯片链接");
  const screenLabel = !canFullscreen
    ? fitLabel
    : fullscreen
      ? t("Exit fullscreen", "退出全屏")
      : t("Enter fullscreen", "进入全屏");
  const exitLabel = t("Exit presentation", "退出演示");
  const previous = t("Previous slide", "上一页");
  const nextSlide = t("Next slide", "下一页");
  const tip = (text: string, shortcut?: string) => (
    <>
      {text}
      {shortcut && <kbd className="ml-2 opacity-60">{shortcut}</kbd>}
    </>
  );
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Content
          className="presentation-stage"
          data-fullscreen={fullscreen || undefined}
          ref={stage}
          aria-modal="true"
          aria-describedby={undefined}
          tabIndex={-1}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            stage.current?.focus({ preventScroll: true });
          }}
          onEscapeKeyDown={(e) => {
            e.preventDefault();
            if (fullscreen) toggle();
            else close();
          }}
          onPointerMove={reveal}
          onKeyDown={(event) => {
            if (
              (event.metaKey || event.ctrlKey) &&
              !event.shiftKey &&
              !event.altKey &&
              !event.nativeEvent.isComposing &&
              (event.code === "KeyL" || event.key.toLowerCase() === "l")
            ) {
              event.preventDefault();
              event.stopPropagation();
              if (!event.repeat) void copy();
              return;
            }
            if (
              event.defaultPrevented ||
              event.metaKey ||
              event.ctrlKey ||
              event.altKey ||
              event.nativeEvent.isComposing
            )
              return;
            if (event.key === "Tab") {
              reveal();
              return;
            }
            if (
              event.target instanceof Element &&
              event.target.closest(
                "input,textarea,[contenteditable=true],select,[role=slider],[role=listbox]",
              )
            )
              return;
            if (
              event.key === " " &&
              event.target instanceof Element &&
              event.target.closest("button,summary,a")
            )
              return;
            const next = slideKey(event.key, index, count - 1);
            if (next === null) return;
            event.preventDefault();
            event.stopPropagation();
            go(next);
            reveal();
          }}
        >
          <Dialog.Title className="sr-only">
            {t("Present", "演示")} · {deck.title}
          </Dialog.Title>
          <Slide
            key={index}
            index={index}
            direction={direction}
            deck={deck}
            fit={fit}
          />
          <div
            className="presentation-nav"
            ref={nav}
            data-visible={controls || undefined}
            onFocus={reveal}
            onBlur={reveal}
            onPointerLeave={reveal}
            role="toolbar"
            aria-label={t("Presentation controls", "演示控制")}
          >
            <Tooltip label={previous} side="top">
              <button
                type="button"
                aria-label={previous}
                disabled={!index}
                onClick={() => go(index - 1)}
              >
                <ChevronLeft />
              </button>
            </Tooltip>
            <span aria-live="polite" aria-label={position} aria-atomic="true">
              {zh ? `${index + 1} / ${count}` : position}
            </span>
            <Tooltip label={nextSlide} side="top">
              <button
                type="button"
                aria-label={nextSlide}
                disabled={index === count - 1}
                onClick={() => go(index + 1)}
              >
                <ChevronRight />
              </button>
            </Tooltip>
            <i aria-hidden />
            <Tooltip
              label={tip(
                copied ? t("Copied", "已复制") : linkLabel,
                isMac ? "⌘L" : "Ctrl+L",
              )}
              side="top"
            >
              <button type="button" aria-label={linkLabel} onClick={copy}>
                {copied ? <Check /> : <Share />}
              </button>
            </Tooltip>
            <Tooltip
              label={tip(screenLabel, fullscreen ? "esc" : undefined)}
              side="top"
            >
              <button
                type="button"
                aria-label={screenLabel}
                onClick={canFullscreen ? toggle : () => setFit(!fit)}
              >
                {(canFullscreen ? fullscreen : fit) ? (
                  <Minimize2 />
                ) : (
                  <Maximize2 />
                )}
              </button>
            </Tooltip>
            <Tooltip
              label={tip(exitLabel, fullscreen ? undefined : "esc")}
              side="top"
            >
              <Dialog.Close type="button" aria-label={exitLabel}>
                <X />
              </Dialog.Close>
            </Tooltip>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
