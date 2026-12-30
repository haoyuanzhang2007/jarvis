import { beforeEach, describe, expect, it, vi } from "vitest";
import { CODEX_DEFAULT_MODEL } from "@/lib/codex-model";
import { regenerateChatAnswerAction } from "./chat";

const m = vi.hoisted(() => ({
  answer: vi.fn(),
  remove: vi.fn(),
  config: vi.fn(),
  complete: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "owner" }) }));
vi.mock("@/lib/local-mode", () => ({ localMode: () => true }));
vi.mock("@/lib/permissions", () => ({
  getWorkspaceAccess: async () => ({ role: "OWNER" }),
  canEditContent: () => true,
}));
vi.mock("@/lib/db", () => ({
  prisma: {
    chatThread: { findUnique: async () => ({ workspaceId: "workspace", pageId: null }) },
    chatMessage: {
      findFirst: async ({ where }: { where: { role: string } }) => where.role === "assistant"
        ? { id: "previous" }
        : { body: "Summarize this.", meta: {
          sources: { workspace: false, followPage: false, files: false, web: true },
        } },
      deleteMany: m.remove,
    },
  },
}));
vi.mock("@/lib/ai-provider", () => ({ resolveAiConfig: m.config, chatComplete: m.complete }));
vi.mock("@/lib/chat-context", () => ({}));
vi.mock("@/lib/chat-runtime", () => ({}));
vi.mock("@/lib/chat-actions", () => ({}));
vi.mock("@/server/actions/tickets", () => ({}));
vi.mock("@/server/actions/pages", () => ({}));
vi.mock("@/server/agent/response", () => ({ agentAnswer: m.answer }));

beforeEach(() => {
  vi.resetAllMocks();
  m.config.mockResolvedValue({
    workspaceId: "workspace", source: "workspace", provider: "codex", model: CODEX_DEFAULT_MODEL,
  });
  m.answer.mockResolvedValue(true);
});

describe("regenerateChatAnswerAction execution target", () => {
  it("uses the selected cloud target while preserving read-only and narrower source grants", async () => {
    const result = await regenerateChatAnswerAction("thread", undefined, false, "cloud");
    expect(result).toEqual({ ok: true, answered: true });
    expect(m.answer).toHaveBeenCalledTimes(1);
    expect(m.answer.mock.calls[0][0]).toMatchObject({
      threadId: "thread", userId: "owner", readOnly: true,
      sources: { workspace: false, followPage: false, files: false, web: false },
      config: { provider: "codex", executionTarget: "cloud" },
    });
    expect(m.complete).not.toHaveBeenCalled();
    expect(m.remove).toHaveBeenCalledWith({ where: { id: "previous" } });
  });

  it("never retries a failed cloud replacement locally or removes the previous answer", async () => {
    m.answer.mockResolvedValue(false);
    const result = await regenerateChatAnswerAction("thread", undefined, false, "cloud");
    expect(result).toMatchObject({ answered: false });
    expect(m.answer).toHaveBeenCalledTimes(1);
    expect(m.answer.mock.calls[0][0].config.executionTarget).toBe("cloud");
    expect(m.complete).not.toHaveBeenCalled();
    expect(m.remove).not.toHaveBeenCalled();
  });

  it("refuses an untrusted target without switching to the default provider", async () => {
    // An action can receive untyped arguments directly over the wire.
    const result = await Reflect.apply(regenerateChatAnswerAction, undefined, [
      "thread", undefined, false, "example.invalid",
    ]);
    expect(result).toMatchObject({ error: expect.any(String) });
    expect(m.answer).not.toHaveBeenCalled();
    expect(m.complete).not.toHaveBeenCalled();
    expect(m.remove).not.toHaveBeenCalled();
  });
});
