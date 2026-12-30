import { windowsHost } from "@/lib/desktop-host";
import { windowsTransport } from "../windows";
import { promisify } from "node:util";
import { execFile, spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { CODEX_EFFORTS, CODEX_LIGHT, type CodexStatus } from "@/lib/codex-model";
import { MAX_PROGRESS_TEXT } from "@/lib/agent-progress";
import { webSource } from "@/lib/web-sources";
import { codexAbort, codexErrors, CodexError } from "../channel";
import type { CodexRequest } from "../session";
import { pipe, protocol, type Pipe } from "./wire";

const failures = {
  direct: "无法直连云端。请检查 Wi-Fi 或以太网连接。",
  setup: "Cloud Agent is not configured on this computer. Check the Jarvis SSH host.",
  busy: "云端正在运行其他任务或可用资源不足，请稍后重试。",
  account: "云 Agent 需要独立登录。请运行当前系统的云 Agent 登录脚本完成 ChatGPT 授权。",
  capability: "Cloud Agent is incompatible. Check the isolated worker and Codex versions.",
  disconnected: "云 Agent 连接中断。请检查 SSH 和云端服务，本次未在本机重试。",
  model: codexErrors.model,
  limit: codexErrors.limit,
  timeout: codexErrors.timeout,
  context: codexErrors.context,
  tools: codexErrors.tools,
} as const;
export class CloudError extends Error {
  readonly providerClass = true;
  constructor(code: unknown) {
    super(typeof code === "string" && Object.hasOwn(failures, code)
      ? failures[code as keyof typeof failures] : failures.disconnected);
  }
}
function safeFailure(error: unknown, signal: AbortSignal): never {
  codexAbort(signal);
  if (error instanceof CloudError || error instanceof CodexError) throw error;
  throw new CloudError("disconnected");
}

// No destination, SSH options, command, environment or credential can come
// from a workspace, synced preference, browser, tool argument or model.
export function physicalInterface(routes: string) {
  const nic = routes.match(/^default\s+\S+\s+\S+\s+(en\d+)\b/m)?.[1];
  if (!nic) throw new CloudError("direct");
  return nic;
}

export function sshArgs(host: string, nic: string) {
  if (!/^en\d+$/.test(nic)) throw new CloudError("direct");
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,62}$/.test(host)) throw new CloudError("setup");
  // nc opens a direct socket bound to this interface. Disable multiplexing
  // so a pre-existing tunnel or ControlMaster cannot override the route.
  return ["-4", "-T", "-S", "none", "-o", "ControlMaster=no",
    "-o", `ProxyCommand=/usr/bin/nc -4 -b ${nic} -G 12 %h %p`, "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes",
    "-o", "ClearAllForwardings=yes", "-o", "ForwardAgent=no", "-o", "ForwardX11=no",
    "-o", "PermitLocalCommand=no", "-o", "StrictHostKeyChecking=yes", "-o", "UpdateHostKeys=no",
    "-o", "ConnectTimeout=16", "-o", "ServerAliveInterval=8", "-o", "ServerAliveCountMax=2",
    host, "/opt/jarvis-agent/launch run"];
}

export type Connection = Pipe & { close(): void; disconnected: AbortSignal };
async function connect(signal: AbortSignal): Promise<Connection> {
  const home = homedir();
  const alias = await readFile(join(home, ".config/jarvis-cloud/host"), "utf8")
    .catch(() => { throw new CloudError("setup"); });
  const host = alias.trim();
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,62}$/.test(host)) throw new CloudError("setup");
  const transport = windowsHost()
    ? await windowsTransport(host, home, signal).catch((error) => {
        throw new CloudError(error?.message === "setup" || error?.code === "ENOENT" ? "setup" : "direct");
      })
    : await promisify(execFile)("/usr/sbin/netstat", ["-rn", "-f", "inet"], {
        signal, timeout: 3000, maxBuffer: 4 * 1024 * 1024,
      }).then(({ stdout }) => ({
        exe: "/usr/bin/ssh", args: sshArgs(host, physicalInterface(stdout)),
        env: { NODE_ENV: process.env.NODE_ENV, HOME: home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LANG: "en_US.UTF-8",
          ...(process.env.SSH_AUTH_SOCK ? { SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK } : {}) },
      }), () => { throw new CloudError("direct"); });
  codexAbort(signal);
  const child = spawn(transport.exe, transport.args, {
    shell: false, stdio: ["pipe", "pipe", "ignore"], windowsHide: true, env: transport.env,
  });
  const lost = new AbortController();
  const peer = pipe(child.stdout, child.stdin);
  let closed = false;
  let kill: NodeJS.Timeout | undefined;
  function close() {
    if (closed) return;
    closed = true;
    signal.removeEventListener("abort", close);
    child.stdin.end();
    child.stdout.destroy();
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      kill = setTimeout(() => child.kill("SIGKILL"), 1500);
      kill.unref();
    }
  }
  const fail = () => { lost.abort(); close(); };
  child.on("error", fail);
  child.stdin.on("error", fail);
  child.stdout.on("error", fail);
  child.stdout.once("end", () => lost.abort());
  child.once("close", () => {
    clearTimeout(kill);
    lost.abort();
    signal.removeEventListener("abort", close);
  });
  signal.addEventListener("abort", close, { once: true });
  if (signal.aborted) close();
  return { ...peer, close, disconnected: lost.signal };
}

