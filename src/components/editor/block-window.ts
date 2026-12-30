import type { Editor, EditorEvents, NodeViewRendererProps } from "@tiptap/core";
import { predictHeights } from "./window-heights";
import type { DocumentParts } from "./document-parts";
import { hydrate, partRead, previewRows, reindex } from "./window-transactions";
import { Paragraph } from "@tiptap/extension-paragraph";
import { FIND_PAGE_EVENT, MATERIALIZE_BLOCK_EVENT } from "@/lib/editor-events";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { documentViewport } from "../document-preload";
import { blockPages, pageRange, type BlockPage } from "./block-pages";
import {
  cacheHeights,
  measureLive,
  paragraphProbe,
  reuseHeights,
} from "./block-measure";

// A directory slot becomes a real paragraph only when its extent is
// needed. Offscreen text is never laid out just to compute scroll height.
export function createBlockWindow(version: string, parts?: DocumentParts) {
  let pages: BlockPage[] | undefined;
  const owners = new Map<number, BlockPage>();
  let decorations = DecorationSet.empty;
  let released = false;
  let attached: (() => void) | undefined;

  function paragraph({
    node,
    view,
    getPos,
    HTMLAttributes,
  }: NodeViewRendererProps) {
    if (!pages) {
      pages = blockPages(view.state.doc, parts);
      for (const page of pages)
        for (const row of page.rows) owners.set(row.pos, page);
    }
    const pos = getPos();
    const page = released || pos === undefined ? undefined : owners.get(pos);
    const live = !page || page.live;
    const first = page?.rows[0].pos === pos;
    const dom = view.dom.ownerDocument.createElement(
      live ? "p" : first ? "div" : "template",
    );
    if (live) {
      for (const [key, value] of Object.entries(HTMLAttributes))
        if (value != null) dom.setAttribute(key, String(value));
    } else if (page && first) {
      dom.dataset.run = String(page.start);
      dom.dataset.pageGap = String(page.rows.length);
      dom.style.cssText = "height:" + page.height + "px";
      dom.setAttribute("aria-hidden", "true");
    }
    if (page) {
      if (first) page.first = dom;
      if (page.rows.at(-1)!.pos === pos) page.last = dom;
    }
    let current = node;
    return {
      dom,
      contentDOM: live ? dom : undefined,
      update(next: PMNode) {
        if (page && live !== page.live) return false;
        if (!next.sameMarkup(current)) return false;
        current = next;
        return true;
      },
    };
  }

  function attach(editor: Editor) {
    const groups = pages;
    if (!groups?.some((p) => !p.live) || released) return;
    const view = editor.view;
    const body = view.dom;
    const root = documentViewport(body) as HTMLElement | null;
    const doc = body.ownerDocument;
    const win = doc.defaultView!;
    let original = view.state.doc;
    const dense =
      groups.filter((p) => p.rows.length === 8).length * 16 >=
      original.childCount;
    let settle = 0;
    let pauseUntil = 0;
    let resume = 0;
    let adjustment = NaN;
    let painted: BlockPage[] = [];
    let from = -1;
    let to = -1;
    let disposed = false;
    let task = 0;
    let screen = 0;
    let lastTop = -Infinity;
    let direction = 1;
    let width = 0;
    let key = "";
    let probe: ReturnType<typeof paragraphProbe> | undefined;
    let pending: BlockPage[] = [];
    let wake = 0;
    let nextPaint = 0;
    let requestToken = 0;
    const parked = new Map<BlockPage, DocumentFragment>();
    function parkFragment(group: BlockPage, frag: DocumentFragment) {
      if (parked.size >= 40) parked.delete(parked.keys().next().value!);
      parked.set(group, frag);
    }
    const column = body.closest(".document-root");
    const header = column?.querySelector(".document-header");

    // Empty attributes change the membership of the outer decoration set.
    // PM calls update on just the affected node views. No user transaction,
    // plugin history, autosave or alternative document schema is involved.
    function indexDecorations() {
      const changes: Decoration[] = [];
      for (const page of groups!) {
        if (page.live === page.initial) continue;
        for (const { node, pos } of page.rows)
          changes.push(Decoration.node(pos, pos + node.nodeSize, {}));
      }
      decorations = DecorationSet.create(original, changes);
    }
    function redraw() {
      indexDecorations();
      view.updateState(view.state);
    }
    function layout(group: BlockPage) {
      if (group.first && !group.live)
        group.first.style.height = group.height + "px";
    }
    // While the wheel is moving, fill the run's non-editable node view
    // directly. Reconciliation of the full PM document during each frame
    // is orders of magnitude more work than displaying the next run.
    function preview(group: BlockPage) {
      const target = group.first!;
      if (group.live || target.firstChild) return;
      probe ??= paragraphProbe(body, original);
      const hit = parked.get(group);
      if (hit) {
        parked.delete(group);
        target.appendChild(hit);
      } else {
        const ready = previewRows(group, parts);
        if (!ready) return;
        target.appendChild(probe.paint(ready));
      }
      // During an immediate jump, the group may still have an estimated
      // height. Let its real paragraphs determine the height as they appear.
      if (!group.measured) target.style.height = "auto";
      target.removeAttribute("aria-hidden");
      delete target.dataset.pageGap;
      painted.push(group);
    }
    function park(group: BlockPage) {
      if (group.live || !group.first) return;
      if (
        (dense || group.first.querySelector(".latent-math-node")) &&
        group.first.firstChild
      ) {
        const fragment = doc.createDocumentFragment();
        while (group.first.firstChild)
          fragment.appendChild(group.first.firstChild);
        parkFragment(group, fragment);
      } else if (probe) probe.recycle(group.first);
      else group.first.replaceChildren();
      layout(group);
      group.first.setAttribute("aria-hidden", "true");
      group.first.dataset.pageGap = String(group.rows.length);
    }
    // After scrolling stops, hand the visible text and formulas back to
    // native editable node views. The caret's page survives all scrolling.
    function activate() {
      win.clearTimeout(settle);
      if (
        disposed ||
        view.isDestroyed ||
        !root ||
        view.composing ||
        view.state.doc !== original ||
        from < 0
      )
        return;
      if (parts) hydrate(view, parts, groups!.slice(from, to + 1));
      const selected = view.state.selection.$head.index(0);
      let changed = false;
      for (let i = 0; i < groups!.length; i++) {
        const group = groups![i];
        const live =
          !!group.pinned ||
          (selected >= group.start &&
            selected < group.start + group.rows.length) ||
          (i >= from && i <= to);
        if (
          live === group.live ||
          (live && parts && group.rows.some((row) => parts.ref(row.node)))
        )
          continue;
        if (!live) measureLive(group);
        group.live = live;
        changed = true;
      }
      if (changed) redraw();
      painted = painted.filter((p) => !p.live);
    }
    // Build a small lead of *detached* equation fragments. Scroll reuses
    // their original KaTeX DOM when reversing instead of typesetting twice.
    function warm(direction: number) {
      win.cancelAnimationFrame(nextPaint);
      if (!dense || !probe) return;
      let i = direction > 0 ? to + 1 : from - 1;
      const limit = i + direction * 8;
      const step = () => {
        if (disposed || view.isDestroyed || !probe || i === limit) return;
        const group = groups![i];
        if (!group) return;
        i += direction;
        if (!group.live && !group.first?.firstChild && !parked.has(group)) {
          const ready = previewRows(group, parts);
          if (!ready) return;
          try {
            parkFragment(group, probe.paint(ready));
          } catch {
            return;
          }
        }
        nextPaint = win.requestAnimationFrame(step);
      };
      nextPaint = win.requestAnimationFrame(step);
    }
    function update(event?: Event) {
      if (
        disposed ||
        !root ||
        view.isDestroyed ||
        view.state.doc !== original ||
        !groups!.length
      )
        return;
      const scroll = root.scrollTop;
      if (event && scroll !== adjustment)
        pauseUntil = win.performance.now() + 170;
      adjustment = NaN;
      win.clearTimeout(settle);
      settle = win.setTimeout(activate, 145);
      const distance = dense
        ? Math.max(1150, win.innerHeight * 1.4)
        : Math.max(3600, Math.min(7600, win.innerHeight * 5));
      if (event && Math.abs(scroll - lastTop) < (dense ? 140 : distance * 0.35))
        return;
      const travel = Number.isFinite(lastTop) ? Math.abs(scroll - lastTop) : 0;
      if (scroll !== lastTop) direction = scroll >= lastTop ? 1 : -1;
      lastTop = scroll;
      const bounds = root.getBoundingClientRect();
      [from, to] = pageRange(
        groups!,
        bounds.top - distance,
        bounds.bottom + distance,
        (i) => groups![i].first!.getBoundingClientRect().top,
      );
      const token = ++requestToken;
      // Work with source offsets, not mutable post-edit indices. An
      // arbitrary jump goes straight to its part. Look ahead in the travel
      // direction without starting a sequential read of the whole document.
      if (parts && !parts.ready) {
        let lo = Infinity,
          hi = -1;
        for (let j = from; j <= to; j++)
          for (const row of groups![j].rows) {
            const slot = parts.ref(row.node);
            if (slot) {
              lo = Math.min(lo, slot.index);
              hi = Math.max(hi, slot.index);
            }
          }
        if (hi < 0) {
          lo = groups![from].start;
          hi = groups![to].start + groups![to].rows.length - 1;
        }
        // A fast sweep can consume more than a hundred rows during one
        // local database round trip. Increase data lookahead independently
        // of DOM work. Do not treat a scrollbar jump as sustained velocity.
        const sweeping = travel > win.innerHeight && travel < distance * 2;
        const ahead = dense ? 96 : sweeping ? 320 : 120;
        const load = parts.load(
          direction < 0 ? lo - ahead : lo,
          direction > 0 ? hi + ahead : hi,
        );
        if (load)
          void load
            .then(() => {
              if (!disposed && token === requestToken) update();
            })
            .catch(() => {
              if (!disposed && token === requestToken)
                body.dispatchEvent(new Event("jarvis:part-error"));
            });
      }
      for (const group of painted) {
        if (group.measured || group.live || !group.first?.isConnected) continue;
        const height = group.first.getBoundingClientRect().height;
        if (height > 0) {
          group.height = height;
          group.measured = true;
        }
      }
      painted = painted.filter((group) => {
        if (group.live) return false;
        if (
          group.start >= groups![from].start &&
          group.start <= groups![to].start
        )
          return true;
        park(group);
        return false;
      });
      try {
        // Paint the visible rows first, then the small adjacent buffer.
        for (let i = from; i <= to; i++) preview(groups![i]);
        warm(direction);
      } catch {
        reveal();
      }
    }
    function pointer(e: PointerEvent) {
      const moving = e.type === "pointermove";
      if (moving && (e.buttons || (!e.movementX && !e.movementY))) return;
      if (!moving && (e.shiftKey || e.button !== 0)) return reveal();
      const target =
        e.target instanceof Element
          ? e.target.closest<HTMLElement>("[data-run]")
          : null;
      if (!target || !body.contains(target)) return;
      const start = Number(target.dataset.run);
      const index = groups!.findIndex((p) => p.start === start);
      if (index < 0 || view.composing) return reveal();
      from = Math.min(from < 0 ? index : from, index);
      to = Math.max(to, index);
      const formula = (e.target as Element).closest(".latent-math-node");
      activate();
      // Hover normally promotes the node before pointerdown. Touch and
      // stationary clicks during inertia have no preceding move. The old
      // target is now detached, so resolve the caret against the live view.
      if (moving) return;
      if (!formula) {
        const hit = view.posAtCoords({ left: e.clientX, top: e.clientY });
        if (hit && !view.isDestroyed) {
          e.preventDefault();
          view.dispatch(
            view.state.tr.setSelection(
              TextSelection.near(view.state.doc.resolve(hit.pos)),
            ),
          );
          view.focus();
        }
        return;
      }
      {
        const hit = doc
          .elementFromPoint(e.clientX, e.clientY)
          ?.closest(".latent-math-node");
        if (hit && hit !== formula) {
          e.preventDefault();
          hit.dispatchEvent(
            new PointerEvent("pointerdown", {
              bubbles: true,
              cancelable: true,
              clientX: e.clientX,
              clientY: e.clientY,
            }),
          );
        }
      }
    }

    function anchorDuring(fn: () => void) {
      if (!root || root.scrollTop < 1) return fn();
      const y = root.getBoundingClientRect().top + 54;
      const el = doc.elementFromPoint(
        body.getBoundingClientRect().left + body.clientWidth / 2,
        y,
      );
      let block = el;
      while (block && block.parentElement !== body) block = block.parentElement;
      const offset = block?.getBoundingClientRect().top;
      fn();
      if (offset !== undefined && block?.isConnected) {
        const change = block.getBoundingClientRect().top - offset;
        if (Math.abs(change) >= 1) {
          root.scrollTop += change;
          adjustment = root.scrollTop;
        }
      }
    }
    // The first layout may use fallback math fonts. Once the real fonts
    // arrive, recalibrate the unvisited runs against the native baseline.
    // Preserve the reader's visible anchor and leave painted runs natural.
    function calibrate() {
      let total = 0,
        rows = 0;
      for (const page of groups!)
        if (page.live) {
          measureLive(page);
          if (page.measured) {
            total += page.height + 2;
            rows += page.rows.length;
          }
        }
      if (!rows) return;
      if (parts) predictHeights(groups!, parts, total / rows);
      anchorDuring(() => {
        for (const page of groups!)
          if (!page.live && !page.first?.firstChild) {
            if (!parts) page.height = (total / rows) * page.rows.length - 2;
            layout(page);
          }
      });
    }
    function fontsLoaded() {
      if (disposed || !parts || !width) return;
      win.clearTimeout(resume);
      win.cancelAnimationFrame(task);
      task = win.requestAnimationFrame(measureNext);
    }
    function measureNext() {
      if (disposed || !body.isConnected) return;
      // Never compete for layout with a live scroll gesture. The visible
      // previews are measured directly and take priority over the backlog.
      const delay = pauseUntil - win.performance.now();
      if (delay > 0) {
        resume = win.setTimeout(() => {
          if (!disposed) task = win.requestAnimationFrame(measureNext);
        }, Math.ceil(delay));
        return;
      }
      const batch = pending
        .splice(0, dense ? 1 : 3)
        .filter((p) => !p.measured && !p.live);
      if (batch.length) {
        probe ??= paragraphProbe(body, original);
        try {
          probe.measure(batch);
        } catch {
          reveal();
          return;
        }
        anchorDuring(() => batch.forEach(layout));
      }
      if (pending.length) task = win.requestAnimationFrame(measureNext);
      else {
        if (parts) calibrate();
        else {
          for (const page of groups!) if (page.live) measureLive(page);
          cacheHeights(key, groups!);
        }
        body.dataset.windowMeasured = "true";
      }
    }
    function start() {
      if (!root || disposed || !body.isConnected) return reveal();
      width = body.getBoundingClientRect().width;
      const css = win.getComputedStyle(body);
      key =
        version &&
        [
          version,
          width,
          css.font,
          css.lineHeight,
          css.letterSpacing,
          win.devicePixelRatio,
        ].join("/");
      if (reuseHeights(key, groups!)) {
        groups!.forEach(layout);
        body.dataset.windowMeasured = "true";
      } else {
        // Reserve the whole document immediately. Measure the live pages
        // first, and refine the rest in short batches after the first paint.
        calibrate();
        pending = parts ? [] : groups!.filter((p) => !p.live);
        task = win.requestAnimationFrame(() => {
          void doc.fonts.ready.then(() => {
            if (!disposed) task = win.requestAnimationFrame(measureNext);
          });
        });
      }
      update();
    }

    const resize = new ResizeObserver(() => {
      if (width && Math.abs(body.getBoundingClientRect().width - width) > 0.5)
        reveal();
    });
    const attributes = new MutationObserver(() => reveal());
    function prepareInput() {
      const { $from, $to } = view.state.selection;
      if (
        groups!.some(
          (g) =>
            !g.live &&
            g.start <= $to.index(0) &&
            g.start + g.rows.length > $from.index(0),
        )
      )
        reveal();
    }
    function before({
      nextState,
      transaction,
    }: EditorEvents["beforeTransaction"]) {
      const next = nextState.doc;
      const sel = nextState.selection;
      const reading = transaction.getMeta(partRead) === true;
      if (next !== original) {
        const changed = reindex(groups!, next, reading);
        if (changed) {
          painted = painted.filter((p) => !p.live);
          pending = pending.filter((p) => !p.live);
          parked.clear();
          from = to = -1;
          win.cancelAnimationFrame(wake);
          wake = win.requestAnimationFrame(() => update());
        }
        owners.clear();
        for (const page of groups!)
          for (const row of page.rows) owners.set(row.pos, page);
        original = next;
        if (!reading) key = "";
        indexDecorations();
        body.dataset.windowRows = String(next.childCount);
      }
      // Keep a local selection native. A selection spanning an actual
      // unmounted run is a document command, unlike an ordinary line break.
      if (
        !reading &&
        groups!.some(
          (p) =>
            !p.live &&
            p.start <= sel.$to.index(0) &&
            p.start + p.rows.length > sel.$from.index(0),
        )
      ) {
        win.cancelAnimationFrame(wake);
        wake = win.requestAnimationFrame(() => {
          if (!disposed) reveal();
        });
      }
    }
    function shortcut(e: KeyboardEvent) {
      if (
        e.key === "Tab" &&
        e.target instanceof Element &&
        body.contains(e.target)
      )
        return reveal();
      if (
        (e.metaKey || e.ctrlKey) &&
        ["f", "a", "p", "g"].includes(e.key.toLowerCase())
      )
        reveal();
    }
    function detach() {
      disposed = true;
      win.clearTimeout(settle);
      win.clearTimeout(resume);
      win.cancelAnimationFrame(task);
      win.cancelAnimationFrame(screen);
      win.cancelAnimationFrame(nextPaint);
      win.cancelAnimationFrame(wake);
      parked.clear();
      resize.disconnect();
      attributes.disconnect();
      pending = [];
      probe = undefined;
      root?.removeEventListener("scroll", update);
      body.removeEventListener("beforeinput", prepareInput, true);
      body.removeEventListener("pointerdown", pointer, true);
      body.removeEventListener("pointermove", pointer, true);
      win.removeEventListener(FIND_PAGE_EVENT, reveal, true);
      body.removeEventListener(MATERIALIZE_BLOCK_EVENT, reveal);

      doc.fonts.removeEventListener("loadingdone", fontsLoaded);
      win.removeEventListener("beforeprint", reveal);
      win.removeEventListener("keydown", shortcut, true);
      win.removeEventListener("hashchange", reveal);
      editor.off("beforeTransaction", before);
      delete body.dataset.windowRows;
      delete body.dataset.windowMeasured;
      attached = undefined;
    }
    function reveal() {
      if (disposed || released) return;
      if (parts && !view.isDestroyed) {
        try {
          parts.readForCommand();
          hydrate(view, parts, groups!);
        } catch {
          body.dispatchEvent(new Event("jarvis:part-error"));
          return;
        }
      }
      released = true;
      detach();
      if (view.isDestroyed || view.state.doc !== original) return;
      anchorDuring(() => {
        for (const group of groups!) group.live = true;
        redraw();
      });
      owners.clear();
      pages = [];
    }

    attached = reveal;
    body.dataset.windowRows = String(original.childCount);
    root?.addEventListener("scroll", update, { passive: true });
    body.addEventListener("beforeinput", prepareInput, true);
    body.addEventListener("pointerdown", pointer, true);
    body.addEventListener("pointermove", pointer, true);
    win.addEventListener(FIND_PAGE_EVENT, reveal, true);
    body.addEventListener(MATERIALIZE_BLOCK_EVENT, reveal);

    doc.fonts.addEventListener("loadingdone", fontsLoaded);
    win.addEventListener("beforeprint", reveal);
    win.addEventListener("keydown", shortcut, true);
    win.addEventListener("hashchange", reveal);
    editor.on("beforeTransaction", before);
    resize.observe(body);
    for (const el of [column, header])
      if (el)
        attributes.observe(el, {
          attributes: true,
          attributeFilter: ["class"],
        });
    attributes.observe(body, {
      subtree: true,
      attributes: true,
      attributeFilter: ["data-heading-folded"],
    });
    if (
      !root ||
      body.querySelector("[data-heading-folded]") ||
      (win.location.hash && win.location.hash !== "#jarvis-launch")
    )
      reveal();
    else screen = win.requestAnimationFrame(start);
    return detach;
  }

  return {
    extension: Paragraph.extend({
      addNodeView: () => paragraph,
      addProseMirrorPlugins() {
        if (!parts) return [];
        return [
          new Plugin({
            // A plugin/IME must never start typing into an unhydrated row.
            // Whole-body replacements and committed server updates supply
            // complete JSON. Ordinary typing only touches resolved native rows.
            filterTransaction(tr) {
              if (
                !tr.docChanged ||
                tr.getMeta(partRead) ||
                tr.getMeta("preventUpdate") ||
                released
              )
                return true;
              let safe = true;
              tr.mapping.maps.forEach((map, i) => {
                const doc = tr.docs[i];
                map.forEach((from, to) => {
                  if (!safe || (from === 0 && to === doc.content.size)) return;
                  const a = doc.resolve(from);
                  if (a.depth && parts.ref(a.node(1))) safe = false;
                  if (to > from)
                    doc.nodesBetween(from, to, (node) => {
                      if (parts.ref(node)) safe = false;
                      return false;
                    });
                });
              });
              if (!safe) queueMicrotask(() => attached?.());
              return safe;
            },
          }),
        ];
      },
    }),
    decorations: () =>
      released && !pages?.length ? DecorationSet.empty : decorations,
    attach,
    reveal: () => attached?.(),
  };
}
export type BlockWindow = ReturnType<typeof createBlockWindow>;
