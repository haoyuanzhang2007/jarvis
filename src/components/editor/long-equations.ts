import type { Editor } from "@tiptap/core";
import type { EquationNodeKind, renderLayout } from "../equation-surface";
import { documentViewport } from "../document-preload";
import { trackHeadingJump } from "./heading-jump";
import { MATERIALIZE_BLOCK_EVENT } from "@/lib/editor-events";

type Formula = {
  inline: boolean;
  layout: ReturnType<typeof renderLayout>;
  baseline?: HTMLElement;
  fragment?: DocumentFragment;
};
type Sheet = {
  rows: Map<HTMLElement, Formula>;
  mounted?: boolean;
  warmed?: boolean;
  observer?: IntersectionObserver;
};

// Only the long desktop editor opts in. ProseMirror can build and discard
// node views while configuring plugins, before React commits the document.
// Wait for the surviving views before creating any of their KaTeX subtrees.
const sheets = new WeakMap<Editor, Sheet>();
const MIN_EQUATIONS = 96;

export function prepareLongEquations(editor: Editor) {
  sheets.set(editor, { rows: new Map() });
}

export function deferEquation(
  editor: Editor,
  render: HTMLElement,
  layout: Formula["layout"],
  kind: EquationNodeKind,
) {
  const sheet = sheets.get(editor);
  if (!sheet || sheet.mounted) return;
  sheet.rows.set(render, { inline: kind === "inline", layout });
  if (!sheet.warmed && sheet.rows.size === MIN_EQUATIONS) {
    sheet.warmed = true;
    const doc = render.ownerDocument;
    // Loading each math alphabet on first use can invalidate the entire
    // layout just when the reader starts scrolling.
    // Start the bundled faces together while the editor is still detached.
    // Never wait on the fonts or fetch any document-specific resources.
    if (doc.defaultView?.IntersectionObserver) {
      doc.fonts?.forEach((face) => {
        if (/^"?KaTeX_/.test(face.family) && face.status === "unloaded")
          void face.load().catch(() => {});
      });
    }
  }
  return () => {
    sheet.observer?.unobserve(render);
    sheet.rows.delete(render);
  };
}

// Only the contents of the non-editable render span are replaceable. All
// PM positions, controls, source labels and accessible names stay in place.
function show(render: HTMLElement, row: Formula, measure = true) {
  if (render.firstChild) return;
  render.removeAttribute("data-measured-math");
  render.removeAttribute("style");
  if (row.fragment) {
    render.appendChild(row.fragment);
    row.fragment = undefined;
  } else {
    // Same successful, validated output as the ordinary TypesetView.
    render.innerHTML = row.layout.html;
  }
  if (row.inline && measure) {
    // A zero-width baseline reference works in lists, headings and cells
    // even when the surrounding font differs from the document default.
    const marker = render.ownerDocument.createElement("span");
    marker.setAttribute("aria-hidden", "true");
    marker.style.cssText =
      "display:inline-block;width:0;height:0;vertical-align:baseline;pointer-events:none";
    render.after(marker);
    row.baseline = marker;
  }
}

function reserve(render: HTMLElement, row: Formula, box: DOMRectReadOnly) {
  if (!render.firstChild || box.width <= 0 || box.height <= 0) return;
  const descent = row.baseline
    ? box.bottom - row.baseline.getBoundingClientRect().bottom
    : 0;
  if (descent < -0.5 || descent > box.height) return;
  return () => {
    row.baseline?.remove();
    row.baseline = undefined;
    const children = render.ownerDocument.createDocumentFragment();
    while (render.firstChild) children.appendChild(render.firstChild);
    row.fragment = children;
    render.dataset.measuredMath = "";
    render.style.height = box.height + "px";
    if (row.inline) {
      render.style.width = box.width + "px";
      render.style.verticalAlign = -descent + "px";
    }
  };
}

export function attachLongEquations(editor: Editor) {
  const sheet = sheets.get(editor);
  if (!sheet) return;
  sheet.mounted = true;
  const { rows } = sheet;
  const body = editor.view.dom;
  const win = body.ownerDocument.defaultView;
  const root = documentViewport(body);

  function complete() {
    rows.forEach((row, render) => {
      row.baseline?.remove();
      show(render, row, false);
    });
    rows.clear();
    sheets.delete(editor);
  }

  // Short windows, e.g. a long list of simple paragraph runs already
  // handled by block-window, need no second observer.
  if (rows.size < MIN_EQUATIONS || !root || !win?.IntersectionObserver) {
    complete();
    return;
  }

  const margin = Math.max(1100, Math.round(win.innerHeight * 1.5));
  let stopped = false;
  let printing = false;
  const observer = new win.IntersectionObserver(
    (entries) => {
      if (stopped || printing) return;
      const changes: (() => void)[] = [];
      for (const entry of entries) {
        const render = entry.target as HTMLElement;
        const row = rows.get(render);
        if (!row) continue;
        if (entry.isIntersecting) changes.push(() => show(render, row));
        else {
          const hide = reserve(render, row, entry.boundingClientRect);
          if (hide) changes.push(hide);
        }
      }
      changes.forEach((apply) => apply());
    },
    { root, rootMargin: margin + "px 0px" },
  );
  sheet.observer = observer;

  const heading = trackHeadingJump(body, root);
  let last = 0;
  function landing() {
    if (stopped || !root) return;
    const bounds = root.getBoundingClientRect();
    const targets: HTMLElement[] = [];
    for (const render of rows.keys()) {
      if (render.firstChild || !render.isConnected) continue;
      const rect = render.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      if (
        rect.bottom >= bounds.top - margin &&
        rect.top <= bounds.bottom + margin
      )
        targets.push(render);
    }
    if (!targets.length) return;
    // A jump can land in an entirely unmeasured chapter. Keep the first
    // visible block in place while the equations just above it take on
    // their natural widths. Ordinary scrolling uses the observer alone.
    const doc = body.ownerDocument;
    const column =
      !heading.active && root.scrollTop > 0 && body.getBoundingClientRect();
    const anchor = column
      ? doc
          .elementFromPoint(column.left + column.width / 2, bounds.top + 72)
          ?.closest("p,li,h1,h2,h3,h4,h5,h6,.node-blockMath")
      : null;
    const top =
      anchor && body.contains(anchor)
        ? anchor.getBoundingClientRect().top
        : undefined;
    for (const render of targets) show(render, rows.get(render)!);
    if (anchor && top !== undefined) {
      const delta = anchor.getBoundingClientRect().top - top;
      if (Math.abs(delta) >= 1) {
        root.scrollTop += delta;
        last = root.scrollTop;
      }
    }
  }
  function jump() {
    if (!root) return;
    const delta = Math.abs(root.scrollTop - last);
    last = root.scrollTop;
    if (delta > margin / 2) landing();
  }
  function focus(event: Event) {
    const target = event.target as HTMLElement;
    if (target === body) return;
    const render = target.querySelector<HTMLElement>(".latent-math-render");
    const row = render && rows.get(render);
    if (render && row) show(render, row);
  }
  // Find and clipboard serialization read the ProseMirror model directly.
  // Printing needs the entire visual tree, but only for the print cycle.
  function beforePrint() {
    printing = true;
    observer.disconnect();
    rows.forEach((row, render) => show(render, row));
  }
  function afterPrint() {
    if (!printing || stopped) return;
    printing = false;
    rows.forEach((_, render) => observer.observe(render));
  }

  for (const [render, row] of rows) {
    // The outline reads heading text even when the heading is offscreen.
    // Keep its label and membership stable across scroll boundaries.
    if (render.closest("h1,h2,h3,h4,h5,h6")) {
      show(render, row, false);
      rows.delete(render);
      continue;
    }
    if (!render.firstChild && !row.fragment) {
      render.dataset.measuredMath = "";
      if (row.inline) render.style.width = "2em";
      render.style.height = row.inline ? "1.3em" : "4.5em";
    }
    observer.observe(render);
  }
  // Layout effects attach the portal contents and editor before this frame.
  // A large scrollbar/outline jump can also outrun IntersectionObserver.
  const frame = win.requestAnimationFrame(landing);
  function stop() {
    stopped = true;
    win?.cancelAnimationFrame(frame);
    heading.stop();
    observer.disconnect();
    sheet!.observer = undefined;
    root?.removeEventListener("scroll", jump);
    body.removeEventListener("focusin", focus);
    body.removeEventListener(MATERIALIZE_BLOCK_EVENT, reveal);
    win?.removeEventListener("beforeprint", beforePrint);
    win?.removeEventListener("afterprint", afterPrint);
  }
  function reveal() {
    stop();
    complete();
  }
  root.addEventListener("scroll", jump, { passive: true });
  body.addEventListener("focusin", focus);
  body.addEventListener(MATERIALIZE_BLOCK_EVENT, reveal);
  win.addEventListener("beforeprint", beforePrint);
  win.addEventListener("afterprint", afterPrint);
  return stop;
}
