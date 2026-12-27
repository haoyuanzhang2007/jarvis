import { afterEach, describe, expect, it, vi } from "vitest";
import { agentSources } from "@/lib/agent-sources";
import { webSources } from "@/lib/web-sources";
import { WebSearch } from "./web-search";

const xml = () => new Response(
  "<rss><channel><item><title>Example &amp; guide</title>" +
    "<link>https://www.iana.org/help/example-domains?utm_source=test</link>" +
    "<description>Example domains.</description></item></channel></rss>",
  { headers: { "content-type": "text/xml; charset=utf-8" } },
);
const signal = new AbortController().signal;

afterEach(() => vi.unstubAllGlobals());

describe("per-turn public web searches", () => {
  it("does not change the meaning of older local sources or accept a truthy string", () => {
    const local = { workspace: false, followPage: true, files: false };
    expect(agentSources(local)).toEqual(local);
    expect(agentSources({ ...local, web: false })?.web).toBeFalsy();
    expect(agentSources({ ...local, web: true })?.web).toBe(true);
    expect(agentSources({ ...local, web: "true" })).toBeNull();
    expect(agentSources({ ...local, web: null })).toBeNull();
  });

  it("sends only a query to a fixed host and retains attribution without the snippet", async () => {
    const fetcher = vi.fn().mockImplementation(xml);
    vi.stubGlobal("fetch", fetcher);
    const web = new WebSearch();
    const results = await web.search("  example   domain site:iana.org ", signal);
    expect(results).toEqual([{ title: "Example & guide", url: "https://www.iana.org/help/example-domains", snippet: "Example domains." }]);
    expect(web.results).toEqual([{ title: "Example & guide", url: "https://www.iana.org/help/example-domains" }]);
    expect(fetcher).toHaveBeenCalledWith("https://www.bing.com/search?format=rss&q=example%20domain%20site%3Aiana.org", expect.objectContaining({
      credentials: "omit", redirect: "error", cache: "no-store",
    }));
    await web.search("example domain site:iana.org", signal);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(new WebSearch().results).toEqual([]);
  });

  it("accepts an HTML fallback without executing links, including ads or following redirects", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockResolvedValueOnce(new Response(
        '<div class="result result--ad"><a class="result__a" href="https://ads.example.org">Ad</a><p class="result__snippet">Not a source</p></div>' +
        '<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.iana.org%2F">IANA</a><div class="result__snippet">公共<b>信息</b><script>do not read</script></div></div>',
        { headers: { "content-type": "text/html" } },
      ));
    vi.stubGlobal("fetch", fetcher);
    const web = new WebSearch();
    await expect(web.search("域名资料", signal)).resolves.toEqual([{ title: "IANA", url: "https://www.iana.org/", snippet: "公共信息" }]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1][0]).toBe("https://html.duckduckgo.com/html/?q=" + encodeURIComponent("域名资料"));
  });

  it("rejects private input and stops on cancellation before a fallback", async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(async () => { controller.abort(); throw new Error("private details"); });
    vi.stubGlobal("fetch", fetcher);
    const web = new WebSearch();
    for (const input of ["name@example.org", "/Users/you/personal", "12345678901", "x\ny", "https://example.com", "192.168.1.1", "password secret"]) {
      await expect(web.search(input, signal)).rejects.toThrow("public topic");
    }
    expect(fetcher).not.toHaveBeenCalled();
    await expect(web.search("weather", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("limits unsuccessful searches and never fabricates sources", async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error("detailed internal error"));
    vi.stubGlobal("fetch", fetcher);
    const web = new WebSearch();
    for (let i = 0; i < 3; i++) {
      await expect(web.search("query " + i, signal)).rejects.toThrow("no usable results");
    }
    await expect(web.search("query 4", signal)).rejects.toThrow("limit reached");
    expect(fetcher).toHaveBeenCalledTimes(6);
    expect(web.results).toEqual([]);
  });

  it("checks untrusted source metadata again on display and deduplicates links", () => {
    expect(webSources(
      ["data:text/html,abc", "javascript:alert(1)", "file:///tmp/file", "https://user:secret@test.com/", "http://127.0.0.1/",
        "http://[::1]/", "https://router.local/", "https://site.example/?token=x", "https://www.iana.org/", "https://www.iana.org/?utm_source=abc"]
        .map(url => ({ url, title: "IANA" })),
    )).toEqual([{ url: "https://www.iana.org/", title: "IANA" }]);
  });
});
