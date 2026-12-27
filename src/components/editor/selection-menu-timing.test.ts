import { EventEmitter } from "node:events";
import type { Editor } from "@tiptap/core";
import { Schema } from "@tiptap/pm/model";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it, vi } from "vitest";
import { watchSelectionMenu } from "./selection-menu-timing";

const schema = new Schema({
  nodes: { doc: { content: "paragraph+" }, paragraph: { content: "text*" }, text: {} },
});
const doc = schema.node("doc", null, [schema.node("paragraph", null, schema.text("Selection"))]);

function fixture() {
  vi.useFakeTimers();
  const win = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  const ownerDocument = Object.assign(new EventTarget(), { defaultView: win });
  const root = Object.assign(new EventTarget(), { ownerDocument, contains: () => true });
  const setMeta = vi.fn();
  const editor = Object.assign(new EventEmitter(), {
    state: { selection: TextSelection.create(doc, 1) },
    view: { dom: root, composing: false, hasFocus: () => true },
    isFocused: true,
    isEditable: true,
    commands: { setMeta },
  });
  const stop = watchSelectionMenu(editor as unknown as Editor, { isConnected: false } as HTMLElement);
  const select = (to: number) => {
    editor.state.selection = TextSelection.create(doc, 1, to);
    editor.emit("selectionUpdate", { transaction: { getMeta: () => undefined } });
  };
  const press = () => ownerDocument.dispatchEvent(Object.assign(new Event("pointerdown"), { button: 0, pointerId: 1 }));
  const release = () => win.dispatchEvent(Object.assign(new Event("pointerup"), { pointerId: 1 }));
  return { editor, win, root, setMeta, press, release, select, stop };
}

afterEach(() => { vi.useRealTimers(); });

describe("selection toolbar timing", () => {
  it("starts the delay only on release, even after a long pause in the middle", () => {
    const { press, release, select, setMeta } = fixture();
    press();
    select(4);
    vi.advanceTimersByTime(1100);
    select(7);
    vi.advanceTimersByTime(800);
    release();
    vi.advanceTimersByTime(250);
    expect(setMeta).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20);
    expect(setMeta.mock.calls.map(([, action]) => action)).toEqual(["show", "updatePosition"]);
  });

  it("uses the same short wait when the word selection arrives after dblclick", () => {
    const { root, select, setMeta } = fixture();
    root.dispatchEvent(new Event("dblclick"));
    select(5);
    vi.advanceTimersByTime(140);
    expect(setMeta).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60);
    expect(setMeta).toHaveBeenCalledTimes(2);
  });

  it("restarts the delay when keyboard selection continues", () => {
    const { select, setMeta } = fixture();
    select(3);
    vi.advanceTimersByTime(170);
    select(6);
    vi.advanceTimersByTime(170);
    expect(setMeta).not.toHaveBeenCalled();
    vi.advanceTimersByTime(120);
    expect(setMeta).toHaveBeenCalledTimes(2);
  });

  it.each(["blur", "cancel", "escape", "collapsed", "composition", "hide", "show", "unmount", "node"])(
    "drops a pending menu on %s",
    (reason) => {
      const { win, root, editor, select, stop, setMeta } = fixture();
      select(5);
      if (reason === "blur") win.dispatchEvent(new Event("blur"));
      if (reason === "cancel") win.dispatchEvent(new Event("pointercancel"));
      if (reason === "escape") root.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
      if (reason === "collapsed") select(1);
      if (reason === "composition") root.dispatchEvent(new Event("compositionstart"));
      if (reason === "hide" || reason === "show") editor.emit("transaction", { transaction: { getMeta: () => reason } });
      if (reason === "unmount") { stop(); select(3); }
      if (reason === "node") Object.assign(editor.state, { selection: NodeSelection.create(doc, 0) });
      vi.runAllTimers();
      expect(setMeta).not.toHaveBeenCalled();
    },
  );
});
