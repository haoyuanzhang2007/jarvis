import { expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import {
  attachLongEquations,
  deferEquation,
  prepareLongEquations,
} from "./long-equations";
import { FIND_PAGE_EVENT, MATERIALIZE_BLOCK_EVENT } from "@/lib/editor-events";

const layout = {
  html: "<span>validated output</span>",
  native: false,
  error: null,
  empty: false,
};
function fixture(observable = true) {
  const root = Object.assign(new EventTarget(), {
    scrollTop: 0,
    getBoundingClientRect: () => ({ top: 0, bottom: 800 }),
  });
  let notify: (entries: object[]) => void;
  let paint: () => void;
  const disconnect = vi.fn();
  const unobserve = vi.fn();
  const win = Object.assign(new EventTarget(), {
    innerHeight: 800,
    IntersectionObserver: class {
      constructor(callback: typeof notify) {
        notify = callback;
      }
      observe() {}
      unobserve = unobserve;
      disconnect = disconnect;
    },
    requestAnimationFrame(f: () => void) {
      paint = f;
      return 1;
    },
    cancelAnimationFrame: vi.fn(),
  });
  if (!observable) Reflect.deleteProperty(win, "IntersectionObserver");
  const load = vi.fn(async () => undefined);
  const ownerDocument = {
    fonts: [
      { family: "KaTeX_Main", status: "unloaded", load },
      { family: "KaTeX_AMS", status: "loaded", load },
      { family: "Unrelated", status: "unloaded", load },
    ],
    defaultView: win,
    elementFromPoint: () => null,
    createDocumentFragment: () => ({
      child: "",
      appendChild(node: string) {
        this.child = node;
      },
    }),
    createElement: () => ({
      setAttribute: vi.fn(),
      remove: vi.fn(),
      style: {},
      getBoundingClientRect: () => ({ bottom: 24 }),
    }),
  };
  const dom = Object.assign(new EventTarget(), {
    ownerDocument,
    getBoundingClientRect: () => ({ left: 20, width: 700 }),
    closest: () => root,
  });
  const editor = { view: { dom } } as unknown as Editor;
  const render = (top: number) => {
    const element = {
      innerHTML: "",
      closest: () => null,
      isConnected: true,
      ownerDocument,
      dataset: {},
      style: {},
      after: vi.fn(),
      get firstChild() {
        return this.innerHTML || null;
      },
      removeAttribute(name: string) {
        if (name === "style") this.style = {};
      },
      appendChild(f: { child: string }) {
        this.innerHTML = f.child;
      },
      getBoundingClientRect: () => ({
        top: top - root.scrollTop,
        bottom: top + 30 - root.scrollTop,
        width: 42,
        height: 30,
      }),
    };
    // Moving the child to a fragment removes it from its previous parent.
    element.ownerDocument = {
      ...ownerDocument,
      createDocumentFragment: () => ({
        child: "",
        appendChild(node: string) {
          this.child = node;
          element.innerHTML = "";
        },
      }),
    };
    return element as unknown as HTMLElement;
  };
  const add = (count: number) =>
    Array.from({ length: count }, (_, i) => {
      const el = render(i * 500);
      const remove = deferEquation(
        editor,
        el,
        layout,
        i % 2 ? "block" : "inline",
      );
      return { el, remove };
    });
  function intersect(el: HTMLElement, isIntersecting: boolean) {
    notify([
      {
        target: el,
        boundingClientRect: el.getBoundingClientRect(),
        isIntersecting,
      },
    ]);
  }
  return {
    editor,
    load,
    root,
    dom,
    win,
    add,
    intersect,
    paint: () => paint(),
    disconnect,
    unobserve,
  };
}

it("defers only the opted-in document's first pass and drops discarded views", () => {
  const { editor, add } = fixture();
  expect(add(1)[0].remove).toBeUndefined();
  prepareLongEquations(editor);
  const [discarded, current] = add(2);
  expect(current.el.innerHTML).toBe("");
  discarded.remove!();
  expect(attachLongEquations(editor)).toBeUndefined();
  expect(current.el.innerHTML).toBe(layout.html);
  expect(discarded.el.innerHTML).toBe("");
  expect(add(1)[0].remove).toBeUndefined();
});

it("fills all formulas immediately when viewport observation is unavailable", () => {
  const { editor, add } = fixture(false);
  prepareLongEquations(editor);
  const entries = add(100);
  expect(attachLongEquations(editor)).toBeUndefined();
  expect(entries.every(({ el }) => el.innerHTML === layout.html)).toBe(true);
});

it("reserves measured inline and block space and paints far jumps before observer delivery", () => {
  const { editor, root, add, paint, intersect, unobserve, disconnect } =
    fixture();
  prepareLongEquations(editor);
  const rows = add(100);
  const stop = attachLongEquations(editor)!;
  paint();
  const [a, b] = rows;
  expect(a.el.innerHTML).toBe(layout.html);
  expect(b.el.innerHTML).toBe(layout.html);
  expect(rows[90].el.innerHTML).toBe("");
  intersect(a.el, false);
  expect(a.el.style.width).toBe("42px");
  expect(a.el.style.verticalAlign).toBe("-6px");
  intersect(a.el, true);
  expect(a.el.innerHTML).toBe(layout.html);
  intersect(b.el, false);
  expect(b.el.innerHTML).toBe("");
  expect(b.el.style.height).toBe("30px");
  expect(b.el.style.width).toBeUndefined();
  intersect(b.el, true);
  expect(b.el.innerHTML).toBe(layout.html);
  root.scrollTop = 45000;
  root.dispatchEvent(new Event("scroll"));
  expect(rows[90].el.innerHTML).toBe(layout.html);
  rows[90].remove!();
  expect(unobserve).toHaveBeenCalledWith(rows[90].el);
  stop();
  expect(disconnect).toHaveBeenCalled();
  expect(rows[80].el.innerHTML).toBe("");
  intersect(rows[80].el, true);
  expect(rows[80].el.innerHTML).toBe("");
});

it.each(["beforeprint", MATERIALIZE_BLOCK_EVENT])(
  "restores the entire surviving document for %s",
  (event) => {
    const { editor, add, dom, win, disconnect } = fixture();
    prepareLongEquations(editor);
    const rows = add(100);
    attachLongEquations(editor);
    (event === "beforeprint" ? win : dom).dispatchEvent(new Event(event));
    expect(rows.every(({ el }) => el.innerHTML === layout.html)).toBe(true);
    expect(disconnect).toHaveBeenCalled();
  },
);

it("warms only unloaded local math faces for large, observed documents", () => {
  for (const observable of [true, false]) {
    const { editor, add, load } = fixture(observable);
    prepareLongEquations(editor);
    const rows = add(95);
    expect(load).not.toHaveBeenCalled();
    add(1);
    rows.forEach((row) => row.remove!());
    add(110);
    expect(load).toHaveBeenCalledTimes(observable ? 1 : 0);
  }
});

it("keeps distant formulas parked for model search and resumes after printing", () => {
  const { editor, add, win, paint, intersect } = fixture();
  prepareLongEquations(editor);
  const rows = add(100);
  const stop = attachLongEquations(editor)!;
  paint();
  const distant = rows[90].el;
  win.dispatchEvent(new Event(FIND_PAGE_EVENT));
  expect(distant.innerHTML).toBe("");
  win.dispatchEvent(new Event("beforeprint"));
  intersect(distant, false);
  expect(distant.innerHTML).toBe(layout.html);
  win.dispatchEvent(new Event("afterprint"));
  intersect(rows[91].el, false);
  expect(rows[91].el.innerHTML).toBe("");
  stop();
});

it("keeps offscreen equation-only headings readable to the page outline", () => {
  const { editor, add, paint, intersect } = fixture();
  prepareLongEquations(editor);
  const entries = add(100);
  const heading = entries[98].el;
  heading.closest = vi.fn(() => heading) as typeof heading.closest;
  const stop = attachLongEquations(editor)!;
  paint();
  expect(heading.innerHTML).toBe(layout.html);
  intersect(heading, false);
  expect(heading.innerHTML).toBe(layout.html);
  expect(entries[99].el.innerHTML).toBe("");
  stop();
});
