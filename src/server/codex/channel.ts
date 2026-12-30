import { windowsHost } from "@/lib/desktop-host";
import { codexExecutables } from "./windows";
import { currentDesktopProxy, readDesktopProxy, type DesktopProxy } from "../desktop-proxy";
import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const binaries = [
  "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
  "/Applications/Codex.app/Contents/Resources/codex",
  "/opt/homebrew/bin/codex",
  "/usr/local/bin/codex",
];

const safeEnvironment = [
  "SystemRoot", "WINDIR", "USERPROFILE", "USERNAME", "APPDATA", "LOCALAPPDATA",
  "TEMP", "TMP", "ProgramFiles", "ProgramData", "ComSpec", "PATHEXT",
  "HOME", "USER", "LOGNAME", "LANG", "TMPDIR", "PATH", "CODEX_HOME", "LC_ALL",
  "CODEX_SQLITE_HOME", "TOKIO_WORKER_THREADS", "RAYON_NUM_THREADS",
  "XDG_CONFIG_HOME", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "ALL_PROXY",
  "https_proxy", "http_proxy", "no_proxy", "all_proxy",
];

export const codexErrors = {
  missing: "Install or update Codex on this computer, then reconnect.",
  account: "Sign in to Codex with ChatGPT on this computer. API key login is unavailable here.",
  model: "This model or reasoning level is unavailable. Check Settings → AI.",
  capability: "This Codex version cannot isolate workspace tools. Update Codex and reconnect.",
  limit: "Your Codex usage limit has been reached. Check Settings → AI for the reset time.",
  disconnected: "Codex disconnected. Check your local ChatGPT session and try again.",
  timeout: "Codex took too long to respond. Try again.",
  denied: "Codex is only available to the local owner of this workspace.",
  context: "This request is too long for Codex. Select fewer sources and try again.",
  tools: "The assistant reached the tool limit for this message.",
} as const;

export class CodexError extends Error {
  readonly providerClass = true;
  constructor(readonly code: keyof typeof codexErrors) {
    super(codexErrors[code]);
    this.name = "CodexError";
  }
}

export type RpcMessage = {
  id?: number | string;
  method?: string;
  error?: unknown;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
};

export type CodexChannel = {
  alive?: () => boolean;
  cwd: string;
  write: (message: RpcMessage) => void;
  next: () => Promise<RpcMessage>;
  close: () => void;
};

export function codexAbort(signal: AbortSignal) {
  if (!signal.aborted) return;
  if (signal.reason?.name === "TimeoutError") throw new CodexError("timeout");
  throw new DOMException("Cancelled", "AbortError");
}

export async function openChannel(signal: AbortSignal): Promise<CodexChannel> {
  let binary: string | undefined;
  for (const candidate of windowsHost() ? codexExecutables(process.env, process.arch) : binaries) {
    if (await access(candidate, constants.X_OK).then(() => true, () => false)) {
      binary = candidate;
      break;
    }
  }
  if (!binary) throw new CodexError("missing");
  return openBinary(signal, binary, currentDesktopProxy() ?? await readDesktopProxy().catch(() => undefined));
}

/** The cloud worker has exactly one packaged CLI, independent of the Mac list. */
export async function openBinary(signal: AbortSignal, binary: string, proxy?: DesktopProxy): Promise<CodexChannel> {
  codexAbort(signal);
  const cwd = await mkdtemp(join(tmpdir(), "latent-codex-"));
  const cleanup = () => void rm(cwd, { recursive: true, force: true }).catch(() => undefined);
  const env: NodeJS.ProcessEnv = { NODE_ENV: process.env.NODE_ENV };
  for (const key of safeEnvironment) {
    if (process.env[key]) env[key] = process.env[key];
  }
  if (proxy) {
    for (const key of Object.keys(env)) if (/^(https?|no|all)_proxy$/i.test(key)) delete env[key];
    Object.assign(env, proxy);
  }
  const systemProxy = currentDesktopProxy();
  const child = (() => {
    try {
      return spawn(binary, ["app-server", "--stdio", "--forced-login-method", "chatgpt", "--log-dir", cwd],
        { cwd, env, stdio: ["pipe", "pipe", "ignore"], shell: false, windowsHide: true });
    } catch {
      cleanup();
      throw new CodexError("missing");
    }
  })();
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const reader = lines[Symbol.asyncIterator]();
  let closing = false;
  let killTimer: NodeJS.Timeout | undefined;
  function close() {
    if (closing) return;
    closing = true;
    signal.removeEventListener("abort", abort);
    lines.close();
    child.stdin.end();
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), 1500);
      killTimer.unref();
    }
  }
  const pending = new Set<() => void>();
  function abort() {
    // Wake the blocked reader first. The transport sends turn/interrupt in its
    // finally block before releasing this one process.
    for (const reject of pending) reject();
  }
  child.once("error", close);
  child.stdin.on("error", close);
  child.stdout.on("error", close);
  child.once("close", () => {
    closing = true;
    clearTimeout(killTimer);
    signal.removeEventListener("abort", abort);
    lines.close();
    cleanup();
  });
  signal.addEventListener("abort", abort, { once: true });
  return {
    cwd,
    alive: () => !closing && child.exitCode === null && child.signalCode === null &&
      currentDesktopProxy() === systemProxy,
    write(message) {
      if (closing || !child.stdin.writable) throw new CodexError("disconnected");
      child.stdin.write(JSON.stringify(message) + "\n");
    },
    async next() {
      codexAbort(signal);
      let wake!: () => void;
      const aborted = new Promise<never>((_, reject) => {
        wake = () => reject(new CodexError("disconnected"));
      });
      pending.add(wake);
      try {
        const { value, done } = await Promise.race([reader.next(), aborted]);
        codexAbort(signal);
        if (done || !value || value.length > 8_000_000) throw new CodexError("disconnected");
        const message = JSON.parse(value);
        if (!message || typeof message !== "object") throw new CodexError("disconnected");
        return message as RpcMessage;
      } catch {
        codexAbort(signal);
        throw new CodexError("disconnected");
      } finally {
        pending.delete(wake);
      }
    },
    close,
  };
}
