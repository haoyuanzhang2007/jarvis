import type { Editor, EditorEvents } from "@tiptap/core";
import type { PluginKey } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { DUR, EASE } from "@/lib/design-tokens";
import {
  FLIP_ID_ATTRIBUTE,
  LAYOUT_SHIFT_DURATION_MS,
  flipDelta,
  nearViewport,
  shouldAnimateLayout,
  type FlipPoint,
} from "@/lib/layout-shift";
import { sameTopLevelIds } from "./document-features";
import { createdBookmarkId } from "./bookmark-preview";
import { rowMotion, type RowMotion } from "./block-commands";

const selector = ":scope > [" + FLIP_ID_ATTRIBUTE + "]";
const reduceQuery = "(prefers-reduced-motion: reduce)";
type Shift = { animation: Animation; dx: number; dy: number };

// Use the eased progress of our own transform only. The layout coordinates
// exclude both the animation and any scroll that happened during the edit.
function position(node: HTMLElement, shift?: Shift): FlipPoint {
  const progress = shift?.animation.effect?.getComputedTiming().progress;
  const remaining = progress == null ? 0 : 1 - progress;
  return {
    x: node.offsetLeft + (shift?.dx ?? 0) * remaining,
    y: node.offsetTop + (shift?.dy ?? 0) * remaining,
  };
}

