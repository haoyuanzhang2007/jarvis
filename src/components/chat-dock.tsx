"use client";

import { useSurfaceTransition } from "./ui/use-surface-transition";
import { clipDocumentSlide, slideGeometry, slideGutter } from "./ui/document-slide";
import { desktopLabel } from "@/lib/desktop-locale";
import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useMemo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { usePathname } from "next/navigation";
import { Check, PanelRight, PictureInPicture2, Square } from "lucide-react";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  ResizablePanel,
  clampPanelSize,
} from "@/components/ui/resizable-panel";
import { REVEAL_INSERTION_EVENT } from "@/lib/editor-events";
import { Z } from "@/lib/design-tokens";

const DEFAULT_WIDTH = 360;
const MIN_WIDTH = 320;
const MAX_WIDTH = 760;
const WIDTH_KEY = "latent:assistant-width";
const FLOAT_KEY = "latent:assistant-floating-width";
const MODE_KEY = "latent:assistant-mode";
const floatingWidth = 450;
const floatingHeight = 500;
const initialPosition = { right: 12, bottom: 12 };
type DockMode = "sidebar" | "floating";
type Mode = DockMode | "full";
const ChatLayout = createContext<{
  mode: Mode;
  switchMode: (mode: Mode) => void;
  exitFull: () => void;
}>({ mode: "sidebar", switchMode: () => {}, exitFull: () => {} });

export function useChatLayout() {
  return useContext(ChatLayout);
}

/** The same menu owns the conversation and its presentation. */
export function ChatModeItems({
  locale,
  onSwitch,
}: {
  locale: string;
  onSwitch: (next: Mode) => void;
}) {
  const { mode, switchMode } = useChatLayout();
  const zh = locale.startsWith("zh");
  const choices = [
    ["sidebar", PanelRight, zh ? "侧边栏" : "Sidebar"],
    ["floating", PictureInPicture2, zh ? "浮动窗口" : "Floating"],
    ["full", Square, zh ? "全屏" : "Full screen"],
  ] as const;
  return choices.map(([key, Icon, label]) => (
    <DropdownMenuItem
      key={key}
      data-mode-item={key}
      aria-current={mode === key || undefined}
      onSelect={() => {
        onSwitch(key);
        switchMode(key);
      }}
    >
      <Icon aria-hidden />
      {label}
      {key === mode && <Check className="ms-auto" aria-hidden />}
    </DropdownMenuItem>
  ));
}

