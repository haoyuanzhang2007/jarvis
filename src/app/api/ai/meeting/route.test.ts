import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultPolicy } from "@/lib/codex-routing";
import {
  SEGMENT_LIMIT,
  TRANSCRIPT_LIMIT,
  NOTE_LIMIT,
} from "@/lib/meeting-notes";
import { POST } from "./route";

// Keep the JSON reader, role checks, meeting serialization, model routing
// and response stream real. No account, storage or model is used here.
const f = vi.hoisted(() => ({
  page: vi.fn(),
  user: vi.fn(),
  access: vi.fn(),
  config: vi.fn(),
  complete: vi.fn(),
  stream: vi.fn(),
  preferences: vi.fn(),
}));
vi.mock("@/server/agent/profile", () => ({ meetingPreferences: f.preferences }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: f.user }));
vi.mock("@/lib/db", () => ({ prisma: { page: { findUnique: f.page } } }));
vi.mock("@/lib/api-guard", () => ({ rateLimit: () => null }));
vi.mock("@/lib/permissions", () => ({
  getWorkspaceAccess: f.access,
  canPerformWorkspaceAction: (role: string, action: string) =>
    ["OWNER", "MEMBER"].includes(role) && action === "editContent",
}));
vi.mock("@/lib/ai-provider", () => ({
  AI_NOT_CONFIGURED: "No Codex account",
  resolveAiConfigForUser: f.config,
  chatComplete: f.complete,
  chatCompleteStream: f.stream,
  providerClass: () => "Failed",
  providerAttribution: () => "codex",
}));

const sample = {
  pageId: "p",
  workspaceId: "w",
  style: "project",
  notes: "Check the budget",
  transcript: [{ at: 1, speaker: "主持人", text: "周五提交。" }],
};
const page = { id: "p", workspaceId: "w", permissions: [], deletedAt: null };
const model = "gpt-6.3-astra";
const choice = { model, effort: "low" } as const;
const decision = { ...choice, task: "meeting", origin: "task" };
const request = (body: unknown, stream = false, signal?: AbortSignal) =>
  new Request("http://localhost/api/ai/meeting", {
    method: "POST",
    body: JSON.stringify(body),
    signal,
    headers: { accept: stream ? "application/x-ndjson" : "application/json" },
  });
beforeEach(() => {
  vi.resetAllMocks();
  f.user.mockResolvedValue({ id: "owner", locale: "zh-CN" });
  f.page.mockResolvedValue(page);
  f.access.mockResolvedValue({ role: "OWNER" });
  f.config.mockResolvedValue({
    provider: "codex",
    workspaceId: "w",
    model,
    routing: { ...defaultPolicy(model), tasks: { meeting: choice } },
  });
  f.complete.mockResolvedValue({ ok: true, text: "结果 [1]" });
});

