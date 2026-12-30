import { createServer, setGlobalProxyFromEnv } from "node:http";
import { once } from "node:events";
import { expect, it, vi } from "vitest";
import { parseDesktopProxy, parseWindowsProxy } from "./desktop-proxy";
import { fetchPinnedTarget } from "@/lib/feed-guard";

it("recognizes enabled system settings and rejects malformed proxy hosts", () => {
  const settings = "HTTPSEnable : 1\nHTTPSProxy : 127.0.0.1\nHTTPSPort : 8080";
  expect(parseDesktopProxy(settings)).toMatchObject({
    HTTP_PROXY: "http://127.0.0.1:8080",
    HTTPS_PROXY: "http://127.0.0.1:8080",
  });
  for (const other of [
    settings.replace("127.0.0.1", "invalid@host"),
    settings.replace("8080", "99999"),
    settings.replace("Enable : 1", "Enable : 0"),
  ])
    expect(parseDesktopProxy(other)).toBeUndefined();
});

it("routes HTTP, HTTPS and pinned lookups through the proxy while leaving loopback local", async () => {
  const visits: string[] = [];
  const proxy = createServer((req, res) => {
    visits.push(req.url + " " + req.headers.host);
    res.end("proxied");
  });
  proxy.on("connect", (req, socket) => {
    visits.push("CONNECT " + req.url);
    if (req.url === "192.0.2.1:80") {
      socket.once("data", (data) => {
        const expected = /Host: protected\.invalid/i.test(data.toString());
        socket.end(
          "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n" +
            (expected ? "ok" : "no"),
        );
      });
      socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
      return;
    }
    socket.end(
      "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
    );
  });
  const local = createServer((_, res) => res.end("direct"));
  for (const server of [proxy, local]) {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
  }
  const port = (server: typeof proxy) =>
    (server.address() as { port: number }).port;
  const current = parseDesktopProxy(
    "HTTPSEnable : 1\nHTTPSProxy : 127.0.0.1\nHTTPSPort : " + port(proxy),
  )!;
  vi.stubGlobal("__jarvisProxy", { current });
  const restore = setGlobalProxyFromEnv(current);
  try {
    expect(await (await fetch("http://127.0.0.1:" + port(local))).text()).toBe(
      "direct",
    );
    await fetch("http://ordinary.invalid/").catch(() => {});
    await fetch("https://ordinary.invalid/").catch(() => {});
    await fetchPinnedTarget(
      "https://protected.invalid/",
      {},
      "192.0.2.1",
    ).catch(() => {});
    expect(
      await (
        await fetchPinnedTarget("http://protected.invalid/", {}, "192.0.2.1")
      ).text(),
    ).toBe("ok");
    expect(visits).toEqual([
      "CONNECT ordinary.invalid:80",
      "CONNECT ordinary.invalid:443",
      "CONNECT 192.0.2.1:443",
      "CONNECT 192.0.2.1:80",
    ]);
  } finally {
    restore();
    vi.unstubAllGlobals();
    for (const server of [proxy, local]) {
      server.closeAllConnections();
      server.close();
    }
  }
});

it("reads manual Windows proxies without credentials, PAC or shell input", () => {
  const parse = (value: string, enabled = "0x1") =>
    parseWindowsProxy(`  ProxyEnable    REG_DWORD    ${enabled}\r\n    ProxyServer    REG_SZ    ${value}\r\n`);
  expect(parse("127.0.0.1:7890")).toMatchObject({
    HTTP_PROXY: "http://127.0.0.1:7890", HTTPS_PROXY: "http://127.0.0.1:7890",
    NO_PROXY: "localhost,127.0.0.1,::1,[::1]",
  });
  expect(parse("http=proxy.test:80;https=[::1]:9000;socks=localhost:9090")).toMatchObject({
    HTTP_PROXY: "http://proxy.test:80", HTTPS_PROXY: "http://[::1]:9000",
  });
  expect(parse("localhost:123", "0x0")).toBeUndefined();
  for (const bad of ["user@proxy:80", "https://test/pac", "host:65536", "socks=x:90", "foo&bar:123"])
    expect(parse(bad)).toBeUndefined();
});
