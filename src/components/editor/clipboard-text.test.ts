import type { EditorView } from "@tiptap/pm/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pasteClipboardText } from "./clipboard-text";
import { armTextPaste, takeTextPasteMode } from "./plain-paste-intent";

class Clipboard {
  types = ["text/plain"];
  text = "";
  setData(_type: string, value: string) { this.text = value; }
  getData(type: string) { return type === "text/plain" ? this.text : ""; }
  clearData() { this.text = ""; }
}

function setup() {
  const data = new Clipboard();
  const read = vi.spyOn(data, "getData");
  const event = new ClipboardEvent("paste", { cancelable: true, clipboardData: data as unknown as DataTransfer });
  const unreadable = vi.fn();
  const dispatch = vi.fn<(paste: ClipboardEvent) => void>();
  const view = { dom: {}, editable: true, dispatchEvent: dispatch } as unknown as EditorView;
  const paste = () => pasteClipboardText(view, event, unreadable);
  return { data, read, event, unreadable, dispatch, view, paste };
}

describe("single-format clipboard handoff", () => {
  beforeEach(() => {
    vi.stubGlobal("DataTransfer", Clipboard);
    vi.stubGlobal("ClipboardEvent", class extends Event {
      clipboardData: DataTransfer | null;
      constructor(type: string, init: ClipboardEventInit) {
        super(type, init);
        this.clipboardData = init.clipboardData ?? null;
      }
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("preserves a slow matching-style paste through every rule and releases the snapshot", () => {
    vi.useFakeTimers();
    const { read, view, paste, dispatch, event, unreadable } = setup();
    armTextPaste(view.dom, "match");
    read.mockImplementation(() => {
      vi.advanceTimersByTime(9050);
      return "美团\n\n 第三行 ";
    });
    dispatch.mockImplementation(local => {
      expect(pasteClipboardText(view, local, unreadable)).toBe(false);
      expect(takeTextPasteMode(view.dom)).toBe("match");
      expect(local.clipboardData?.getData("text/html")).toBe("");
      expect(local.clipboardData?.getData("text/plain")).toBe("美团\n\n 第三行 ");
      expect(local.clipboardData?.getData("text/plain")).toBe("美团\n\n 第三行 ");
    });
    expect(paste()).toBe(true);
    expect(read.mock.calls).toEqual([["text/plain"]]);
    expect(event.defaultPrevented).toBe(true);
    expect(unreadable).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledOnce();
    expect(dispatch.mock.calls[0][0].clipboardData?.getData("text/plain")).toBe("");
    expect(takeTextPasteMode(view.dom)).toBeUndefined();
  });

  it.each(["", "error"])("does not delete a selection or reuse a failed menu intent (%s)", value => {
    const { read, view, paste, dispatch, event, unreadable } = setup();
    armTextPaste(view.dom, "plain");
    if (value) read.mockImplementation(() => { throw new Error("clipboard unavailable"); });
    expect(paste()).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    expect(dispatch).not.toHaveBeenCalled();
    expect(unreadable).toHaveBeenCalledOnce();
    expect(takeTextPasteMode(view.dom)).toBeUndefined();
  });

  it.each([
    ["text/plain", "text/html"], ["text/plain", "Files"], ["text/uri-list"], ["text/html"], [],
  ].map(types => ({ types })))("leaves other formats to the original parser $types", ({ types }) => {
    const { data, read, paste, event, dispatch } = setup();
    data.types = types;
    expect(paste()).toBe(false);
    expect(read).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("never handles composition, read-only or prevented events", () => {
    const { read, event, view, unreadable, paste } = setup();
    Object.assign(view, { composing: true });
    expect(paste()).toBe(false);
    Object.assign(view, { composing: false, editable: false });
    expect(paste()).toBe(false);
    Object.assign(view, { editable: true });
    event.preventDefault();
    expect(paste()).toBe(false);
    expect(read).not.toHaveBeenCalled();
    expect(unreadable).not.toHaveBeenCalled();
  });

  it("uses the stock path on older hosts without a clipboard constructor", () => {
    const { read, event, paste } = setup();
    vi.stubGlobal("DataTransfer", undefined);
    expect(paste()).toBe(false);
    expect(event.defaultPrevented).toBe(false);
    expect(read).not.toHaveBeenCalled();
  });
});
