"use client";

/**
 * Editor motion tokens and the presentational row chrome.
 *
 * Extracted from ./page-editor; the public import path stays stable through
 * that module's re-export. The ProseMirror plugin that plays the drag
 * effects stays with the editor.
 */
import { useEffect, useRef, useState } from "react";
import { watchRowGrip } from "./grip-motion";
import { Tooltip, TooltipProvider } from "@/components/ui/tooltip";
import { useIsMac } from "@/lib/use-is-mac";
import { desktopLabel } from "@/lib/desktop-locale";
import { GripVertical, Plus } from "lucide-react";
import { DUR, EASE } from "@/lib/design-tokens";

/* ----------------------------------------------------------- motion (§6/§19) */

/** The two block-lifecycle motions the editor animates. */
export type BlockMotion = "insert" | "remove";

/**
 * Neighbours tracked by FLIP already slide to their new positions. Reveal
 * the block in the opening gap without changing its layout under the caret.
 * Untracked node views still need the measured height to move their siblings.
 */
export function blockMotionFrames(action: BlockMotion, height: number | "reveal"): Keyframe[] {
  if (height === "reveal") {
    const hidden = { clipPath: "inset(0 0 100% 0)", opacity: 0 };
    const shown = { clipPath: "inset(0 0 0% 0)", opacity: 1 };
    return action === "insert" ? [hidden, shown] : [shown, hidden];
  }
  const measured = Number.isFinite(height) && height > 0 ? `${Math.round(height)}px` : "0px";
  const hidden: Keyframe = { height: "0px", opacity: 0, overflow: "hidden" };
  const shown: Keyframe = { height: measured, opacity: 1, overflow: "hidden" };
  return action === "insert" ? [hidden, shown] : [shown, hidden];
}

/** Duration + easing for a block lifecycle animation (base token, smooth). */
export function blockMotionOptions(): { duration: number; easing: string } {
  return { duration: DUR.base, easing: EASE.smooth };
}

/** Stable animation id. Keep the marker off the editable DOM. */
export function blockMotionClass(action: BlockMotion): string {
  return action === "insert" ? "latent-block-insert" : "latent-block-remove";
}

/**
 * ProseMirror drop-cursor options: the drag destination is a 2px accent line
 * (FRONTEND_PLAN 19.8). Fed straight to `dropCursor`, so the indicator needs no
 * bespoke stylesheet and always uses the accent token.
 */
export function dropIndicatorOptions(): { color: string; width: number; class: string } {
  return { color: "var(--accent)", width: 2, class: "latent-drop-indicator" };
}

/**
 * Root class while a drag is live. Dragging must track the cursor 1:1, so the
 * whole editor drops its transitions (DESIGN_SYSTEM §6 "Dragging is 1:1").
 */
export function dragActiveClass(active: boolean): string {
  return active ? "u-no-transition latent-drag-active" : "";
}

/** Inline lift for the block under the cursor: shadow-2 + a slight scale. */
export function dropLiftStyle(): { boxShadow: string; transform: string } {
  return { boxShadow: "var(--shadow-2)", transform: "scale(1.01)" };
}

/** Spring-settle keyframes played when a drag ends (popovers/drag settle). */
export function dropSettleFrames(): Keyframe[] {
  return [
    { transform: "scale(1.01)", boxShadow: "var(--shadow-2)", offset: 0 },
    { transform: "scale(1)", boxShadow: "var(--shadow-1)", offset: 1 },
  ];
}

/** Duration + easing for the drag settle (base token, spring ease). */
export function dropSettleOptions(): { duration: number; easing: string } {
  return { duration: DUR.base, easing: EASE.spring };
}

/** Visibility inputs for a block's hover chrome (grip + add). */
export type RowChromeState = {
  hovered?: boolean;
  focused?: boolean;
  selected?: boolean;
};

/**
 * The drag handle + add-button fade in on row hover and stay put while the row
 * is focused or selected, so the keyboard path gets the same affordances as the
 * pointer (DESIGN_SYSTEM §8/§9). Movement is limited to the icons.
 */
export function rowChromeClass(state: RowChromeState = {}): string {
  const visible = Boolean(state.hovered || state.focused || state.selected);
  return `latent-row-chrome u-colors ${visible ? "opacity-100" : "opacity-0"}`;
}

/**
 * Presentational block chrome: the drag grip and the + action.
 *
 * The grip is decorative — the surrounding `DragHandle` owns the actual drag
 * behaviour. The + is a real button: it appends an empty paragraph after the
 * block the handle targets, which is the affordance users expect when hovering
 * a row (especially a to-do item).
 */