describe("meeting summary transport", () => {
  it("applies the verified live formatting page separately from notes and the one-off prompt", async () => {
    const saved = 'Use a table.\nTitle: "Transcript"';
    f.preferences.mockResolvedValue(saved);
    const result = await POST(request({ ...sample, meetingInstructionId: "guide", instructions: "中文" }));
    expect(result.status).toBe(200);
    expect(f.preferences).toHaveBeenCalledWith({ userId: "owner", workspaceId: "w" }, "guide");
    const [{ user, system }, , options] = f.complete.mock.calls[0];
    expect(user).toContain(JSON.stringify(saved));
    expect(user).toContain("中文");
    expect(system).not.toContain("Use a table.");
    expect(options.tools).toBeUndefined();
    const data = JSON.parse(user.split("JSON data follows.\n")[1]);
    expect(data.notes).toBe(sample.notes);
    expect(JSON.stringify(data)).not.toContain("Use a table.");
  });

  it("rejects stale instructions before an account call and never reads a disabled guide", async () => {
    f.preferences.mockResolvedValue(null);
    expect((await POST(request({ ...sample, meetingInstructionId: "removed" }, true))).status).toBe(409);
    expect(f.stream).not.toHaveBeenCalled();
    expect(f.complete).not.toHaveBeenCalled();
    expect((await POST(request(sample))).status).toBe(200);
    expect(f.preferences).toHaveBeenCalledTimes(1);
  });

  it("preserves the final utterance, speaker and citation at both limits with >1 MiB of UTF-8 input", async () => {
    const speaker = "主".repeat(60);
    const transcript = Array.from({ length: SEGMENT_LIMIT }, (_, i) => ({
      at: i,
      speaker: i === 44 ? "1" : speaker,
      text: "乙".repeat(62) + (i === SEGMENT_LIMIT - 1 ? "尾声" : "正文"),
    }));
    const notes = "甲".repeat(NOTE_LIMIT);
    const input = { ...sample, transcript, notes, instructions: "按日期整理" };
    expect(transcript.reduce((n, e) => n + e.text.length, 0)).toBe(
      TRANSCRIPT_LIMIT,
    );
    expect(Buffer.byteLength(JSON.stringify(input))).toBeGreaterThan(
      1024 * 1024,
    );
    const response = await POST(request(input));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ decision, text: "结果 [1]" });
    expect(f.config).toHaveBeenCalledWith("owner", "w");
    const select = f.page.mock.calls[0][0].select;
    expect(select.content).toBeUndefined();
    expect(select.title).toBeUndefined();
    const [{ user, system }, config, options] = f.complete.mock.calls[0];
    expect(system).toContain("Simplified Chinese");
    expect(system).toContain("Project status");
    expect(user).toContain("按日期整理");
    expect(config.decision).toMatchObject(decision);
    expect(options).toMatchObject({ surface: "meeting", userId: "owner" });
    expect(options.tools).toBeUndefined();
    const sent = JSON.parse(user.split("JSON data follows.\n")[1]);
    expect(sent.notes).toBe(notes);
    expect(sent.transcript).toHaveLength(SEGMENT_LIMIT);
    expect(sent.speakers).toEqual({ 1: speaker });
    expect(sent.transcript[44].speaker).toBe("1");
    expect(sent.transcript.at(-1)).toEqual({
      source: 2500,
      at: "41:39",
      speaker: 1,
      text: transcript.at(-1)?.text,
    });
    expect(user.split(speaker)).toHaveLength(2);
  });
  it("reports the accepted model before streaming the authoritative output", async () => {
    f.stream.mockImplementation(async function* (_input, config, options) {
      options.onAccepted(config.decision);
      yield "决定";
      yield " [1]";
    });
    const response = await POST(request(sample, true));
    const rows = (await response.text())
      .trim()
      .split("\n")
      .map((s) => JSON.parse(s));
    expect(rows).toMatchObject([
      { decision },
      { delta: "决定", reset: true },
      { delta: " [1]" },
      { text: "决定 [1]", decision },
    ]);
    expect(f.complete).not.toHaveBeenCalled();
  });
  it("aborts the provider if the reader leaves mid-summary", async () => {
    let providerSignal: AbortSignal | undefined;
    f.stream.mockImplementation(async function* (_input, _config, { signal }) {
      providerSignal = signal;
      yield "draft";
      if (!signal.aborted)
        await new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
    });
    const reader = (await POST(request(sample, true))).body!.getReader();
    expect((await reader.read()).done).toBe(false);
    await reader.cancel();
    expect(providerSignal?.aborted).toBe(true);
  });
  it("keeps an oversized transcript out of the provider even if individual segments fit", async () => {
    const row = {
      ...sample.transcript[0],
      text: "a".repeat(TRANSCRIPT_LIMIT / 2 + 1),
    };
    expect(
      (await POST(request({ ...sample, transcript: [row, row] }))).status,
    ).toBe(413);
    expect(
      (await POST(request({ ...sample, notes: "a".repeat(2 * 1024 * 1024) })))
        .status,
    ).toBe(413);
    expect(f.page).not.toHaveBeenCalled();
    expect(f.complete).not.toHaveBeenCalled();
  });
  it.each([
    { tools: ["write_page"] },
    { workspaceId: "  " },
    { transcript: [{ ...sample.transcript[0], audio: "data" }] },
    { transcript: [], notes: "  " },
  ])("rejects invalid data before doing any work (%#)", async (data) => {
    expect((await POST(request({ ...sample, ...data }))).status).toBe(400);
    expect(f.page).not.toHaveBeenCalled();
    expect(f.complete).not.toHaveBeenCalled();
  });
  it("honours page-level restrictions, session scope and the actual workspace before resolving the model", async () => {
    f.user.mockResolvedValueOnce(null);
    expect((await POST(request(sample))).status).toBe(401);
    f.access.mockResolvedValue({ role: "MEMBER" });
    f.page.mockResolvedValueOnce({ ...page, permissions: [{ level: "READ" }] });
    expect((await POST(request(sample))).status).toBe(403);
    f.page.mockResolvedValueOnce({ ...page, deletedAt: new Date() });
    expect((await POST(request(sample))).status).toBe(404);
    expect(
      (await POST(request({ ...sample, workspaceId: "other" }))).status,
    ).toBe(403);
    expect(f.config).not.toHaveBeenCalled();
    expect(f.complete).not.toHaveBeenCalled();
  });
  it("does not fall back to another provider when local Codex is unavailable", async () => {
    f.config.mockResolvedValueOnce({ provider: "custom" });
    expect((await POST(request(sample))).status).toBe(503);
    expect(f.complete).not.toHaveBeenCalled();
  });
});
