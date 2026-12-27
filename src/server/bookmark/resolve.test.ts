import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveOutboundTarget } from "@/lib/feed-guard";
import { previewResolver } from "./resolve";

const dns = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ lookup: dns }));
const http = vi.fn();
const fake = { address: "198.18.2.3" };
const host = "www.example.org";
const url = "https://" + host + "/a/secret?note=private#fragment";
const answer = (...ips: string[]) =>
  Response.json({
    Status: 0,
    TC: false,
    Answer: ips.map((data) => ({ type: 1, data })),
  });

beforeEach(() => {
  vi.stubEnv("LATENT_BOOKMARK_DNS_FALLBACK", "1");
  dns.mockReset().mockResolvedValue([fake]);
  vi.stubGlobal("fetch", http.mockReset());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("bookmark DNS", () => {
  it("resolves only a synthetic desktop answer, once per host, with no path or query", async () => {
    http.mockResolvedValueOnce(answer("93.184.216.34"));
    const resolve = previewResolver(new AbortController().signal, true);
    const [page, picture] = await Promise.all([
      resolveOutboundTarget(url, { resolve }),
      resolveOutboundTarget("https://" + host + "/logo.png", { resolve }),
    ]);
    expect(page).toMatchObject({ blocked: false, address: "93.184.216.34" });
    expect(picture).toEqual(page);
    expect(dns).toHaveBeenCalledOnce();
    expect(http).toHaveBeenCalledOnce();
    expect(String(http.mock.calls[0][0])).toBe(
      "https://dns.alidns.com/resolve?name=www.example.org&type=A",
    );
    expect(http.mock.calls[0][1]).toMatchObject({ redirect: "error", credentials: "omit" });
  });
  it("leaves the ordinary public DNS, server mode and opt-out paths alone", async () => {
    const first = () => new AbortController().signal;
    dns.mockResolvedValueOnce([{ address: "93.184.216.34" }]);
    await expect(previewResolver(first(), true)(host)).resolves.toEqual(["93.184.216.34"]);
    await expect(previewResolver(first())(host)).resolves.toEqual([fake.address]);
    vi.stubEnv("LATENT_BOOKMARK_DNS_FALLBACK", "0");
    await expect(previewResolver(first(), true)(host)).resolves.toEqual([fake.address]);
    expect(http).not.toHaveBeenCalled();
  });
  it("never retries a mixed answer, a literal, a local name or a failed lookup", async () => {
    dns.mockResolvedValueOnce([fake, { address: "10.0.1.1" }]).mockRejectedValueOnce(new Error());
    const resolve = previewResolver(new AbortController().signal, true);
    for (const name of [
      "mixed.org",
      "missing.org",
      "localhost",
      "intranet",
      "site.lan",
      "device.local",
      "198.18.2.3",
      "test.internal",
    ]) {
      const target = await resolveOutboundTarget("https://" + name, { resolve });
      expect(target.blocked, name).toBe(true);
    }
    expect(http).not.toHaveBeenCalled();
  });
  it("checks every fallback address against the same guard before a connection", async () => {
    const answers = [
      answer("93.184.216.34", "127.0.0.1"),
      answer("169.254.169.254"),
      answer("198.18.9.2"),
      answer("invalid"),
      answer(),
      new Response("invalid"),
    ];
    for (const data of answers) {
      http.mockResolvedValueOnce(data);
      const resolve = previewResolver(new AbortController().signal, true);
      expect((await resolveOutboundTarget(url, { resolve })).blocked).toBe(true);
    }
  });
});
