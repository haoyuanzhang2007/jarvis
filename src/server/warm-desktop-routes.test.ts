import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const after = vi.hoisted(() => vi.fn<(work: () => Promise<void>) => void>());
vi.mock("next/server", () => ({ after }));

describe("desktop route compilation", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("LATENT_LOCAL", "1");
    vi.stubEnv("LATENT_HOT", "1");
    vi.stubEnv("LATENT_RUNTIME", "web");
    vi.stubEnv("LATENT_SHELL_TOKEN", "");
    vi.stubEnv("PORT", "35861");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it.each([
    ["NODE_ENV", "production"], ["LATENT_LOCAL", "0"], ["LATENT_HOT", "0"],
    ["PORT", "0"], ["PORT", "65536"], ["PORT", "1234/elsewhere"],
  ])("skips unsuitable environments (%s=%s)", async (key, value) => {
    vi.stubEnv(key, value);
    const { warmDesktopRoutes } = await import("./warm-desktop-routes");
    warmDesktopRoutes();
    expect(after).not.toHaveBeenCalled();
  });

  it("only warms the document code for a packaged desktop, without forwarding secrets", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("LATENT_HOT", "");
    vi.stubEnv("LATENT_LOCAL", "");
    vi.stubEnv("LATENT_RUNTIME", "desktop");
    const request = vi.fn().mockResolvedValue(new Response());
    vi.stubGlobal("fetch", request);
    const { warmDesktopRoutes } = await import("./warm-desktop-routes");
    warmDesktopRoutes();
    expect(after).not.toHaveBeenCalled();
    vi.stubEnv("LATENT_SHELL_TOKEN", "fake-test-token");
    warmDesktopRoutes();
    warmDesktopRoutes();
    expect(after).toHaveBeenCalledOnce();
    await after.mock.calls[0][0]();
    expect(request).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith("http://127.0.0.1:35861/w/~/~", expect.objectContaining({
      method: "HEAD", redirect: "manual", cache: "no-store",
    }));
    expect(request.mock.calls[0][1].headers).toEqual({ RSC: "1", "Next-Url": "/w/~" });
  });

  it("only schedules once, waits for the response, and compiles the document before the dialog", async () => {
    const { warmDesktopRoutes } = await import("./warm-desktop-routes");
    const request = vi.fn().mockResolvedValue(new Response());
    vi.stubGlobal("fetch", request);
    warmDesktopRoutes();
    warmDesktopRoutes();
    expect(after).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
    const done = after.mock.calls[0][0]();
    expect(request).toHaveBeenCalledTimes(1);
    await done;
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      "http://127.0.0.1:35861/w/~/~", "http://127.0.0.1:35861/w/~/settings", "http://127.0.0.1:35861/api/chat/stream",
    ]);
    for (const [url, init] of request.mock.calls) {
      expect(init).toMatchObject({
        method: "HEAD", redirect: "manual", cache: "no-store",
        headers: url.endsWith("/api/chat/stream") ? {} : { RSC: "1", "Next-Url": "/w/~" },
      });
      expect(init.body).toBeUndefined();
    }
  });
});