type Standby = {
  workspace: string;
  stop: AbortController;
  timer: NodeJS.Timeout;
  peer: Promise<Connection | null>;
};
// Next may bundle the status and chat routes separately. This process-local
// slot holds one EMPTY, single-use worker, never a prompt, tool or account.
const desktop = globalThis as typeof globalThis & { jarvisCloudStandby?: Standby };
export function releaseCloud(workspace: string) {
  const slot = desktop.jarvisCloudStandby;
  if (slot?.workspace !== workspace) return;
  delete desktop.jarvisCloudStandby;
  clearTimeout(slot.timer);
  slot.stop.abort();
}

export function prepareCloud(workspace: string, open = connect) {
  if (desktop.jarvisCloudStandby) return;
  const stop = new AbortController();
  const timer = setTimeout(() => releaseCloud(workspace), 55_000);
  timer.unref();
  const peer = open(stop.signal).catch(() => null);
  const slot = { workspace, stop, timer, peer };
  desktop.jarvisCloudStandby = slot;
  void peer.then(connection => {
    function drop() {
      if (desktop.jarvisCloudStandby === slot) releaseCloud(workspace);
    }
    if (!connection || connection.disconnected.aborted) drop();
    else connection.disconnected.addEventListener("abort", drop, { once: true });
  });
}

export function forWorkspace(workspace: string, open = connect) {
  return async (signal: AbortSignal): Promise<Connection> => {
    const slot = desktop.jarvisCloudStandby;
    if (!slot || slot.workspace !== workspace) return open(signal);
    delete desktop.jarvisCloudStandby;
    clearTimeout(slot.timer);
    const cancel = () => slot.stop.abort();
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
    const peer = await slot.peer;
    codexAbort(signal);
    // Reconnect only an unused, expired socket. No requests have been sent.
    if (!peer || peer.disconnected.aborted) {
      signal.removeEventListener("abort", cancel);
      return open(signal);
    }
    return { ...peer, close() {
      signal.removeEventListener("abort", cancel);
      peer.close();
    } };
  };
}

export function workspaceStream(workspace: string) {
  return (request: CodexRequest) => cloudStream(request, forWorkspace(workspace));
}

const count = z.number().int().nonnegative().safe();
const status = z.object({
  available: z.boolean(),
  models: z.array(z.object({
    id: z.string().regex(/^[\w.-]{1,100}$/), label: z.string().max(180),
    efforts: z.array(z.enum(CODEX_EFFORTS)).min(1),
  })).min(1).max(500),
  windows: z.array(z.object({
    usedPercent: count.max(100), resetsAt: count.nullable(), windowDurationMins: count.nullable(),
  })).max(2),
  resetCredits: z.object({ count, firstExpiry: count.nullable() }).optional(),
});
const progress = z.object({
  kind: z.enum(["summary", "update"]), id: z.string().max(130),
  text: z.string().max(MAX_PROGRESS_TEXT), replace: z.boolean().optional(),
});
const hits = z.array(z.object({
  url: z.string().max(2048), title: z.string().max(180), snippet: z.string().max(680),
})).min(1).max(6);

