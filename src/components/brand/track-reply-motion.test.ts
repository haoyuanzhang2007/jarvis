import { expect, it } from "vitest";
import type { AgentActivity } from "@/lib/agent-changes";
import { trackReplyMotion } from "./track-reply-motion";

function stream() {
  const phases: string[] = [];
  const emit = trackReplyMotion((next) => phases.push(next));
  const activity = (state: AgentActivity["state"], name = "read_page") =>
    emit({ type: "activity", event: { name, state } });
  const text = () => emit({ type: "text", delta: "answer" });
  return { emit, phases, activity, text };
}

it("follows parallel and repeated tools through a partial answer without restarting animations per token", () => {
  const { emit, phases, activity, text } = stream();
  text();
  text();
  activity("started");
  activity("started");
  activity("done");
  activity("done", "unrelated");
  emit({
    type: "progress",
    event: { kind: "update", text: "Reading", id: "1" },
  });
  expect(phases).toEqual(["replying", "tool"]);
  activity("error");
  text();
  text();
  expect(phases).toEqual(["replying", "tool", "thinking", "replying"]);
});

it("does not resume after an in-band stream error", () => {
  const { emit, phases, activity, text } = stream();
  activity("started");
  emit({ type: "error", error: "interrupted" });
  activity("done");
  text();
  expect(phases).toEqual(["tool", "idle"]);
});
