import { describe, it, expect } from "vitest";
import { reconcileVisualInputs as merge } from "./reconcile";
import { makeVisual, VISUAL } from "./spec";
const atom = (
  id: string,
  state: Record<string, unknown> | null,
  source = "slider",
) => ({ type: VISUAL, attrs: { id, ...makeVisual("openui", source), state } });
const doc = (...nodes: ReturnType<typeof atom>[]) => ({
  type: "doc",
  content: nodes,
});
const a = atom("a", { $w: 2 }),
  b = atom("b", { $t: 5 }),
  moved = atom("a", { $w: 3 }),
  reset = atom("b", null);
const base = doc(a, b);
describe("independent visual control changes", () => {
  it("keeps the other window's reset and the local drag", () => {
    expect(merge(base, doc(moved, b), doc(a, reset))).toEqual(
      doc(moved, reset),
    );
    expect(base).toEqual(doc(a, b));
  });
  it("finds the same block by id after reordering or editing other blocks", () => {
    const other = doc(atom("c", null, "animation"), b, a);
    const next = doc(other.content[0], b, moved);
    expect(merge(base, doc(moved, b), other)).toEqual(next);
    expect(merge(base, other, doc(moved, b))).toEqual(next);
    expect(other.content[2]).toEqual(a);
  });
  it("merges keys within a single visual and accepts identical writes", () => {
    expect(
      merge(base, doc(moved, b), doc(atom("a", { $w: 2, $unit: "km" }), b)),
    ).toEqual(doc(atom("a", { $w: 3, $unit: "km" }), b));
    expect(merge(base, doc(moved, b), doc(moved, b))).toEqual(doc(moved, b));
    expect(merge(base, doc(moved, b), doc(atom("a", { $w: 4 }), b))).toBeNull();
    expect(merge(base, doc(moved, b), doc(atom("a", null), b))).toBeNull();
  });
  it("declines duplicate, removed, replaced, unknown or unkeyed visual blocks", () => {
    for (const other of [
      doc(a, a),
      doc(b),
      doc(atom("a", null, "other"), b),
      doc(atom("a", { password: "no" }), b),
    ]) {
      expect(merge(base, doc(moved, b), other)).toBeNull();
    }
    expect(
      merge(doc(atom("", null)), doc(atom("", { n: 1 })), doc(atom("", null))),
    ).toBeNull();
  });
  it("never combines two independent document edits", () => {
    expect(merge(base, doc(moved), doc(reset))).toBeNull();
    expect(merge(base, doc(b, a), doc(a))).toBeNull();
  });
});
