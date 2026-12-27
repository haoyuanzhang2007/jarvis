import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { POST } from "./route";
import { ALL_SOURCES } from "@/lib/agent-sources";

const m = vi.hoisted(() => ({
  claim: vi.fn(),
  finish: vi.fn(),
  recover: vi.fn(),
  getUser: vi.fn(),
  owner: vi.fn(),
  run: vi.fn(),
  guard: vi.fn(),
  config: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  prisma: { $transaction: (fn: (tx: unknown) => unknown) => fn({}) },
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: m.getUser }));
vi.mock("@/lib/api-guard", () => ({ rateLimit: m.guard }));
vi.mock("@/lib/ai-provider", () => ({ resolveAiConfig: m.config }));
vi.mock("@/server/codex/access", () => ({ codexOwner: m.owner }));
vi.mock("@/server/codex/routing", () => ({
  chatHint: () => ({}),
  routedConfig: (cfg: unknown) => cfg,
}));
vi.mock("@/server/discussions/jobs", () => ({
  claim: m.claim,
  finish: m.finish,
  recoverDiscussion: m.recover,
}));
vi.mock("@/server/agent/response", () => ({ runDiscussionTurn: m.run }));
const headers = {
  "x-latent-discussion": "1",
  "content-type": "application/json",
  "sec-fetch-site": "same-origin",
};
const payload = {
  workspaceId: "w",
  commentId: "source",
  id: randomUUID(),
  action: "run",
};
function post(
  body: Record<string, unknown> = payload,
  extra: Record<string, string> = {},
) {
  return POST(
    new Request("http://127.0.0.1:3200/api/chat/discussion", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { ...headers, ...extra },
    }),
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  m.getUser.mockResolvedValue({ id: "owner" });
  m.owner.mockResolvedValue("owner");
  m.config.mockResolvedValue({ provider: "codex", model: "test-double" });
  m.claim.mockResolvedValue({
    threadId: "thread",
    question: "Question stored on the server",
    pageId: "page",
    selection: null,
    discussion: { rootId: "source" },
    sourcePageIds: [],
    active: {},
    readOnly: false,
  });
  m.finish.mockResolvedValue(true);
  m.run.mockResolvedValue(true);
});
describe("Discussion transport", () => {
  it("requires a local request, authentication and the owner before a job may start", async () => {
    for (const [key, value] of [
      ["sec-fetch-site", "cross-site"],
      ["sec-fetch-site", "same-site"],
      ["content-type", "text/plain"],
      ["x-latent-discussion", ""],
    ]) {
      expect((await post(payload, { [key]: value })).status).toBe(403);
    }
    m.getUser.mockResolvedValueOnce(null);
    expect((await post()).status).toBe(401);
    m.owner.mockResolvedValueOnce(null);
    expect((await post()).status).toBe(403);
    m.config.mockResolvedValueOnce({ provider: "other" });
    expect((await post()).status).toBe(403);
    expect(m.claim).not.toHaveBeenCalled();
    expect(m.run).not.toHaveBeenCalled();
  });
  it("never accepts text, a model, an edit or an arbitrary tool call from the browser", async () => {
    for (const key of [
      "prompt",
      "question",
      "model",
      "selection",
      "tool",
      "sources",
      "discussion",
    ]) {
      expect((await post({ ...payload, [key]: "abc" })).status).toBe(400);
    }
    expect(
      (await post({ ...payload, commentId: "x".repeat(4000) })).status,
    ).toBe(413);
    expect(m.run).not.toHaveBeenCalled();
  });
  it("finishes the same job if a user closes the discussion while the response is streaming", async () => {
    let finish!: () => void;
    const blocked = new Promise<void>((resolve) => {
      finish = resolve;
    });
    m.run.mockImplementation(async (input, signal: AbortSignal, emit) => {
      emit({ type: "text", delta: "starting" });
      await blocked;
      expect(signal.aborted).toBe(false);
      emit({ type: "text", delta: "done" });
      return true;
    });
    const response = await post();
    expect(response.headers.get("x-latent-thread")).toBe("thread");
    expect(m.run.mock.calls[0][0]).toMatchObject({
      workspaceId: "w",
      userId: "owner",
      question: "Question stored on the server",
      sources: ALL_SOURCES,
      readOnly: false,
    });
    await response.body!.cancel();
    expect((await post()).status).toBe(409);
    finish();
    await vi.waitFor(() =>
      expect(m.finish).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        true,
        false,
        undefined,
      ),
    );
  });
  it("allows explicit stop only from the matching user, workspace and request", async () => {
    m.run.mockImplementation(
      async (_input, signal: AbortSignal) =>
        new Promise((resolve) =>
          signal.addEventListener("abort", () => resolve(false), {
            once: true,
          }),
        ),
    );
    const stream = await post();
    const stop = { ...payload, action: "stop" };
    for (const body of [
      { ...stop, workspaceId: "other" },
      { ...stop, commentId: "another" },
      { ...stop, id: randomUUID() },
    ])
      expect((await post(body)).status).toBe(409);
    expect((await post(stop)).status).toBe(200);
    expect(await stream.text()).toContain('"end"');
    expect(m.finish).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      false,
      true,
      undefined,
    );
    expect((await post(stop)).status).toBe(409);
  });
  it("can reconnect a saved reply without asking for another model turn", async () => {
    m.recover.mockResolvedValue({ status: "done" });
    expect(
      await (await post({ ...payload, action: "recover" })).json(),
    ).toEqual({ status: "done" });
    expect(m.config).not.toHaveBeenCalled();
    expect(m.run).not.toHaveBeenCalled();
  });
});
