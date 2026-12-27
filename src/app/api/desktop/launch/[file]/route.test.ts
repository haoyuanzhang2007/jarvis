import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

function asset(file: string, headers: Record<string, string> = {}) {
  return GET(new Request("http://127.0.0.1:3200/api/desktop/launch/" + file, {
    headers: { host: "127.0.0.1:3200", ...headers },
  }), { params: Promise.resolve({ file }) });
}

describe("desktop launch assets", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("LATENT_HOT", "1");
    vi.stubEnv("LATENT_LOCAL", "1");
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ["index.html", "text/html"],
    ["index.js", "text/javascript"],
    ["index.css", "text/css"],
    ["launch.css", "text/css"],
  ])("serves the bundled %s in the local hot webview", async (file, type) => {
    const response = await asset(file);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(type + "; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Cross-Origin-Resource-Policy")).toBe("same-origin");
    expect(await response.text()).toBe(readFileSync("src-tauri/dist/" + file, "utf8"));
  });

  it.each(["jarvis.svg", "../tauri.conf.json", "index.ts", "__proto__", "%2e%2e"])(
    "rejects assets outside the launch list (%s)",
    async file => expect((await asset(file)).status).toBe(404),
  );

  it("rejects nonlocal, cross-origin and nondevelopment requests", async () => {
    const deniedHeaders: Record<string, string>[] = [
      { host: "example.org" }, { origin: "https://example.org" }, { "sec-fetch-site": "cross-site" },
    ];
    for (const header of deniedHeaders) {
      expect((await asset("index.html", header)).status).toBe(404);
    }
    for (const key of ["LATENT_LOCAL", "LATENT_HOT"]) {
      vi.stubEnv(key, "0");
      expect((await asset("index.html")).status).toBe(404);
      vi.stubEnv(key, "1");
    }
    vi.stubEnv("NODE_ENV", "production");
    expect((await asset("index.html")).status).toBe(404);
  });
});
