import { execFile } from "node:child_process";
import { isIP } from "node:net";
import { promisify } from "node:util";
import { setGlobalProxyFromEnv } from "node:http";

export type DesktopProxy = {
  NODE_ENV: NodeJS.ProcessEnv["NODE_ENV"];
  HTTP_PROXY: string;
  HTTPS_PROXY: string;
  NO_PROXY: string;
};

// Only accept host + port from the OS. Never interpret settings as shell
// input or import proxy credentials from a workspace or URL.
export function parseDesktopProxy(settings: string): DesktopProxy | undefined {
  function read(protocol: "HTTP" | "HTTPS") {
    const field = (suffix: string) =>
      new RegExp("^\\s*" + protocol + suffix + " : (\\S+)\\s*$", "m").exec(
        settings,
      )?.[1];
    if (field("Enable") !== "1") return;
    const host = field("Proxy");
    const port = Number(field("Port"));
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return;
    if (isIP(host) === 6) return "http://[" + host + "]:" + port;
    if (/^[a-z0-9][a-z0-9.-]*$/i.test(host))
      return "http://" + host + ":" + port;
  }
  const http = read("HTTP"),
    https = read("HTTPS");
  const fallback = https ?? http;
  if (!fallback) return;
  return {
    NODE_ENV: process.env.NODE_ENV,
    HTTP_PROXY: http ?? fallback,
    HTTPS_PROXY: https ?? fallback,
    NO_PROXY: "localhost,127.0.0.1,::1,[::1]",
  };
}

// Internet Settings uses either one endpoint or a protocol-specific list.
// Never execute auto-config scripts or pass registry strings to a shell.
export function parseWindowsProxy(settings: string): DesktopProxy | undefined {
  if (!/^[ \t]*ProxyEnable[ \t]+REG_DWORD[ \t]+(?:0x0*1|1)[ \t]*\r?$/im.test(settings)) return;
  const value = /^[ \t]*ProxyServer[ \t]+REG_SZ[ \t]+([^\r\n]+)/im.exec(settings)?.[1];
  if (!value) return;
  const fields = new Map<string, string>();
  for (const part of value.split(";")) {
    const match = /^(?:(https?)\s*=\s*)?(?:http:\/\/)?(\[[\da-f:]+\]|[a-z0-9.-]+):(\d{1,5})$/i.exec(part.trim());
    if (!match) continue;
    const protocol = match[1]?.toUpperCase() ?? "HTTP";
    const host = match[2].replace(/^\[|\]$/g, "");
    if (match[2].startsWith("[") && isIP(host) !== 6) continue;
    fields.set(protocol, `${protocol}Enable : 1\n${protocol}Proxy : ${host}\n${protocol}Port : ${match[3]}`);
  }
  return parseDesktopProxy([...fields.values()].join("\n"));
}

export async function readDesktopProxy() {
  if (process.platform === "win32") {
    const root = process.env.SystemRoot;
    if (!root || !/^[a-z]:\\/i.test(root)) return;
    const { stdout } = await promisify(execFile)(
      root + "\\System32\\reg.exe",
      ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"],
      { windowsHide: true, timeout: 3000, maxBuffer: 262144 },
    );
    return parseWindowsProxy(stdout);
  }
  if (process.platform !== "darwin") return;
  const { stdout } = await promisify(execFile)(
    "/usr/sbin/scutil",
    ["--proxy"],
    { timeout: 1500, maxBuffer: 65536 },
  );
  return parseDesktopProxy(stdout);
}

type ProxyState = {
  current?: DesktopProxy;
  restore?: () => void;
  ready?: Promise<void>;
};
const shared = globalThis as typeof globalThis & { __jarvisProxy?: ProxyState };
const state = (shared.__jarvisProxy ??= {});
export function currentDesktopProxy() {
  return shared.__jarvisProxy?.current;
}

export function installDesktopProxy() {
  return (state.ready ??= (async () => {
    async function refresh() {
      const next = await readDesktopProxy();
      if (JSON.stringify(next) === JSON.stringify(state.current)) return;
      state.restore?.();
      state.restore = next ? setGlobalProxyFromEnv(next) : undefined;
      state.current = next;
    }
    // A missing registry key or an unavailable OS utility must not prevent startup.
    await refresh().catch(() => {});
    setInterval(() => {
      void refresh().catch(() => {});
    }, 15000).unref();
  })());
}
