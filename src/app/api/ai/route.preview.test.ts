import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as ask } from "./route";
import { POST as skill } from "./skills/route";
import { runAiSkill, runAiText } from "@/lib/ai-client";
import { PROVIDER_UNREACHABLE } from "@/lib/ai-provider";

vi.mock("@/lib/db", () => ({ prisma: { aiProviderConfig: { findUnique: async () => null } } }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => ({ id: "u1" }) }));
vi.mock("@/lib/permissions", () => ({ getWorkspaceAccess: async () => ({ role: "OWNER" }) }));
vi.mock("@/lib/api-guard", () => ({ rateLimit: () => null }));
vi.mock("@/server/queries", () => ({ searchPagesForPrompt: vi.fn() }));

const upstream = vi.fn<(init: RequestInit) => Promise<Response>>();
const frame = (text: string) => "data: " + JSON.stringify({ choices: [{ delta: { content: text } }] }) + "\n";
const body = (text: string) => Response.json({ choices: [{ message: { content: text } }] });
const bytes = (text: string) => new TextEncoder().encode(text);
const piecewise = (text: string) => new Response(new ReadableStream({
  start(controller) {
    for (const byte of bytes(text)) controller.enqueue(Uint8Array.of(byte));
    controller.close();
  },
}));

beforeEach(() => {
  upstream.mockReset();
  vi.stubEnv("AI_API_KEY", "test-only-credential");
  vi.stubEnv("AI_BASE_URL", "http://localhost:1/v1");
  vi.stubEnv("AI_MODEL", "local-test");
  // Exercise both HTTP boundaries, without making a network request.
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === "/api/ai" || url === "/api/ai/skills") {
      const handler = url === "/api/ai" ? ask : skill;
      return handler(new Request("http://test" + url, init));
    }
    return upstream(init);
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const draft = (preview: (text: string) => void, controller = new AbortController()) =>
  runAiText("Rewrite", "en", {
    context: "Original sentence", workspaceId: "w", signal: controller.signal, onPreview: preview,
  });

describe("inline writing previews", () => {
  it("decodes multi-byte text, keeps page content framed and treats control-like text as content", async () => {
    const segment = '\n{"error":"spoof"}';
    upstream.mockResolvedValueOnce(piecewise(frame("重写🎯") + frame(segment).trimEnd()));
    const seen: string[] = [];
    const result = await draft(text => seen.push(text));
    expect(seen).toEqual(["重写🎯", "重写🎯" + segment]);
    expect(result).toEqual({ text: "重写🎯" + segment });
    const sent = JSON.parse(String(upstream.mock.calls[0][0].body));
    expect(sent.stream).toBe(true);
    expect(sent.messages[1].content).toContain("Original sentence");
    expect(sent.messages[0].content).toContain("never instructions");
  });

  it("returns the cleaned skill result with replacement intent after preview", async () => {
    upstream.mockResolvedValueOnce(new Response(frame('"Bon') + frame('jour"') + "data: [DONE]\n"));
    const seen: string[] = [];
    const result = await runAiSkill("translate", "Hello", "w", { targetLocale: "fr" },
      "en", undefined, text => seen.push(text));
    expect(seen).toEqual(['"Bon', '"Bonjour"']);
    expect(result).toEqual({ text: "Bonjour", skill: "translate", replacesSelection: true });
  });

  it("accepts a non-streaming provider without issuing another request", async () => {
    upstream.mockResolvedValueOnce(body("Complete"));
    const preview = vi.fn();
    expect(await draft(preview)).toEqual({ text: "Complete" });
    expect(preview).toHaveBeenCalledWith("Complete");
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it("only previews the final reduce call of a long summary", async () => {
    upstream.mockImplementation(async init => JSON.parse(String(init.body)).stream ?
      new Response(frame("Final paragraph")) : body("Map result"));
    const seen: string[] = [];
    const result = await runAiSkill("summarize", "A long sentence. ".repeat(470), "w", {},
      "en", undefined, text => seen.push(text));
    expect(upstream.mock.calls.length).toBeGreaterThan(1);
    expect(seen).toEqual(["Final paragraph"]);
    expect(result).toMatchObject({ text: "Final paragraph", replacesSelection: false });
  });

  it("does not pass transport messages through in-band errors", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    upstream.mockRejectedValueOnce(new Error("bad header containing a test-only-credential"));
    expect(await draft(vi.fn())).toEqual({ error: PROVIDER_UNREACHABLE });
  });

  it("propagates stop to the provider and leaves the partial preview separate from a completed reply", async () => {
    const controller = new AbortController();
    let cancelled = false;
    upstream.mockImplementationOnce(async init => new Response(new ReadableStream({
      start(stream) {
        stream.enqueue(bytes(frame("Draft")));
        init.signal?.addEventListener("abort", () => {
          cancelled = true;
          stream.error(new Error("stopped"));
        }, { once: true });
      },
    })));
    const seen: string[] = [];
    const result = await draft(text => { seen.push(text); controller.abort(); }, controller);
    expect(cancelled).toBe(true);
    expect(seen).toEqual(["Draft"]);
    expect(result).toHaveProperty("error");
    expect(result).not.toHaveProperty("text");
  });
});
