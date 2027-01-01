import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "./route";

const { status, user, limit, owner, config, prepare, release, local, stop } = vi.hoisted(() => ({
  local: vi.fn(), stop: vi.fn(), owner: vi.fn(), config: vi.fn(), prepare: vi.fn(), release: vi.fn(),
  status: vi.fn(), user: vi.fn(), limit: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: user }));
vi.mock("@/lib/api-guard", () => ({ rateLimit: limit }));
vi.mock("@/server/actions/codex", () => ({ codexStatusAction: status }));

vi.mock("@/server/codex/session", () => ({ prepareLocal: local, releaseLocal: stop }));
vi.mock("@/server/codex/access", () => ({ codexOwner: owner }));
vi.mock("@/lib/ai-provider", () => ({ resolveAiConfig: config }));
vi.mock("@/server/codex/cloud/client", () => ({ prepareCloud: prepare, releaseCloud: release }));

function select(action: string, extra?: Record<string,string>) {
  return POST(new Request("http://127.0.0.1:3210/api/desktop/codex-status", {
    method: "POST",
    headers: { host: "127.0.0.1:3210", "sec-fetch-site": "same-origin",
      "x-latent-workspace": "owner-ws_1", "x-jarvis-cloud": action, ...extra },
  }));
}

function read(overrides: Record<string, string> = {}, query = "") {
  return GET(new Request("http://127.0.0.1:3210/api/desktop/codex-status" + query, {
    headers: { host: "127.0.0.1:3210", "sec-fetch-site": "same-origin",
      "x-latent-workspace": "owner-ws_1", ...overrides },
  }));
}

describe("local model availability check", () => {
  beforeEach(() => {
    vi.stubEnv("LATENT_LOCAL", "1");
    vi.stubEnv("LATENT_RUNTIME", "test");
    user.mockResolvedValue({ id: "alice" });
    limit.mockReturnValue(null);
    status.mockResolvedValue({ ok: false, error: "denied" });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it.each<Record<string, string>>([
    { host: "example.org" },
    { origin: "http://localhost:3211" },
    { "sec-fetch-site": "cross-site" },
    { "sec-fetch-site": "none" },
    { "x-latent-workspace": "" },
    { "x-latent-workspace": "../a" },
  ])("rejects invalid or non-app reads before lookup %j", async headers => {
    expect((await read(headers)).status).toBe(403);
    expect(user).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
  });

  it("requires a signed in local account and respect for the rate limit", async () => {
    vi.stubEnv("LATENT_LOCAL", "0");
    expect((await read()).status).toBe(403);
    vi.stubEnv("LATENT_LOCAL", "1");
    user.mockResolvedValueOnce(null);
    expect((await read()).status).toBe(401);
    limit.mockReturnValueOnce(new Response(null, { status: 429 }));
    expect((await read()).status).toBe(429);
    expect(status).not.toHaveBeenCalled();
  });

  it("only dispatches a single valid cloud target after the local access check", async () => {
    for (const query of ["?target=host", "?target=cloud&target=local", "?target="])
      expect((await read({}, query)).status).toBe(400);
    expect((await read({host:"example.org"}, "?target=cloud")).status).toBe(403);
    expect(status).not.toHaveBeenCalled();
    expect((await read({}, "?target=cloud")).status).toBe(200);
    expect(status).toHaveBeenCalledExactlyOnceWith("owner-ws_1", "cloud", expect.any(AbortSignal));
  });

  it("prepares only an enabled owner session from this Mac, no model or command selection", async () => {
    expect((await select("ssh")).status).toBe(400);
    expect((await select("prepare", {"sec-fetch-site":"cross-site"})).status).toBe(403);
    expect((await select("prepare")).status).toBe(403);
    owner.mockResolvedValue("alice");
    expect((await select("prepare")).status).toBe(403);
    expect(prepare).not.toHaveBeenCalled();
    config.mockResolvedValue({provider:"codex"});
    expect((await select("prepare")).status).toBe(204);
    expect(prepare).toHaveBeenCalledExactlyOnceWith("owner-ws_1");
    expect((await select("release")).status).toBe(204);
    expect(release).toHaveBeenCalledExactlyOnceWith("owner-ws_1");
    expect(status).not.toHaveBeenCalled();
  });

  it("accepts only bodyless local preflight requests for this signed-in owner and local target", async () => {
    const hint = (extra: Record<string, string> = {}, body?: string) =>
      POST(new Request("http://127.0.0.1:3210/api/desktop/codex-status", {
        method: "POST", body, headers: {
          host: "127.0.0.1:3210", "sec-fetch-site": "same-origin", "x-jarvis-local": "prepare",
          "x-latent-workspace": "owner-ws_1", ...extra,
        },
      }));
    owner.mockResolvedValue(null);
    expect((await hint()).status).toBe(403);
    owner.mockResolvedValue("alice");
    config.mockResolvedValue({ provider: "other" });
    expect((await hint()).status).toBe(403);
    config.mockResolvedValue({ provider: "codex" });
    expect((await hint({ "x-jarvis-cloud": "prepare" })).status).toBe(400);
    expect((await hint({ "x-jarvis-thread": "../bad" })).status).toBe(400);
    expect((await hint({ "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await hint({}, "draft")).status).toBe(400);
    expect(local).not.toHaveBeenCalled();
    expect((await hint({ "x-jarvis-thread": "test" })).status).toBe(204);
    expect(local).toHaveBeenCalledExactlyOnceWith('["owner-ws_1","alice"]', '["owner-ws_1","alice","test"]');
    expect((await hint({ "x-jarvis-local": "release" })).status).toBe(204);
    expect(stop).toHaveBeenCalledExactlyOnceWith('["owner-ws_1","alice"]');
    expect(prepare).not.toHaveBeenCalled();
  });

  it("delegates the workspace owner check and never caches the result", async () => {
    const response = await read();
    expect(limit).toHaveBeenCalledWith(expect.any(Request), "local-codex-status", 60, 60000, { userId: "alice" });
    expect(status).toHaveBeenCalledWith("owner-ws_1");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(await response.json()).toEqual({ ok: false, error: "denied" });
  });
});
