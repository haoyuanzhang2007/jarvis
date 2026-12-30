import { documentViewport } from "../document-preload";
import type { Editor, EditorEvents } from "@tiptap/core";

type Box = { width: number; height: number; descent: number };

// Both maps die with the bounded KaTeX cache or the associated node view.
// An edited source has a different layout object even if its block id stays.
const sizes = new WeakMap<object, Map<string, Box>>();
const layouts = new WeakMap<HTMLElement, object>();

export function registerTypesetting(render: HTMLElement, layout: object) {
  layouts.set(render, layout);
}

// The desktop WebKit compositor walks thousands of KaTeX descendants on
// every scroll. Keep the editable paragraph and atom, and window only the
// already measured, non-editable child. Blink's compositor performed better
// with the full native layout in the same test, so leave it alone.
export function watchEquationWindow(editor: Editor, host: HTMLElement) {
  const body = editor.view.dom;
  const doc = body.ownerDocument;
  const win = doc.defaultView;
  const root = documentViewport(host);
  if (
    !root ||
    !win?.CSS?.supports("-webkit-nbsp-mode", "space") ||
    !win.IntersectionObserver ||
    !win.ResizeObserver ||
    body.childElementCount < 100
  )
    return;
  const nodes = body.querySelectorAll<HTMLElement>(
    ":scope > p:not([data-indent]) > .node-inlineMath > .latent-math-inline-view > .latent-math-node > .latent-math-render",
  );
  if (nodes.length < 64) return;

  const width = host.clientWidth;
  if (!width) return;
  const column = host.closest(".document-root");
  const header = column?.querySelector(".document-header");
  const key = [
    width,
    column?.className,
    header?.className,
    win.devicePixelRatio,
  ].join("/");
  const pending = new Map<object, HTMLElement[]>();
  const measured = new Map<HTMLElement, Box>();
  const dense = body.childElementCount <= nodes.length * 2;
  const margin = Math.max(3200, Math.min(6400, 5 * win.innerHeight));
  const parked = new Set<HTMLElement>();
  let scroll = root.scrollTop;

  function park(element: HTMLElement, box: Box) {
    if (parked.has(element)) return;
    element.style.width = box.width + "px";
    element.style.height = box.height + "px";
    element.style.verticalAlign = -box.descent + "px";
    element.dataset.measuredMath = "";
    parked.add(element);
  }
  function restore(element: HTMLElement) {
    if (!parked.delete(element)) return;
    element.removeAttribute("data-measured-math");
    element.style.width = "";
    element.style.height = "";
    element.style.verticalAlign = "";
  }

  const nearby = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const node = entry.target as HTMLElement;
        const box = measured.get(node);
        if (!box) continue;
        if (entry.isIntersecting) {
          restore(node);
          // A dense sheet may expose dozens of equations per screen. Pay
          // their layout cost only once, including during reverse scrolling.
          if (dense) nearby.unobserve(node);
        } else if (!dense) park(node, box);
      }
    },
    { root, rootMargin: margin + "px 0px" },
  );

  function watch(node: HTMLElement, box: Box, initial: boolean) {
    measured.set(node, box);
    if (initial) park(node, box);
    nearby.observe(node);
  }

  // A scrollbar drag or an outline jump can skip the whole margin before
  // IntersectionObserver delivers. Reveal the landing area before paint.
  function jump() {
    if (!root) return;
    const distance = Math.abs(root.scrollTop - scroll);
    scroll = root.scrollTop;
    if (distance < margin / 2 || !parked.size) return;
    const viewport = root.getBoundingClientRect();
    const hits: HTMLElement[] = [];
    for (const node of parked) {
      const rect = node.getBoundingClientRect();
      if (
        rect.bottom >= viewport.top - margin &&
        rect.top <= viewport.bottom + margin
      )
        hits.push(node);
    }
    hits.forEach(restore);
  }

  let index = 0;
  for (const node of nodes) {
    const position = index++;
    const layout = layouts.get(node);
    if (!layout) continue;
    const box = sizes.get(layout)?.get(key);
    if (box) {
      watch(node, box, position >= 48 && position < nodes.length - 12);
    } else {
      const group = pending.get(layout);
      if (group) group.push(node);
      else pending.set(layout, [node]);
    }
  }
  if (!pending.size && !measured.size) {
    nearby.disconnect();
    return;
  }

  // A single zero-width inline-block gives the distance from the top of
  // the unmarked text run to the baseline in this font. Never insert a
  // measuring element per equation or tear down hundreds of live nodes.
  const sample = pending.values().next().value?.[0];
  const probe = doc.createElement("span");
  probe.style.cssText =
    "display:inline-block;width:0;height:0;padding:0;vertical-align:baseline;pointer-events:none";
  probe.setAttribute("aria-hidden", "true");
  sample?.after(probe);
  let stopped = false;
  let frame = 0;

  function measure() {
    if (stopped || !sample?.parentElement || !probe.isConnected) return;
    const control = sample.parentElement;
    if (control.getClientRects().length !== 1) return stop();
    const baseline =
      probe.getBoundingClientRect().bottom -
      control.getBoundingClientRect().top;
    if (baseline <= 0) return stop();

    // Batch all reads before writing. Repeated sources need one measurement.
    // Never memoize a formula that might have wrapped to the column width.
    const ready: [HTMLElement[], Box][] = [];
    for (const [layout, group] of pending) {
      const node = group[0];
      const parent = node.parentElement;
      if (!parent || !node.isConnected || parent.getClientRects().length !== 1)
        continue;
      const rect = node.getBoundingClientRect();
      const descent =
        rect.bottom - parent.getBoundingClientRect().top - baseline;
      if (
        rect.width <= 0 ||
        rect.width >= width - 2 ||
        rect.height <= 0 ||
        descent < -0.5 ||
        descent > rect.height ||
        rect.height > 128
      )
        continue;
      const box = { width: rect.width, height: rect.height, descent };
      let boxes = sizes.get(layout);
      if (!boxes) sizes.set(layout, (boxes = new Map()));
      if (boxes.size >= 3) boxes.delete(boxes.keys().next().value!);
      boxes.set(key, box);
      ready.push([group, box]);
    }
    pending.clear();
    probe.remove();
    // A dense sheet is short enough to paint directly on the first visit.
    // On sprawling mixed notes the browser can release offscreen work now.
    if (!dense) {
      for (const [group, box] of ready)
        for (const node of group) {
          watch(node, box, false);
        }
    }
    if (!measured.size) stop();
  }

  if (sample) {
    // Let initial layout discover fonts and paint before reading the metrics.
    frame = win.requestAnimationFrame(() => {
      if (!stopped)
        void doc.fonts.ready.then(() => {
          if (!stopped) frame = win.requestAnimationFrame(measure);
        });
    });
  }
  const reflow = new ResizeObserver(() => {
    if (host.clientWidth !== width) stop();
  });
  reflow.observe(host);
  const attributes = new MutationObserver(() => stop());
  for (const el of [column, header]) {
    if (el)
      attributes.observe(el, { attributes: true, attributeFilter: ["class"] });
  }
  function before({ nextState }: EditorEvents["beforeTransaction"]) {
    if (editor.state.doc !== nextState.doc || !nextState.selection.empty)
      stop();
  }
  function stop(unmount = false) {
    if (stopped) return;
    stopped = true;
    win?.cancelAnimationFrame(frame);
    editor.off("beforeTransaction", before);
    reflow.disconnect();
    attributes.disconnect();
    probe.remove();
    pending.clear();
    nearby.disconnect();
    root?.removeEventListener("scroll", jump);
    body.removeEventListener("focusin", reveal);
    win?.removeEventListener("beforeprint", reveal);
    if (!unmount) parked.forEach(restore);
    parked.clear();
    measured.clear();
  }
  const reveal = () => stop();
  root.addEventListener("scroll", jump, { passive: true });
  body.addEventListener("focusin", reveal);
  win.addEventListener("beforeprint", reveal);
  editor.on("beforeTransaction", before);
  return () => stop(true);
}
