import { Schema } from "@tiptap/pm/model";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compositionSave } from "./composition-save";

const schema = new Schema({ nodes: { doc: { content: "text*" }, text: {} } });
const doc = (s: string) => schema.node("doc", null, s ? schema.text(s) : []);

describe("composition and autosave", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("keeps unconfirmed candidates out of drafts and waits for the final DOM mutation", () => {
    const gate = compositionSave(), log: string[] = [];
    const update = (text: string) => gate.update(doc(text), () => log.push(text));
    update("A");
    gate.begin(doc("A"));
    update("Ani");
    update("Ani'hao");
    vi.advanceTimersByTime(8000);
    gate.flush();
    expect(gate.pending()).toBe(true);
    expect(log).toEqual(["A"]);
    gate.end();
    vi.advanceTimersByTime(21);
    expect(log).toEqual(["A"]);
    update("A你好");
    vi.runAllTimers();
    expect(log).toEqual(["A", "A你好"]);
    expect(gate.pending()).toBe(false);
  });

  it("retains an unrelated update, skips cancellation and does not duplicate an unchanged commit", () => {
    const gate = compositionSave(), write = vi.fn();
    gate.begin(doc("A"));
    gate.update(doc("Ax"), write);
    gate.update(doc("A"), write);
    gate.end();
    gate.flush();
    expect(write).not.toHaveBeenCalled();
    gate.begin(doc("A"));
    gate.update(doc("A+preview"), write);
    gate.end();
    gate.begin(doc("A+preview"));
    expect(write).toHaveBeenCalledTimes(1);
    gate.update(doc("A+previewABC"), write);
    gate.end();
    gate.dispose();
    vi.runAllTimers();
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("never replays a candidate into the next document", () => {
    const gate = compositionSave(), write = vi.fn();
    gate.begin(doc("A"));
    gate.update(doc("Apinyin"), write);
    gate.dispose();
    gate.end();
    vi.runAllTimers();
    expect(write).not.toHaveBeenCalled();
    expect(gate.pending()).toBe(false);
  });
});