export function EditorRowChrome({
  state = {},
  onAdd,
  onMenu,
  headingLevel = 0,
  tableHandle = false,
  locale = "en",
  addLabel = desktopLabel(locale, "Add a block below"),
}: {
  state?: RowChromeState;
  onAdd?: (above: boolean) => void;
  onMenu?: (anchor: DOMRect) => void;
  headingLevel?: number;
  tableHandle?: boolean;
  locale?: string;
  addLabel?: string;
}) {
  const visible = Boolean(state.hovered || state.focused || state.selected);
  const chrome = useRef<HTMLSpanElement>(null);
  // Pointer capture starts before the drag threshold. A pending hover timer
  // can fire while the button is held still, even if no tip was visible yet.
  const tipBlocked = useRef(false);
  const [tip, setTip] = useState<"grip" | "add" | null>(null);
  function changeTip(action: "grip" | "add", open: boolean) {
    if (!open) {
      setTip(current => current === action ? null : current);
      return;
    }
    const flags = chrome.current?.ownerDocument.body.dataset;
    if (!tipBlocked.current && !flags?.dragging && !flags?.marquee) setTip(action);
  }
  useEffect(() => {
    if (chrome.current) return watchRowGrip(chrome.current);
  }, []);
  const zh = locale.startsWith("zh");
  const mac = useIsMac();
  const command = mac ? "⌘/" : "Ctrl+/";
  const alt = mac ? "Option" : "Alt";
  return (
    <TooltipProvider delayDuration={350}>
    <span
      ref={chrome}
      className={rowChromeClass(state)}
      data-row-chrome=""
      data-table-handle={tableHandle || undefined}
      data-heading-level={headingLevel || undefined}
      data-chrome-visible={visible ? "true" : "false"}
      onPointerDownCapture={() => {
        tipBlocked.current = true;
        setTip(null);
      }}
      onPointerMoveCapture={event => {
        if (event.buttons) event.preventDefault();
        else tipBlocked.current = false;
      }}
      onFocusCapture={event => {
        if (event.target.matches(":focus-visible")) tipBlocked.current = false;
      }}
    >
      {onMenu ? (
        <Tooltip className="row-action-tip" open={tip === "grip"} onOpenChange={open => changeTip("grip", open)}
          delayDuration={360} sideOffset={4} disableHoverableContent label={<>
          <span><strong>{zh?"拖动":"Drag"}</strong>{zh?"以移动":" to move"}</span>
          <span><strong>{alt}{zh?" 拖动":"-drag"}</strong>{zh?"以复制":" to copy"}</span>
          <span><strong>{zh?"点击":"Click"}</strong>{zh?"或按 ":" or "}<strong>{command}</strong>{zh?" 打开菜单":" to open menu"}</span>
        </>}>
        <button
          className="latent-drag-handle focus-ring"
          type="button"
          aria-label={desktopLabel(locale, "Block actions")}
          onClick={(event) => {
            // Radix cancels its pending hover timer after this click. Marking
            // the click as prevented lets a late tip intercept the menu's Esc.
            event.stopPropagation();
            onMenu(event.currentTarget.getBoundingClientRect());
          }}
        >
          <GripVertical className="h-3.5 w-3.5" strokeWidth={1.8} />
        </button>
        </Tooltip>
      ) : (
        <span className="latent-drag-handle" aria-hidden="true">
          <GripVertical className="h-3.5 w-3.5" strokeWidth={1.8} />
        </span>
      )}
      {onAdd ? (
        <Tooltip className="row-action-tip" open={tip === "add"} onOpenChange={open => changeTip("add", open)}
          delayDuration={360} sideOffset={4} disableHoverableContent label={<>
          <span><strong>{zh?"点击":"Click"}</strong>{zh?"在下方添加":" to add below"}</span>
          <span><strong>{alt}{zh?" 点按":"-click"}</strong>{zh?"在上方添加":" to add above"}</span>
        </>}>
        <button
          type="button"
          className="latent-row-add focus-ring border-0 bg-transparent p-0"
          aria-label={addLabel}
          draggable={false}
          contentEditable={false}
          onMouseDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onClick={(event) => {
            event.stopPropagation();
            onAdd(event.altKey);
          }}
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={1.8} />
        </button>
        </Tooltip>
      ) : (
        <span className="latent-row-add" aria-hidden="true">
          <Plus className="h-3.5 w-3.5" strokeWidth={1.8} />
        </span>
      )}
    </span>
    </TooltipProvider>
  );
}