// Measure the actual two states of a structural edit, not every intermediate
// layout since the document opened. This also handles a reflow immediately
// before a paste, when ResizeObserver has not delivered the new sizes yet.
export function trackDocumentMotion(
  editor: Editor,
  foldKey?: PluginKey,
  animateEdits?: (view: EditorView, previous: PMNode) => void,
) {
  const root = editor.view.dom;
  const win = root.ownerDocument.defaultView;
  const media = win?.matchMedia(reduceQuery);
  const active = new Map<HTMLElement, Shift>();
  let before: { positions: Map<string, FlipPoint | null>; previous?: PMNode } | undefined;
  let rows: { from: FlipPoint; to: number }[] | undefined;
  let newCard: number | undefined;
  function clearShifts() {
    for (const shift of active.values()) shift.animation.cancel();
    active.clear();
  }
  function stop() {
    clearShifts();
    for (const animation of root.getAnimations?.({ subtree: true }) ?? []) {
      if (animation.id.startsWith("latent-block-")) animation.cancel();
    }
    before = undefined;
    rows = undefined;
    newCard = undefined;
  }
  function prepare({ nextState, transaction }: EditorEvents["beforeTransaction"]) {
    before = undefined;
    rows = undefined;
    newCard = undefined;
    const previous = editor.state.doc;
    const fold = foldKey && transaction?.getMeta(foldKey);
    const structural = previous !== nextState.doc && !sameTopLevelIds(previous, nextState.doc);
    const card = transaction && createdBookmarkId(nextState, transaction);
    const moved = transaction?.getMeta(rowMotion) as RowMotion | undefined;
    if (!moved && !structural && !card && !(fold && ("toggle" in fold || "set" in fold))) return;
    if (
      !win ||
      !root.isConnected ||
      editor.view.composing ||
      transaction?.getMeta("composition") ||
      transaction?.getMeta("preventUpdate") ||
      !shouldAnimateLayout({
        dragging: root.ownerDocument.body.dataset.dragging === "1",
        // WebKit can deliver a cached MediaQueryList change a frame late.
        reducedMotion: win.matchMedia(reduceQuery).matches,
      })
    )
      return;
    if (moved) {
      // Nested items have no persistent DOM id. Measure just the affected
      // rows, relative to the editor so scrolling cannot change the delta.
      const origin = root.getBoundingClientRect();
      rows = [];
      for (const { from, to } of moved) {
        const el = editor.view.nodeDOM(from);
        if (!(el instanceof HTMLElement)) continue;
        const box = el.getBoundingClientRect();
        if (box.height && nearViewport(box, win))
          rows.push({ from: { x: box.x - origin.x, y: box.y - origin.y }, to });
      }
      return;
    }
    // The card itself opens the gap. Translating following rows up as well
    // would run the text straight through the preview while it loads.
    if (card) {
      const after = nextState.selection.$from;
      newCard = after.posAtIndex(after.index(0) - 1, 0);
      return;
    }
    const caret = nextState.selection?.$from;
    if (caret?.depth === 1 && nextState.selection.empty && caret.parent.isTextblock &&
        !caret.parent.content.size && nextState.doc.childCount === previous.childCount + 1) {
      // Return on an empty suffix must leave the next line available in
      // the same frame. Never slide a neighbour across a live caret.
      const index = caret.index(0);
      if (index && previous.maybeChild(index - 1)?.isTextblock &&
          nextState.doc.child(index - 1).isTextblock) {
        if (active.size) stop();
        return;
      }
    }
    before = { positions: new Map(), previous: structural ? previous : undefined };
    for (const node of root.querySelectorAll<HTMLElement>(selector)) {
      const id = node.getAttribute(FLIP_ID_ATTRIBUTE);
      if (id) before.positions.set(id, node.hasAttribute?.("data-heading-folded")
        ? null : position(node, active.get(node)));
    }
  }
  function shift(node: HTMLElement, dx: number, dy: number) {
    const transform = "translate(" + dx + "px, " + dy + "px)";
    const animation = node.animate([{ transform }, { transform: "none" }], {
      duration: LAYOUT_SHIFT_DURATION_MS,
      easing: EASE.smooth,
    });
    active.set(node, { animation, dx, dy });
    animation.onfinish = animation.oncancel = () => {
      if (active.get(node)?.animation === animation) active.delete(node);
    };
  }
  function play() {
    if (rows) {
      const items = rows;
      rows = undefined;
      // The first sample included any interrupted animation. Clear it before
      // reading final layout, then animate from that exact visible position.
      clearShifts();
      if (!win || !root.isConnected || !items.length) return;
      const origin = root.getBoundingClientRect();
      const moves = [];
      for (const { from, to } of items) {
        const node = editor.view.nodeDOM(to);
        if (!(node instanceof HTMLElement) || !node.animate) continue;
        const box = node.getBoundingClientRect();
        const delta = flipDelta(from, { x: box.x - origin.x, y: box.y - origin.y });
        if (box.height && delta && nearViewport(box, win, delta)) moves.push({ node, ...delta });
      }
      for (const { node, dx, dy } of moves) shift(node, dx, dy);
      return;
    }
    if (newCard !== undefined) {
      const at = newCard;
      newCard = undefined;
      const block = editor.view.nodeDOM(at);
      const card = block instanceof Element && block.querySelector<HTMLElement>(".latent-bookmark-card");
      if (card && card.animate && card.offsetHeight) {
        card.animate([{ maxHeight: "0px", opacity: 0.45 }, { maxHeight: card.offsetHeight + "px", opacity: 1 }],
          { id: "latent-block-bookmark", duration: DUR.fast, easing: EASE.smooth });
      }
      return;
    }
    const snapshot = before;
    before = undefined;
    if (!snapshot || !win || !root.isConnected) return;
    const moves: { node: HTMLElement; dx: number; dy: number }[] = [];
    const revealed: HTMLElement[] = [];
    const nodes = root.querySelectorAll<HTMLElement>(selector);
    for (const node of nodes) {
      if (node.hasAttribute?.("data-heading-folded") || !node.animate) continue;
      const from = snapshot.positions.get(node.getAttribute(FLIP_ID_ATTRIBUTE) ?? "");
      if (from === null && (nodes.length <= 48 || nearViewport(node.getBoundingClientRect(), win))) {
        revealed.push(node);
      }
      if (!from) continue;
      const delta = flipDelta(from, { x: node.offsetLeft, y: node.offsetTop });
      if (
        !delta ||
        (nodes.length > 48 &&
          !nearViewport(node.getBoundingClientRect(), win, delta))
      )
        continue;
      moves.push({ node, ...delta });
    }
    clearShifts();
    if (snapshot.previous) animateEdits?.(editor.view, snapshot.previous);
    for (const node of revealed) {
      node.animate([{ opacity: 0 }, { opacity: 1 }], {
        id: "latent-block-reveal", duration: DUR.fast, easing: EASE.smooth,
      });
    }
    for (const { node, dx, dy } of moves) shift(node, dx, dy);
  }
  media?.addEventListener?.("change", stop);
  root.addEventListener?.("dragstart", stop, true);
  editor.on("beforeTransaction", prepare);
  editor.on("transaction", play);
  return () => {
    editor.off("beforeTransaction", prepare);
    editor.off("transaction", play);
    root.removeEventListener?.("dragstart", stop, true);
    media?.removeEventListener?.("change", stop);
    stop();
  };
}
