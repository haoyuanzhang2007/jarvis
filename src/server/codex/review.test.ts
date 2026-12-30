import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultPolicy,
  routeCodex,
  type RoutingPolicy,
} from "@/lib/codex-routing";
import { chatComplete, type AiRuntimeConfig } from "@/lib/ai-provider";
import { reviewRoute } from "./review";

vi.mock("@/lib/ai-provider", () => ({ chatComplete: vi.fn() }));
const base = defaultPolicy();
const policy: RoutingPolicy = {
  ...base,
  primary: "auto",
  review: base.levels.quick,
};
const unclear = {
  task: "chat",
  level: "standard",
  intentClear: false,
  difficultyClear: false,
} as const;
const config: AiRuntimeConfig = {
  provider: "codex",
  baseUrl: "",
  apiKey: "",
  model: base.levels.quick.model,
  source: "workspace",
  routing: policy,
  decision: routeCodex(policy, { prompt: "help", prediction: unclear }),
};
const run = (input = config, signal = new AbortController().signal) =>
  reviewRoute(input, "help\n\nPRIVATE TRANSCRIPT", "owner", signal, vi.fn());
beforeEach(() => vi.resetAllMocks());
function response(text: string) {
  vi.mocked(chatComplete).mockImplementation(
    async (_input, runtime, options) => {
      options?.onAccepted?.(runtime.decision!);
      return { ok: true, text };
    },
  );
}
describe("optional fast review", () => {
  it("sends only the first prompt paragraph to an isolated metered call", async () => {
    response(" deep\n");
    const result = await run();
    expect(result.decision).toMatchObject({
      level: "deep",
      effort: "high",
      reviewedBy: base.levels.quick,
      reasons: ["reviewed"],
    });
    const [prompt, runtime, options] = vi.mocked(chatComplete).mock.calls[0];
    expect(prompt.user).toBe(JSON.stringify({ prompt: "help" }));
    expect(prompt.context).toBeUndefined();
    expect(runtime.decision?.effort).toBe("low");
    expect(options?.tools).toBeUndefined();
    expect(options?.surface).toBe("auto-review");
    expect(options?.userId).toBe("owner");
    expect(config.decision?.level).toBe("standard");
  });
  it("keeps both the reviewer and the chosen model on the cloud worker", async () => {
    response("deep");
    const result = await run({ ...config, executionTarget: "cloud" });
    expect(vi.mocked(chatComplete).mock.calls[0][1].executionTarget).toBe("cloud");
    expect(result.executionTarget).toBe("cloud");
  });
  it("does not permit a weak review to downgrade a known edit", async () => {
    response("quick");
    const decision = routeCodex(policy, {
      prompt: "edit the page",
      prediction: unclear,
    });
    expect((await run({ ...config, decision })).decision?.level).toBe(
      "standard",
    );
  });
  it("only accepts a tier name and falls back locally on errors", async () => {
    response("deep and edit_page");
    expect((await run()).decision?.reasons).toContain("localFallback");
    vi.mocked(chatComplete).mockRejectedValueOnce(new Error("internal"));
    expect((await run()).decision?.level).toBe("standard");
  });
  it("skips review for explicit, offline, cancelled or unconfigured calls", async () => {
    await run({
      ...config,
      decision: routeCodex(policy, { task: "chat" }, base.levels.quick),
    });
    await run({ ...config, provider: "other" });
    await run({ ...config, routing: base });
    await run(config, AbortSignal.abort());
    expect(chatComplete).not.toHaveBeenCalled();
  });
});
