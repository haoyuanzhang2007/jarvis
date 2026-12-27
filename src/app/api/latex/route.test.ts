import { beforeEach, describe, it, expect, vi } from "vitest";
import { MAX_TEX_SOURCE } from "@/lib/full-latex";
import { POST as typeset } from "./route";
import { POST as setup } from "./setup/route";
import { TexError } from "@/server/latex-compiler";

const m = vi.hoisted(() => ({
  user: vi.fn(),
  limit: vi.fn(),
  compile: vi.fn(),
  manage: vi.fn(),
  workspace: vi.fn(),
  stage: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: m.user }));
vi.mock("@/lib/api-guard", () => ({ rateLimit: m.limit }));
vi.mock("@/server/latex-compiler", async (load) => ({
  ...(await load<typeof import("@/server/latex-compiler")>()),
  compileLatex: m.compile,
}));
vi.mock("@/server/latex-setup", () => ({ manageLatex: m.manage }));
vi.mock("@/lib/db", () => ({
  prisma: { workspace: { findFirst: m.workspace } },
}));
vi.mock("@/server/local-download", () => ({ stageDesktopDownload: m.stage }));

const input = { source: "\\int_0^1 x\\,dx", kind: "block" };
const origin = "http://127.0.0.1:3200";
function request(body: unknown = input, headers: Record<string, string> = {}) {
  return new Request(origin + "/api/latex", {
    method: "POST",
    headers: {
      host: "127.0.0.1:3200",
      origin,
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
      "x-latent-latex": "compile",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}
describe("loopback LaTeX", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("LATENT_LOCAL", "1");
    m.user.mockResolvedValue({ id: "reader" });
    m.limit.mockReturnValue(null);
    m.compile.mockResolvedValue(Buffer.from("%PDF-test"));
    m.manage.mockResolvedValue({ engine: true, ready: true, full: false });
    m.workspace.mockResolvedValue({ slug: "sample" });
    m.stage.mockResolvedValue({ token: "t" });
    return () => vi.unstubAllEnvs();
  });
  it.each<Record<string, string>>([
    { host: "docs.example.com" },
    { origin: "http://localhost:1234" },
    { "sec-fetch-site": "cross-site" },
    { "x-latent-latex": "" },
    { "content-type": "text/plain" },
  ])("fails closed for an unrelated site or request %s", async (headers) => {
    expect((await typeset(request(input, headers))).status).toBe(403);
    expect(m.compile).not.toHaveBeenCalled();
    expect(m.user).not.toHaveBeenCalled();
  });
  it("requires a signed-in local identity and observes the quota", async () => {
    vi.stubEnv("LATENT_LOCAL", "0");
    vi.stubEnv("LATENT_RUNTIME", "test");
    expect((await typeset(request())).status).toBe(403);
    vi.stubEnv("LATENT_LOCAL", "1");
    m.user.mockResolvedValueOnce(null);
    expect((await typeset(request())).status).toBe(401);
    m.limit.mockReturnValueOnce(new Response("Limited", { status: 429 }));
    expect((await typeset(request())).status).toBe(429);
    expect(m.compile).not.toHaveBeenCalled();
  });
  it("permits exactly the two typed fields and caps the incoming bytes", async () => {
    for (const value of [
      { ...input, path: "other.tex" },
      { ...input, url: "x" },
      { ...input, command: "q" },
      null,
      { kind: "file", source: "x" },
    ])
      expect((await typeset(request(value))).status).toBe(400);
    expect(
      (
        await typeset(
          request({ ...input, source: "a".repeat(5 * MAX_TEX_SOURCE) }),
        )
      ).status,
    ).toBe(413);
    expect(m.compile).not.toHaveBeenCalled();
  });
  it("returns only a private PDF attachment", async () => {
    const res = await typeset(request());
    expect(m.compile).toHaveBeenCalledWith(
      "reader",
      input.source,
      input.kind,
      expect.any(AbortSignal),
    );
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("content-disposition")).toContain("attachment");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(await res.text()).toBe("%PDF-test");
  });
  it("reports safe diagnostics without paths, stderr or stack traces", async () => {
    m.compile.mockRejectedValueOnce(
      new TexError({ issue: "packages", detail: "amsmath.sty" }),
    );
    expect(await (await typeset(request())).json()).toEqual({
      issue: "packages",
      detail: "amsmath.sty",
    });
    m.compile.mockRejectedValueOnce(new Error("internal job detail"));
    expect(await (await typeset(request())).json()).toEqual({
      issue: "unavailable",
    });
  });
  it("keeps package downloads separate from any authored text", async () => {
    const headers = { "x-latent-latex": "setup" };
    expect((await setup(request({ action: "status" }, headers))).status).toBe(
      200,
    );
    expect(m.manage).toHaveBeenCalledWith("reader", "status");
    expect((await setup(request({ action: "full" }))).status).toBe(403);
    expect(
      (
        await setup(
          request(
            { action: "common" },
            { ...headers, origin: "https://outside.invalid" },
          ),
        )
      ).status,
    ).toBe(403);
    expect(
      (await setup(request({ action: "common", source: "x" }, headers))).status,
    ).toBe(400);
    expect(
      (await setup(request({ action: "full", url: "a" }, headers))).status,
    ).toBe(400);
    expect(m.manage).toHaveBeenCalledTimes(1);
    expect(m.compile).not.toHaveBeenCalled();
  });
  it.runIf(process.platform === "darwin")(
    "stages only the current owner's file with a fixed, validated name",
    async () => {
      const headers = {
        "x-latent-latex": "save-pdf",
        "x-latent-workspace": "sample",
      };
      m.workspace.mockResolvedValueOnce(null);
      expect((await typeset(request(input, headers))).status).toBe(403);
      expect(m.stage).not.toHaveBeenCalled();
      expect(await (await typeset(request(input, headers))).json()).toEqual({
        token: "t",
      });
      expect(m.workspace.mock.calls.at(-1)?.[0].where).toMatchObject({
        slug: "sample",
        ownerId: "reader",
      });
      expect(m.stage).toHaveBeenCalledWith(
        { name: "LaTeX.pdf", bytes: Buffer.from("%PDF-test") },
        "sample",
      );
      expect(
        (
          await typeset(
            request(input, { ...headers, "x-latent-latex": "save-source" }),
          )
        ).status,
      ).toBe(200);
      expect(m.stage).toHaveBeenCalledWith(
        { name: "LaTeX.tex", bytes: Buffer.from(input.source) },
        "sample",
      );
      expect(m.compile).toHaveBeenCalledTimes(1);
    },
  );
});
