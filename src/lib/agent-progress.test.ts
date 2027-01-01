import { it, expect } from "vitest";
import { observeStage, readFeedback, readSteps, updateSteps, type AgentStep } from "./agent-progress";

it("coalesces streaming text and tool states while preserving chronological order", () => {
  const progress = (text: string, replace = false) => ({
    type: "progress" as const,
    event: { id: "s1", text, kind: "summary" as const, replace },
  });
  const first = updateSteps([], progress("Com"));
  const next = updateSteps(first, {
    type: "activity",
    event: { name: "read_page", state: "started" },
  });
  const joined = updateSteps(next, progress("paring"));
  expect(first[0]).toMatchObject({ text: "Com" });
  expect(joined[0]).toMatchObject({ text: "Comparing" });
  const done = updateSteps(updateSteps(joined, progress("Compared.", true)), {
    type: "activity",
    event: { name: "read_page", state: "done", label: "Intro" },
  });
  expect(done).toEqual([
    { kind: "summary", id: "s1", text: "Compared." },
    { kind: "tool", name: "read_page", state: "done", label: "Intro" },
  ]);
  expect(readSteps(done)).toEqual(done);
});
it("limits progress history and drops unrecognised event fields", () => {
  let steps: AgentStep[] = [];
  for (let i = 0; i < 100; i++)
    steps = updateSteps(steps, {
      type: "progress",
      event: { id: String(i), kind: "update", text: "x".repeat(5000) },
    });
  expect(steps).toHaveLength(16);
  expect(
    readSteps([
      { kind: "private", text: "hidden" },
      { kind: "tool", name: "read_page", state: "error", args: { secret: 1 } },
    ]),
  ).toEqual([{ kind: "tool", name: "read_page", state: "error" }]);
  expect(steps[0]).toMatchObject({ text: "x".repeat(2000) });
});

it("retains authorised titles and numeric results only, through tool completion and reload", () => {
  const start = updateSteps([], {
    type: "activity",
    event: { name: "read_page", state: "started", label: "Study" },
  });
  const saved = updateSteps(start, {
    type: "activity",
    event: {
      name: "read_page",
      state: "done",
      pageId: "demo",
      elapsedMs: 96,
      measure: { unit: "blocks", count: 4, total: 18 },
    },
  });
  expect(saved).toEqual([
    {
      kind: "tool",
      name: "read_page",
      state: "done",
      label: "Study",
      pageId: "demo",
      elapsedMs: 96,
      measure: { unit: "blocks", count: 4, total: 18 },
    },
  ]);
  expect(
    readSteps([
      {
        ...saved[0],
        args: "hidden",
        measure: {
          unit: "blocks",
          count: 4,
          total: 18,
          secret: "hidden",
        },
      },
    ]),
  ).toEqual(saved);
  expect(
    readSteps([
      {
        kind: "tool",
        name: "search_web",
        state: "done",
        elapsedMs: -1,
        pageId: "../../invalid",
        measure: { unit: "unknown", count: 6, query: "hidden" },
      },
    ]),
  ).toEqual([{ kind: "tool", name: "search_web", state: "done" }]);
});

it("keeps only recognised action names on saved changes", () => {
  const tool = { kind: "tool", name: "edit_page", state: "done" };
  expect(
    readSteps([
      { ...tool, verb: "rename" },
      { ...tool, verb: "bogus" },
    ]),
  ).toEqual([{ ...tool, verb: "rename" }, tool]);
});

it("does not turn an interrupted lookup into a completed one", () => {
  expect(
    readSteps([
      {
        kind: "tool",
        name: "query_database_rows",
        state: "started",
        elapsedMs: 1,
        measure: { unit: "rows", count: 8 },
        unchanged: true,
      },
    ]),
  ).toEqual([{ kind: "tool", name: "query_database_rows", state: "started" }]);
});

it("retains actual transport facts without treating a reasoning signal as a summary", () => {
  const start = observeStage(undefined, { phase: "checking" });
  expect(start).toBeUndefined();
  const accepted = observeStage(start, { phase: "accepted", connectionMs: 53, continued: true });
  const thinking = observeStage(accepted, { phase: "thinking" });
  expect(thinking).toEqual({ connectionMs: 53, continued: true, thinking: true });
  expect(readFeedback({ ...thinking, input: "secret", account: "private" })).toEqual(thinking);
  expect(readFeedback({ connectionMs: -1, continued: "yes", thinking: "raw" })).toBeUndefined();
  expect(readFeedback(undefined)).toBeUndefined();
});
