import { describe, it, expect, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { Schema } from "@tiptap/pm/model";
import { trackDocumentMotion } from "./document-motion";

const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: { content: "text*", attrs: { id: {default:null} } },
    text: {},
  },
});
const paragraph = (id: string, text = id) =>
  schema.node("paragraph", { id }, schema.text(text));
const doc = (...ids: string[]) =>
  schema.node(
    "doc",
    null,
    ids.map((id) => paragraph(id)),
  );

function fake(reducedMotion = false, dragging = false) {
  const handlers = new Map<string, (arg?: unknown) => void>();
  const move = vi.fn(() => ({
    cancel: vi.fn(), effect: { getComputedTiming: () => ({ progress: 0.25 }) },
  }));
  const media = Object.assign(new EventTarget(), { matches: reducedMotion });
  const row = (id: string, offsetTop: number) => ({
    getAttribute: () => id,
    offsetLeft: 0,
    offsetTop,
    animate: move,
  });
  let rows = [row("a", 0), row("b", 24)];
  const read = vi.fn(() => rows);
  const editor = {
    state: { doc: doc("a", "b") },
    view: {
      dom: {
        isConnected: true,
        querySelectorAll: read,
        ownerDocument: {
          body: { dataset: { dragging: dragging ? "1" : undefined } },
          defaultView: { matchMedia: () => media },
        },
      },
    },
    on: (name: string, f: (arg?: unknown) => void) => handlers.set(name, f),
    off: (name: string) => handlers.delete(name),
  };
  const stop = trackDocumentMotion(editor as unknown as Editor);
  const insert = () => {
    const nextState = { doc: doc("a", "new", "b") };
    handlers.get("beforeTransaction")?.({ nextState });
    rows = [row("a", 0), row("new", 24), row("b", 48)];
    editor.state = nextState;
    handlers.get("transaction")?.();
  };
  const revert = () => {
    const nextState = { doc: doc("a", "b") };
    handlers.get("beforeTransaction")?.({ nextState });
    rows = [row("a", 0), row("b", 24)];
    editor.state = nextState;
    handlers.get("transaction")?.();
  };
  return { read, move, stop, handlers, insert, revert, media, editor };
}
describe("document block motion", () => {
  it("does not measure on mount, selection or ordinary typing", () => {
    const { editor, read, handlers } = fake();
    handlers.get("beforeTransaction")!({ nextState: editor.state });
    handlers.get("transaction")!();
    handlers.get("beforeTransaction")!({
      nextState: {
        doc: schema.node("doc", null, [
          paragraph("a", "changed"),
          paragraph("b"),
        ]),
      },
    });
    handlers.get("transaction")!();
    expect(read).not.toHaveBeenCalled();
  });
  it("samples only the structural change and animates the surviving block", () => {
    const { read, move, stop, handlers, insert } = fake();
    insert();
    expect(read).toHaveBeenCalledTimes(2);
    expect(move).toHaveBeenCalledTimes(1);
    expect(move.mock.calls[0]).toEqual([
      [{ transform: "translate(0px, -24px)" }, { transform: "none" }],
      expect.objectContaining({ duration: 180 }),
    ]);
    stop();
    expect(handlers.size).toBe(0);
  });
  it("reverses from the visible position, and stops active animations on a preference change", () => {
    const { move, insert, revert, media, stop } = fake();
    insert();
    revert();
    expect(move.mock.results[0].value.cancel).toHaveBeenCalledOnce();
    expect(move.mock.calls[1]).toEqual([
      [{ transform: "translate(0px, 6px)" }, { transform: "none" }],
      expect.objectContaining({ duration: 180 }),
    ]);
    media.matches = true;
    media.dispatchEvent(new Event("change"));
    expect(move.mock.results[1].value.cancel).toHaveBeenCalledOnce();
    insert();
    expect(move).toHaveBeenCalledTimes(2);
    stop();
  });
  it("does not animate a temporary composition paragraph or a caret on a new empty line", () => {
    const { handlers, read, stop } = fake();
    const nextState = { doc: doc("a", "insert", "b") };
    for (const reason of ["composition", "preventUpdate"]) {
      const transaction = { getMeta: (key: string) => key === reason ? true : undefined };
      handlers.get("beforeTransaction")?.({ nextState, transaction });
      handlers.get("transaction")?.();
    }
    const empty = schema.node("doc", null, [paragraph("a"), schema.node("paragraph"), paragraph("b")]);
    handlers.get("beforeTransaction")?.({ nextState: {
      doc: empty, selection: { empty: true, $from: empty.resolve(empty.child(0).nodeSize + 1) },
    } });
    handlers.get("transaction")?.();
    expect(read).not.toHaveBeenCalled();
    stop();
  });
  it.each([
    [true, false],
    [false, true],
  ])(
    "skips motion with reduced motion %s and dragging %s",
    (reduced, dragging) => {
      const { read, move, insert } = fake(reduced, dragging);
      insert();
      expect(read).not.toHaveBeenCalled();
      expect(move).not.toHaveBeenCalled();
    },
  );
});