export function ChatDock({
  open,
  onClose,
  children,
  onOverlayChange,
  prepareOnIdle,
  routeFull=false,onExitRoute,
  locale = "en",
}: {
  prepareOnIdle?: () => Promise<boolean>;
  routeFull?:boolean;onExitRoute?:()=>void;
  locale?: string;
  onOverlayChange?: (overlay: boolean) => void;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const clip = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState({ width: 1080, height: 720 });
  const pathname = usePathname();
  const [dockMode, setDockMode] = useState<DockMode>("sidebar");
  // Full screen is local to this page. Switching pages or reopening the
  // panel returns to the user's last dock position without losing the chat.
  const [fullPath, setFullPath] = useState<string | null>(null);
  const full = routeFull || (fullPath !== null && fullPath === pathname);
  const mode: Mode = full ? "full" : dockMode;
  const [widths, setWidths] = useState({
    sidebar: DEFAULT_WIDTH,
    floating: floatingWidth,
  });
  const [mounted, setMounted] = useState(false);
  const [position, setPosition] = useState(initialPosition);
  const [height, setHeight] = useState(floatingHeight);
  const [moving, setMoving] = useState(false);
  const drag = useRef<{
    x: number;
    y: number;
    right: number;
    bottom: number;
    height: number;
    resize: boolean;
    id: number;
  } | null>(null);
  const previous = useRef<DOMRect | null>(null);
  const floating = mode === "floating";
  const overlay = mode === "sidebar" && available.width < 740;
  const max = Math.max(
    1,
    Math.min(MAX_WIDTH, available.width - (floating ? 24 : overlay ? 0 : 380)),
  );
  const min = Math.min(MIN_WIDTH, max);
  const initial = floating ? floatingWidth : DEFAULT_WIDTH;
  const width = full
    ? available.width
    : clampPanelSize(widths[dockMode], min, max, initial);
  // While sliding over the page, keep its original layout. Commit the dock
  // only when the clip has arrived, or release it once at the start of exit.
  const docked = mode === "sidebar" && !overlay;
  const [motion, move] = useState<{
    docked: boolean;
    open: boolean;
    phase: "enter" | "leave" | "reverse" | null;
  }>({ docked, open, phase: null });
  if (motion.open !== open || docked !== motion.docked) {
    const phase = !docked || !motion.docked ? null
      : open ? "enter" : motion.phase === "enter" ? "reverse" : "leave";
    move({ docked, open, phase });
  }
  const slide = motion.phase;
  // Publish the layout state on the stage before painting. Looking down
  // through the entire chat with :has() can force style recalculation for
  // every saved message while the composer or a diagram changes.
  useLayoutEffect(() => {
    const stage = root.current?.parentElement;
    if (!stage || !docked || (!open && !slide)) return;
    stage.dataset.chatDock = slide ?? "open";
    return () => { delete stage.dataset.chatDock; };
  }, [docked, open, slide]);
  useSurfaceTransition(clip, slide, () => move({ docked, open, phase: null }));
  useLayoutEffect(() => {
    const stage = root.current?.parentElement;
    if (!slide || !stage) return;
    const geometry = slideGeometry(stage, width);
    const endWidth = geometry.width - width;
    const clear = geometry.paint && clipDocumentSlide(geometry.paint);
    stage.style.setProperty("--chat-slide-width", width + "px");
    stage.style.setProperty("--chat-slide-gutter", slideGutter(endWidth));
    return () => {
      clear?.();
      stage.style.removeProperty("--chat-slide-width");
      stage.style.removeProperty("--chat-slide-gutter");
    };
  }, [slide, width, available.width]);

  const maxHeight = Math.max(1, available.height - 24);
  const minHeight = Math.min(342, maxHeight);
  const actualHeight = clampPanelSize(
    height,
    minHeight,
    maxHeight,
    floatingHeight,
  );
  const right = Math.max(
    12,
    Math.min(position.right, available.width - width - 12),
  );
  const bottom = Math.max(
    12,
    Math.min(position.bottom, available.height - actualHeight - 12),
  );
  useEffect(() => {
    if (open) setMounted(true);
    if (!open || fullPath !== pathname) setFullPath(null);
  }, [open, pathname, fullPath]);

  // On Mac, a keyboard shortcut has no preceding hover to warm the
  // composer. Mount it once while hidden and idle, after the page settles.
  // Until opened there is no active thread, selection, dictation or model
  // lookup. Browser sessions keep loading the whole panel on demand.
  useEffect(() => {
    if (!prepareOnIdle || mounted || open) return;
    let idle: number | undefined;
    let cancelled = false;
    const prepare = async () => {
      // Keep a speculative import outside the mounted tree. Reloading during
      // the download can cancel it. An unopened tool must not take the
      // workspace to the error boundary, and opening it can retry the load.
      if (document.visibilityState !== "visible" || !(await prepareOnIdle())) return;
      if (!cancelled && document.visibilityState === "visible") startTransition(() => setMounted(true));
    };
    const delay = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === "function")
        idle = window.requestIdleCallback(prepare);
      else prepare();
    }, 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(delay);
      if (idle !== undefined) window.cancelIdleCallback(idle);
    };
  }, [open, mounted, prepareOnIdle]);

  useLayoutEffect(() => {
    try {
      const size = (key: string, fallback: number) =>
        clampPanelSize(
          Number(localStorage.getItem(key) || fallback),
          MIN_WIDTH,
          MAX_WIDTH,
          fallback,
        );
      setWidths({
        sidebar: size(WIDTH_KEY, DEFAULT_WIDTH),
        floating: size(FLOAT_KEY, floatingWidth),
      });
      if (localStorage.getItem(MODE_KEY) === "floating")
        setDockMode("floating");
    } catch {
      /* Storage is optional. */
    }
    const parent = root.current?.parentElement;
    if (!parent) return;
    setAvailable({ width: parent.clientWidth, height: parent.clientHeight });
    const resize = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setAvailable({ width, height });
    });
    resize.observe(parent);
    return () => resize.disconnect();
  }, []);
  useLayoutEffect(
    () => onOverlayChange?.(overlay || full),
    [overlay, full, onOverlayChange],
  );

  const switchMode = useCallback(
    (next: Mode) => {
      if (next === mode) return;
      previous.current = root.current?.getBoundingClientRect() ?? null;
      if (next === "full") {
        setFullPath(pathname);
        return;
      }
      setFullPath(null);
      if(routeFull)onExitRoute?.();
      setDockMode(next);
      try {
        localStorage.setItem(MODE_KEY, next);
      } catch {
        /* Optional. */
      }
    },
    [mode, pathname,routeFull,onExitRoute],
  );
  // A full chat covers the page and puts it out of the tab order. Reveal
  // the edited page before focusInsertion routes the next Cmd+Z to it.
  useEffect(() => {
    const stage = root.current?.parentElement;
    if (!stage || !open || !(full || overlay)) return;
    const reveal = () => {
      if (dockMode === "sidebar" && available.width < 740) onClose();
      else switchMode(dockMode);
    };
    stage.addEventListener(REVEAL_INSERTION_EVENT, reveal);
    return () => stage.removeEventListener(REVEAL_INSERTION_EVENT, reveal);
  }, [available.width, dockMode, full, onClose, open, overlay, switchMode]);

  // Pointer moves change geometry only. Keep the layout context stable to
  // avoid rendering every saved answer on each drag event.
  const layout = useMemo(
    () => ({
      mode,
      switchMode,
      exitFull: () => switchMode(dockMode),
    }),
    [mode, switchMode, dockMode],
  );
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = null;
    const node = root.current;
    if (
      !node ||
      !before ||
      !open ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const after = node.getBoundingClientRect();
    if (!after.width || !after.height || !before.width || !before.height)
      return;
    const delta =
      "translate(" +
      (before.right - after.right) +
      "px," +
      (before.bottom - after.bottom) +
      "px)";
    node.animate(
      [
        {
          transform: delta + " scale(.97)",
          opacity: 0.72,
          transformOrigin: "right bottom",
        },
        { transform: "none", opacity: 1, transformOrigin: "right bottom" },
      ],
      { duration: 210, easing: "cubic-bezier(.2,.8,.25,1)" },
    );
  }, [mode, open]);

  const begin = (event: ReactPointerEvent<HTMLDivElement>) => {
    const el = event.target as Element;
    const resize = !!el.closest(".agent-resize-height");
    if (
      !floating ||
      !event.isPrimary ||
      event.button !== 0 ||
      !event.currentTarget.contains(el) ||
      (!resize &&
        (!el.closest(".assistant-bar") ||
          el.closest("button,a,input,[role=menuitem]")))
    )
      return;
    event.preventDefault();
    // Keep native click/double-click targeting on the handle. Capturing on
    // the outer dock redirects both clicks and makes reset unreachable.
    el.closest<HTMLElement>(
      resize ? ".agent-resize-height" : ".assistant-bar",
    )?.setPointerCapture(event.pointerId);
    setMoving(true);
    drag.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      right,
      bottom,
      resize,
      height: actualHeight,
    };
  };
  const changeHeight = (next: number) =>
    setHeight(
      clampPanelSize(
        next,
        minHeight,
        available.height - bottom - 12,
        floatingHeight,
      ),
    );
  return (
    <>
      <button
        type="button"
        aria-label={locale.startsWith("zh") ? "关闭对话" : "Dismiss chat"}
        onClick={onClose}
        data-visible={open && overlay}
        inert={!open || !overlay}
        style={{ zIndex: Z.sidebar - 1 }}
        className="workspace-scrim fixed inset-0 bg-overlay"
      />
      <div
        className="assistant-dock"
        data-open={open}
        data-overlay={overlay}
        data-slide={slide ?? undefined}
        data-floating={floating || undefined}
        data-full={full || undefined}
        data-moving={moving || undefined}
        ref={root}
        inert={!open}
        aria-hidden={!open}
        style={{
          zIndex: Z.sidebar,
          width: full ? "100%" : open || slide || floating || overlay ? width : 0,
          ...(floating ? { right, bottom, height: actualHeight } : {}),
        }}
        onPointerDown={begin}
        onPointerMove={(event) => {
          const start = drag.current;
          if (!start || event.pointerId !== start.id) return;
          if (start.resize)
            changeHeight(start.height + start.y - event.clientY);
          else
            setPosition({
              right: clampPanelSize(
                start.right + start.x - event.clientX,
                12,
                available.width - width - 12,
                16,
              ),
              bottom: clampPanelSize(
                start.bottom + start.y - event.clientY,
                12,
                available.height - actualHeight - 12,
                16,
              ),
            });
        }}
        onLostPointerCapture={(event) => {
          if (drag.current?.id === event.pointerId) {
            drag.current = null;
            setMoving(false);
          }
        }}
        onDoubleClick={(event) => {
          const el = event.target as Element;
          if (
            floating &&
            el.closest(".assistant-bar") &&
            !el.closest("button,a")
          )
            setPosition(initialPosition);
        }}
      >
        {/* Keep its text wrapped at the open width while the dock is hidden. */}
        <div
          ref={clip}
          className="assistant-clip"
          style={mode === "sidebar" ? { width } : undefined}
        >
          <ResizablePanel
            label={desktopLabel(locale, "Resize AI chat")}
            defaultWidth={initial}
            width={width}
            edge="start"
            min={full ? width : min}
            max={full ? width : max}
            onResize={(value) =>
              setWidths((old) => ({ ...old, [dockMode]: value }))
            }
            onResizeEnd={(next) => {
              try {
                localStorage.setItem(
                  floating ? FLOAT_KEY : WIDTH_KEY,
                  String(next),
                );
              } catch {
                /* Optional. */
              }
            }}
            className="assistant-surface h-full bg-bg"
            handleTitle={
              locale.startsWith("zh")
                ? "拖动以调整大小，双击可重置"
                : "Drag to resize · Double-click to reset"
            }
            handleClassName="assistant-resizer"
          >
            <ChatLayout.Provider value={layout}>
              {(open || mounted) && children}
            </ChatLayout.Provider>
          </ResizablePanel>
        </div>
        {floating && (
          <div
            role="separator"
            className="agent-resize-height focus-ring"
            tabIndex={0}
            aria-label={
              locale.startsWith("zh") ? "调整对话高度" : "Resize chat height"
            }
            aria-orientation="horizontal"
            aria-valuenow={actualHeight}
            aria-valuemin={minHeight}
            aria-valuemax={available.height - bottom - 12}
            onKeyDown={(event) => {
              if (event.key === "ArrowUp")
                changeHeight(actualHeight + (event.shiftKey ? 40 : 10));
              else if (event.key === "ArrowDown")
                changeHeight(actualHeight - (event.shiftKey ? 40 : 10));
              else if (event.key === "Home") changeHeight(minHeight);
              else if (event.key === "End") changeHeight(maxHeight);
              else return;
              event.preventDefault();
            }}
            onDoubleClick={() => {
              setPosition(initialPosition);
              setHeight(floatingHeight);
            }}
          />
        )}
      </div>
    </>
  );
}
