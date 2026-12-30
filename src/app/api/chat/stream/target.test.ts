import { beforeEach, describe, expect, it, vi } from "vitest";
import { CODEX_DEFAULT_MODEL } from "@/lib/codex-model";
import { POST } from "./route";

// Keep the real request parser, model routing and question persistence callback.
const m = vi.hoisted(() => ({
  config: vi.fn(),
  respond: vi.fn(),
  save: vi.fn(),
  plan: vi.fn(),
  complete: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => ({ id: "owner" }) }));
vi.mock("@/lib/local-mode", async (original) => ({
  ...await original<typeof import("@/lib/local-mode")>(),
  localMode: () => true,
}));
vi.mock("@/lib/api-guard", () => ({ rateLimit: () => null }));
vi.mock("@/lib/permissions", () => ({
  getWorkspaceAccess: async () => ({ role: "OWNER" }),
  canEditContent: () => true,
}));
vi.mock("@/lib/db", () => ({
  prisma: {
    chatThread: {
      findUnique: async () => ({
        id: "thread", workspaceId: "workspace", title: "Chat", _count: { messages: 1 },
      }),
      update: vi.fn(),
    },
    chatMessage: { create: m.save },
  },
}));
vi.mock("@/lib/ai-provider", () => ({
  resolveAiConfig: m.config,
  chatCompleteStream: m.complete,
}));
vi.mock("@/lib/chat-actions", () => ({ planChatAction: m.plan }));
vi.mock("@/lib/chat-context", () => ({}));
vi.mock("@/lib/chat-runtime", () => ({}));
vi.mock("@/server/actions/chat", () => ({}));
vi.mock("@/server/agent/response", () => ({ agentResponse: m.respond }));

function post(executionTarget?: unknown) {
  const host = "127.0.0.1:3200";
  return POST(new Request(`http://${host}/api/chat/stream`, {
    method: "POST",
    headers: {
      host, origin: `http://${host}`, "sec-fetch-site": "same-origin",
      "content-type": "application/json", accept: "application/x-ndjson",
    },
    body: JSON.stringify({ threadId: "thread", body: "Hello", executionTarget }),
  }));
}

beforeEach(() => {
  vi.resetAllMocks();
  m.config.mockResolvedValue({
    workspaceId: "workspace", source: "workspace", provider: "codex", model: CODEX_DEFAULT_MODEL,
  });
  m.respond.mockImplementation(async (_request, _input, persist) => {
    await persist();
    return new Response();
  });
});

describe("chat stream execution target", () => {
  it("routes a cloud turn and records its target even without context or attachments", async () => {
    expect((await post("cloud")).status).toBe(200);
    expect(m.respond).toHaveBeenCalledTimes(1);
    expect(m.respond.mock.calls[0][1].config).toMatchObject({
      provider: "codex", executionTarget: "cloud",
    });
    expect(m.save.mock.calls[0][0].data).toMatchObject({
      role: "user", body: "Hello", meta: { executionTarget: "cloud" },
    });
    expect(m.plan).not.toHaveBeenCalled();
    expect(m.complete).not.toHaveBeenCalled();
  });

  it("keeps existing callers on local Codex when the target is omitted", async () => {
    expect((await post()).status).toBe(200);
    expect(m.respond).toHaveBeenCalledTimes(1);
    const { config } = m.respond.mock.calls[0][1];
    expect(config.provider).toBe("codex");
    expect(config.executionTarget ?? "local").toBe("local");
  });

  it.each(["unknown", { host: "example.invalid" }])("rejects an invalid target %j", async target => {
    expect((await post(target)).status).toBe(400);
    expect(m.respond).not.toHaveBeenCalled();
    expect(m.save).not.toHaveBeenCalled();
    expect(m.plan).not.toHaveBeenCalled();
    expect(m.complete).not.toHaveBeenCalled();
  });

  it("rejects a cloud turn before the legacy action planner or HTTP provider can run", async () => {
    m.config.mockResolvedValue({ provider: "openai", model: "other", source: "workspace" });
    m.plan.mockResolvedValueOnce({ status: "clarify", message: "Choose a note." });
    m.save.mockResolvedValue({});
    const response = await post("cloud");
    expect(response.status).toBe(403);
    expect(m.respond).not.toHaveBeenCalled();
    expect(m.save).not.toHaveBeenCalled();
    expect(m.plan).not.toHaveBeenCalled();
    expect(m.complete).not.toHaveBeenCalled();
  });
});
