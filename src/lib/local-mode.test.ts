import { afterEach, describe, expect, it, vi } from "vitest";
import { localMode, localRequest } from "./local-mode";

afterEach(() => vi.unstubAllEnvs());

describe("local workspace", () => {
  it("requires explicit local launch or the desktop sidecar", () => {
    vi.stubEnv("LATENT_LOCAL", undefined);
    vi.stubEnv("LATENT_RUNTIME", "desktop");
    vi.stubEnv("LATENT_SHELL_TOKEN", undefined);
    vi.stubEnv("LATENT_STANDALONE", "1");
    expect(localMode()).toBe(false);
    vi.stubEnv("LATENT_SHELL_TOKEN", "desktop-token");
    expect(localMode()).toBe(true);
    vi.stubEnv("LATENT_RUNTIME", "server");
    expect(localMode()).toBe(false);
    vi.stubEnv("LATENT_LOCAL", "1");
    expect(localMode()).toBe(true);
  });

  it.each(["localhost", "127.0.0.1:3412", "[::1]:3000"])("allows a local launch and edits on %s", (host) => {
    expect(localRequest(new Headers({ host }))).toBe(true);
    expect(localRequest(new Headers({ host, origin: "http://" + host, "sec-fetch-site": "same-origin" }))).toBe(true);
  });

  it("rejects remote hosts, foreign origins, and cross-site fetches", () => {
    const host = "127.0.0.1:3412";
    expect(localRequest(new Headers())).toBe(false);
    expect(localRequest(new Headers({ host: "localhost.example.org" }))).toBe(false);
    expect(localRequest(new Headers({ host: "192.168.0.2:3412" }))).toBe(false);
    expect(localRequest(new Headers({ host, origin: "http://127.0.0.1:3333" }))).toBe(false);
    expect(localRequest(new Headers({ host, origin: "null" }))).toBe(false);
    expect(localRequest(new Headers({ host, "sec-fetch-site": "cross-site" }))).toBe(false);
  });
});
