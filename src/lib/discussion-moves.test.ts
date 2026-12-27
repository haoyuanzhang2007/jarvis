import { describe, it, expect } from "vitest";
import { translateSpans, groupEdits } from "./discussion-moves";
import {
  currentSpans,
  discussionIndex,
  storedMove,
  restoredSpans,
} from "./discussion-spans";

const index = (...texts: string[]) =>
  discussionIndex({
    content: texts.map((text, index) => ({
      attrs: { id: "p" + index },
      content: [{ type: "text", text }],
    })),
  });
const span = (quote: string, from: number, i = 0) => ({
  blockId: "p" + i,
  quote,
  from,
  to: from + quote.length,
});
const edit = (find: string, text: string, from: number, root = 0) => ({
  find,
  text,
  from,
  root,
});

describe("carrying quoted text through exact replacements", () => {
  it("tracks changes before and within a multi-block selection, even with repeated text, in UTF-16", () => {
    const a = index("🌊 第一处潮沟，潮沟", "涨潮时观察");
    const b = index("🌊 潮沟，潮沟和滩涂", "退潮时观察");
    expect(
      translateSpans(
        [span("潮沟", 9), span("涨潮时", 0, 1)],
        a,
        b,
        groupEdits([
          edit("涨潮", "退潮", 0, 1),
          edit("潮沟", "潮沟和滩涂", 9),
          edit("第一处", "", 3),
        ]),
      ),
    ).toEqual([span("潮沟和滩涂", 6), span("退潮时", 0, 1)]);
  });
  it("preserves expanded quotes but narrows a model's surrounding context when needed", () => {
    const a = index("red bird lands");
    const b = index("red birds land");
    expect(
      translateSpans(
        [span("bird", 4)],
        a,
        index("red birds lands"),
        groupEdits([edit("bird", "birds", 4)]),
      ),
    ).toEqual([span("birds", 4)]);
    expect(
      translateSpans(
        [span("bird", 4)],
        a,
        index("red ibis lands"),
        groupEdits([edit("red bird lands", "red ibis lands", 0)]),
      ),
    ).toEqual([span("ibis", 4)]);
    expect(
      translateSpans(
        [span("red", 0)],
        a,
        b,
        groupEdits([edit("bird lands", "birds land", 4)]),
      ),
    ).toBeUndefined();
  });
  it("keeps the new quote when a manual edit places an old word at its previous position", () => {
    const old = index("iris opens");
    const changed = index("tulip opens");
    const prior = [span("iris", 0)];
    const moved = [span("tulip", 0)];
    const history = [
      { changeId: "one", spans: storedMove(old, changed, prior, moved) },
    ];
    const root = {
      blockId: "p0",
      anchorFrom: 0,
      anchorTo: 4,
      quote: "iris",
      anchorMoves: history,
    };
    expect(currentSpans(index("iris and tulip open"), root, [prior])).toEqual([
      span("tulip", 9),
    ]);
    expect(currentSpans(index("iris and tulip then tulip"), root)).toEqual([]);
    expect(currentSpans(index("iris alone"), root)).toEqual([]);
    expect(
      currentSpans(index("iris and tulip open"), {
        ...root,
        anchorMoves: [{ spans: moved }],
      }),
    ).toEqual([span("tulip", 9)]);
    expect(restoredSpans(old, "p0", history)).toEqual({
      spans: prior,
      changeId: null,
    });
    expect(restoredSpans(changed, "p0", history)).toEqual({
      spans: moved,
      changeId: "one",
    });
    expect(restoredSpans(index("iris alone"), "p0", history)).toBeUndefined();
    expect(restoredSpans(index("iris opens"), "p1", history)).toBeUndefined();
    const malformed = [
      {
        changeId: "one",
        spans: { ...history[0].spans, current: [span("rose", 0)] },
      },
    ];
    expect(restoredSpans(changed, "p0", malformed)).toBeUndefined();
  });
  it("restores a deleted selection only when its block matches the chosen revision", () => {
    const a = index("reed reed"),
      b = index(" reed");
    const history = [
      { changeId: "one", spans: storedMove(a, b, [span("reed", 0)], []) },
    ];
    expect(restoredSpans(b, "p0", history)).toEqual({
      spans: [],
      changeId: "one",
    });
    expect(restoredSpans(a, "p0", history)?.spans).toEqual([span("reed", 0)]);
    expect(restoredSpans(index("reed"), "p0", history)).toBeUndefined();
  });
  it("does not reattach a deleted source to a separate occurrence", () => {
    const moved = translateSpans(
      [span("reed", 0)],
      index("reed reed"),
      index(" reed"),
      groupEdits([edit("reed", "", 0)]),
    );
    expect(moved).toEqual([]);
    expect(
      currentSpans(index(" reed"), {
        blockId: "p0",
        quote: "reed",
        anchorFrom: 0,
        anchorTo: 4,
        anchorMoves: [{ spans: moved }],
      }),
    ).toEqual([]);
  });
  it("requires a complete before and after match and never takes a partial intersection", () => {
    const original = index("blue owl");
    expect(
      translateSpans(
        [span("blue", 0)],
        original,
        index("fox"),
        groupEdits([edit("blue owl", "fox", 0)]),
      ),
    ).toEqual([]);
    expect(
      translateSpans(
        [span("blue", 0)],
        original,
        index("red owl"),
        groupEdits([edit("blue", "grey", 0)]),
      ),
    ).toEqual([]);
    expect(
      translateSpans(
        [span("blue", 0)],
        original,
        index("red owl"),
        groupEdits([edit("lue", "red", 0)]),
      ),
    ).toEqual([]);
  });
});