async function receive(peer: Pipe) {
  const frame = await peer.read();
  if (frame.type === "error") throw new CloudError(frame.code);
  return frame;
}
async function ready(peer: Pipe, starting?: () => void, checking?: () => void) {
  let hello = await receive(peer);
  if (hello.type === "starting") {
    starting?.();
    hello = await receive(peer);
  }
  if (hello.type === "checking") {
    checking?.();
    hello = await receive(peer);
  }
  if (hello.type !== "ready" || hello.protocol !== protocol) throw new CloudError("capability");
}

export async function inspectCloud(open = connect, caller?: AbortSignal): Promise<CodexStatus> {
  const timeout = AbortSignal.timeout(95_000);
  const signal = caller ? AbortSignal.any([caller, timeout]) : timeout;
  let peer: Connection | undefined;
  try {
    peer = await open(signal);
    await ready(peer);
    peer.send({ type: "inspect" });
    const frame = await receive(peer);
    if (frame.type !== "status") throw new CloudError("capability");
    return status.parse(frame.status);
  } catch (error) {
    return safeFailure(error, signal);
  } finally {
    peer?.close();
  }
}

async function* exchange(peer: Connection, request: CodexRequest, signal: AbortSignal) {
  const zh = /[一-鿿]/u.test(request.input);
  const phase = (text: string) => request.onProgress?.({
    id: "jarvis-cloud", kind: "update", replace: true, text,
  });
  await ready(peer,
    () => phase(zh ? "已连接服务器，正在启动云 Agent…" : "Connected. Starting Cloud Agent…"),
    () => phase(zh ? "正在检查云端 Codex 模型和额度…" : "Checking cloud models and usage…"),
  );
  codexAbort(signal);
  phase(zh ? "云 Agent 已就绪，正在提交任务…" : "Cloud Agent ready. Sending request…");
  codexAbort(signal);
  const { model, system, input, tools, effort = CODEX_LIGHT } = request;
  peer.send({ type: "start", model, system, input, effort, definitions: tools?.definitions, progress: !!request.onProgress });
  const toolSignal = AbortSignal.any([signal, peer.disconnected]);
  let accepted = false;
  let calls = 0;
  let size = 0;
  for (;;) {
    const frame = await receive(peer);
    codexAbort(signal);
    if (frame.type === "accepted" && !accepted) {
      accepted = true;
      request.onAccepted?.();
      continue;
    }
    if (!accepted) throw new CloudError("capability");
    switch (frame.type) {
      case "progress":
        request.onProgress?.(progress.parse(frame.event));
        break;
      case "usage":
        request.onUsage?.(count.parse(frame.input), count.parse(frame.output));
        break;
      case "text":
        if (typeof frame.delta !== "string" || (size += frame.delta.length) > 4_000_000)
          throw new CloudError("capability");
        yield frame.delta;
        break;
      case "tool": {
        const { name, id } = frame;
        if (!tools || typeof name !== "string" || !tools.definitions.some(t => t.name === name) ||
            ++calls > 40 || id !== calls) throw new CloudError("capability");
        toolSignal.throwIfAborted();
        if (tools.web) {
          tools.web.remoteLookup = async query => {
            if (name !== "search_web") throw new CloudError("capability");
            peer.send({ type: "lookup", query, id });
            const result = await receive(peer);
            if (result.type !== "hits" || result.id !== id) throw new CloudError("capability");
            return hits.parse(result.hits).map(hit => {
              const source = webSource(hit);
              if (!source) throw new CloudError("capability");
              return { ...source, snippet: hit.snippet };
            });
          };
        }
        const result = await tools.call(name, frame.args, toolSignal);
        toolSignal.throwIfAborted();
        peer.send({ type: "reply", id, result });
        break;
      }
      case "done":
        if (!size) throw new CloudError("disconnected");
        return;
      default:
        throw new CloudError("capability");
    }
  }
}

/** The Linux worker owns the entire Codex session. No raw RPC, account
 * information or reasoning is relayed. Only the local MCP adapter can grant
 * access to a page or apply a journalled edit. Never replay a failed call. */
export async function* cloudStream(request: CodexRequest, open = connect) {
  const timeout = AbortSignal.timeout(request.tools ? 260_000 : 140_000);
  const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
  let peer: Connection | undefined;
  try {
    codexAbort(signal);
    peer = await open(signal);
    yield* exchange(peer, request, signal);
  } catch (error) {
    return safeFailure(error, signal);
  } finally {
    peer?.close();
  }
}
