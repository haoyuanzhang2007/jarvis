import { createHash } from "node:crypto";
import {
  CODEX_DEFAULT_MODEL, CODEX_LIGHT, CODEX_EFFORTS, codexModelLabel, type CodexEffort,
  type CodexModel, type CodexStatus, type CodexWindow,
} from "@/lib/codex-model";
import { MAX_PROGRESS_PARTS, MAX_PROGRESS_TEXT } from "@/lib/agent-progress";
import { codexAbort, CodexError, openChannel, type CodexChannel, type RpcMessage } from "./channel";

export type ToolDefinition = {
  name: string;
  description: string;
  inputSchema: unknown;
};
// Image data can only originate from a scoped MCP reader. Never pass a
// model-provided file path or an external URL to the app server.
export type ToolImage = { mimeType: "image/jpeg" | "image/png"; data: string };
export type ToolReply = { success: boolean; text: string; image?: ToolImage };
export type CodexTools = {
  definitions: ToolDefinition[];
  web?: import("../agent/web-search").WebSearch;
  call: (name: string, args: unknown, signal: AbortSignal) => Promise<ToolReply>;
};
export type ChatContinuity = {
  key: string;
  previous: string | null;
  next: string;
  scope: string;
  frame: { open: string; close: string };
  input: string;
};
export type CodexRequest = {
  continuity?: ChatContinuity;
  model: string;
  effort?:CodexEffort;
  onStage?: (stage: import("@/lib/agent-progress").LocalStage) => void;
  onAccepted?:()=>void;
  onProgress?:(event:import("@/lib/agent-progress").ProgressText)=>void;
  system: string;
  input: string;
  signal?: AbortSignal;
  tools?: CodexTools;
  onUsage?: (input: number, output: number) => void;
};

type Json = Record<string, unknown>;
function obj(value: unknown): Json {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
}
function number(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : null;
}
function list(value: unknown) {
  return Array.isArray(value) ? value.map(obj) : [];
}
function usageWindow(raw: unknown): CodexWindow[] {
  const w = obj(raw);
  const used = number(w.usedPercent);
  if (used === null) return [];
  return [{ usedPercent: Math.min(100, used), windowDurationMins: number(w.windowDurationMins), resetsAt: number(w.resetsAt) }];
}
// Only publish the aggregate count and the next expiry. An account, grant
// id, balance, or raw server message never belongs in a workspace response.
function remainingResets(raw: unknown): CodexStatus["resetCredits"] {
  const grants = obj(raw);
  const count = grants.availableCount;
  if (typeof count !== "number" || !Number.isSafeInteger(count) || count <= 0)
    return;
  let firstExpiry: number | null = null;
  for (const credit of list(grants.credits)) {
    if (credit.status !== "available" || credit.resetType !== "codexRateLimits") continue;
    const expires = number(credit.expiresAt);
    if (!expires || expires <= Date.now() / 1000 || expires > 253402300799) continue;
    if (firstExpiry === null || expires < firstExpiry) firstExpiry = expires;
  }
  return { count, firstExpiry };
}

function classify(error: unknown): CodexError {
  switch (obj(error).codexErrorInfo) {
    case "usageLimitExceeded":
    case "rateLimitExceeded":
    case "sessionBudgetExceeded": return new CodexError("limit");
    case "modelNotFound": return new CodexError("model");
    case "unauthorized": return new CodexError("account");
    case "contextWindowExceeded": return new CodexError("context");
    default: return new CodexError("disconnected");
  }
}

function modelPage(cursor?: string) {
  return { modelProvider: "openai", includeHidden: false, limit: 100, cursor };
}

export class CodexSession {
  private account = "";
  get reusable() {
    return !!this.account && this.completed && !this.signal.aborted && this.peer.alive?.() !== false;
  }
  private initialized = false;
  private prepared?: { status: CodexStatus; at: number };
  private sequence = 0;
  private queued: RpcMessage[] = [];
  private threadId = "";
  private turnId = "";
  private completed = false;
  constructor(private peer: CodexChannel, private signal: AbortSignal) {}

  private async receive(): Promise<RpcMessage> {
    const message = await this.peer.next();
    codexAbort(this.signal);
    if (message.method === "account/updated" && message.params?.authMode !== "chatgpt") {
      throw new CodexError("account");
    }
    // An unknown server request can never grant access to a built-in tool.
    if (message.id != null && message.method && message.method !== "item/tool/call") {
      throw new CodexError("capability");
    }
    return message;
  }

  private async rpc(method: string, params: Json, failure: CodexError["code"] = "disconnected") {
    const id = ++this.sequence;
    codexAbort(this.signal);
    this.peer.write({ id, method, params });
    for (;;) {
      const response = await this.receive();
      if (!response.method && id === response.id) {
        if (response.error || !response.result) throw new CodexError(failure);
        return response.result;
      }
      if (method === "turn/start" && this.queued.length < 256) this.queued.push(response);
      else if (response.method === "item/tool/call") throw new CodexError("capability");
    }
  }

  /** The two account checks can each require a network round trip. Issue
   * metadata reads together, with a single consumer of the stdio queue.
   * No instructions, tools or user data are sent until every check passes.
   * Do not share account or quota results between turns. */
  private async profile() {
    const checks = [
      { method: "account/read", params: { refreshToken: false }, failure: "account" },
      { method: "model/list", params: modelPage(), failure: "model" },
      { method: "account/rateLimits/read", params: {}, failure: "disconnected" },
    ] as const;
    const pending = new Map<number, (typeof checks)[number]>();
    for (const check of checks) {
      codexAbort(this.signal);
      const id = ++this.sequence;
      pending.set(id, check);
      this.peer.write({ id, method: check.method, params: check.params });
    }
    const results = new Map<string, Json>();
    while (pending.size) {
      const response = await this.receive();
      if (response.id == null) continue;
      if (response.method) throw new CodexError("capability");
      const id = response.id;
      if (typeof id !== "number") throw new CodexError("disconnected");
      const check = pending.get(id);
      if (!check) throw new CodexError("disconnected");
      if (response.error || !response.result) throw new CodexError(check.failure);
      if (check.method === "account/read" && obj(response.result.account).type !== "chatgpt")
        throw new CodexError("account");
      results.set(check.method, response.result);
      pending.delete(id);
    }
    const info = results.get("account/rateLimits/read")!;
    const email = obj(results.get("account/read")?.account).email;
    const account = email || info.accountId ? digest([email, info.accountId]) : "";
    if (this.threadId && (!account || account !== this.account)) throw new CodexError("account");
    this.account = account;
    return { first: results.get("model/list")!, info };
  }

  private async initialize() {
    if (this.initialized) return;
    await this.rpc("initialize", {
      clientInfo: { name: "jarvis_desktop", title: "Jarvis", version: "1.0.0" },
      capabilities: { experimentalApi: true },
    }, "capability");
    this.peer.write({ method: "initialized", params: {} });
    this.initialized = true;
  }

  async inspect(): Promise<CodexStatus> {
    await this.initialize();
    const { first, info } = await this.profile();

    const models: CodexModel[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
      const result = page === 0 ? first : await this.rpc("model/list", modelPage(cursor), "model");
      for (const entry of list(result.data)) {
        if (entry.hidden || typeof entry.model !== "string" || !/^[\w.-]{1,100}$/.test(entry.model)) continue;
        const efforts=CODEX_EFFORTS.filter(level=>list(entry.supportedReasoningEfforts).some(e=>e.reasoningEffort===level));
        if(!efforts.length||models.some(m=>m.id===entry.model))continue;
        models.push({ id: entry.model, label: codexModelLabel(entry.model,efforts.includes(CODEX_LIGHT)?CODEX_LIGHT:efforts[0]), efforts });
      }
      if (typeof result.nextCursor !== "string" || !result.nextCursor) break;
      cursor = result.nextCursor;
    }
    if (!models.length) throw new CodexError("model");
    const limits = obj(obj(info.rateLimitsByLimitId).codex ?? info.rateLimits);
    const resetCredits = remainingResets(info.rateLimitResetCredits);
    return {
      models,
      available: info.ordinaryUsageAllowed !== false && !limits.spendControlReached && !limits.rateLimitReachedType,
      windows: [...usageWindow(limits.primary), ...usageWindow(limits.secondary)],
      ...(resetCredits ? { resetCredits } : {}),
    };
  }

  async start(model: string, system: string, definitions: ToolDefinition[] = [],effort:CodexEffort=CODEX_LIGHT) {
    const result = await this.rpc("thread/start", {
      cwd: this.peer.cwd, model, modelProvider: "openai", allowProviderModelFallback: false,
      sandbox: "read-only", approvalPolicy: "never", ephemeral: true, environments: [],
      isolatedDynamicTools: true,
      dynamicTools: definitions.map(({ name, description, inputSchema }) => ({ type: "function", name, description, inputSchema })),
      baseInstructions: "You assist a user inside Jarvis. The host controls access to all data. Use only the tools explicitly supplied by Jarvis.",
      developerInstructions: system || "Respond directly to the user.",
      config: { web_search: "disabled", model_reasoning_effort: effort },
    }, "capability");
    if (result.model !== model || result.reasoningEffort !== effort) throw new CodexError("model");
    const thread = obj(result.thread);
    if (result.isolatedDynamicTools !== true || thread.ephemeral !== true ||
        result.modelProvider !== "openai" || obj(result.sandbox).type !== "readOnly" ||
        !Array.isArray(result.instructionSources) || result.instructionSources.length > 0 ||
        typeof thread.id !== "string" || !thread.id) throw new CodexError("capability");
    this.threadId = thread.id;
  }

  async *generate(request: CodexRequest) {
    const response = await this.rpc("turn/start", {
      threadId: this.threadId, model: request.model, effort: request.effort??CODEX_LIGHT,
      ...(request.onProgress ? { summary: "detailed" } : {}),
      input: [{ type: "text", text: request.input, text_elements: [] }],
    });
    const turnId = obj(response.turn).id;
    if (typeof turnId !== "string" || !turnId) throw new CodexError("disconnected");
    this.turnId = turnId;
    request.onAccepted?.();
    request.onStage?.({ phase: "accepted" });
    let retries = 0;
    // Only public, display-oriented events have a path to the UI. Ignore
    // internal reasoning, raw message content and provider diagnostics.
    // Limits match the UI and the saved transcript. Count a final correction
    // against its own part, without charging twice for the streaming deltas.
    const parts = new Map<string, string>();
    let remaining = MAX_PROGRESS_PARTS * MAX_PROGRESS_TEXT * 2;
    const progress = (kind: "summary" | "update", id: unknown, index: unknown, text: unknown, replace = false) => {
      if (!request.onProgress || typeof text !== "string" || !text || typeof id !== "string") return;
      const partId = id.slice(0, 100) + "-" + (typeof index === "number" ? index : 0);
      const key = kind + "/" + partId;
      const previous = parts.get(key) ?? "";
      if (!remaining || (!previous && parts.size >= MAX_PROGRESS_PARTS)) return;
      const delta = text.slice(0, Math.min(remaining, MAX_PROGRESS_TEXT - (replace ? 0 : previous.length)));
      const next = replace ? delta : previous + delta;
      if (!delta || previous === next) return;
      remaining -= delta.length;
      parts.set(key, next);
      request.onProgress({ kind, id: partId, text: delta, ...(replace ? { replace } : {}) });
    };
    const summary = (item: Json) => {
      if (item.type !== "reasoning" || !Array.isArray(item.summary)) return;
      for (const [index, text] of item.summary.entries()) progress("summary", item.id, index, text, true);
    };
    const commentary = new Set<unknown>();
    const streamed = new Set<unknown>();
    const called = new Set<string>();
    let hasAnswer = false;
    for (;;) {
      codexAbort(this.signal);
      const message = this.queued.shift() ?? await this.receive();
      const params = message.params ?? {};
      if (params.threadId !== this.threadId || (params.turnId && params.turnId !== turnId)) {
        if (message.id != null && message.method) throw new CodexError("capability");
        continue;
      }
      const item = obj(params.item);
      // Only a matching turn can report retries. The CLI owns reconnection:
      // never replay an edit or forward raw network diagnostics.
      if (message.method === "error" && params.turnId === turnId && params.willRetry === true) {
        request.onStage?.({ phase: "retrying", attempt: ++retries });
        continue;
      }
      if (retries && (message.method === "item/tool/call" ||
          message.method === "item/agentMessage/delta" ||
          message.method === "item/reasoning/summaryTextDelta" ||
          (message.method === "item/started" && item.type !== "userMessage"))) {
        retries = 0;
        request.onStage?.({ phase: "resumed" });
      }
      switch (message.method) {
        case "item/tool/call": {
          const tool = params.tool;
          const callId = params.callId;
          if (!request.tools || message.id == null || typeof tool !== "string" ||
              typeof callId !== "string" || called.has(callId) || params.namespace ||
              params.turnId !== turnId || !request.tools.definitions.some(t => t.name === tool)) {
            throw new CodexError("capability");
          }
          if (called.size >= 40) throw new CodexError("tools");
          called.add(callId);
          const result = await request.tools.call(tool, params.arguments, this.signal);
          codexAbort(this.signal);
          const contentItems: Json[] = [{ type: "inputText", text: result.text }];
          const picture = result.image;
          if (result.success && picture) {
            if (!["image/jpeg","image/png"].includes(picture.mimeType) ||
                picture.data.length > 3_000_000 || !/^[a-zA-Z0-9+/]+=*$/.test(picture.data)) throw new CodexError("capability");
            contentItems.push({type:"inputImage",imageUrl:"data:" + picture.mimeType + ";base64," + picture.data});
          }
          this.peer.write({ id: message.id, result: { success: result.success, contentItems } });
          break;
        }
        case "item/started":
          if (item.type === "reasoning") request.onStage?.({ phase: "thinking" });
          if (item.type === "agentMessage" && item.phase === "commentary") commentary.add(item.id);
          break;
        case "item/reasoning/summaryTextDelta":
          progress("summary",params.itemId,params.summaryIndex,params.delta);
          break;
        case "item/agentMessage/delta":
          if(commentary.has(params.itemId)){
            progress("update",params.itemId,0,params.delta);
            break;
          }
          if (!commentary.has(params.itemId) && typeof params.delta === "string" && params.delta) {
            streamed.add(params.itemId);
            hasAnswer = true;
            yield params.delta;
          }
          break;
        case "item/completed":
          summary(item);
          if(item.type==="agentMessage"&&(item.phase==="commentary"||commentary.has(item.id))){
            progress("update",item.id,0,item.text,true);
            break;
          }
          if (item.type === "agentMessage" && item.phase !== "commentary" && !commentary.has(item.id)
              && !streamed.has(item.id) && typeof item.text === "string" && item.text) {
            streamed.add(item.id);
            hasAnswer = true;
            yield item.text;
          }
          break;
        case "thread/tokenUsage/updated": {
          const total = obj(obj(params.tokenUsage).total);
          const input = number(total.inputTokens), output = number(total.outputTokens);
          if (input !== null && output !== null) request.onUsage?.(input, output);
          break;
        }
        case "turn/completed": {
          const turn = obj(params.turn);
          if (turn.id !== turnId) break;
          this.completed = true;
          if (turn.status !== "completed") throw classify(turn.error);
          // Some versions include public summaries only in the final turn.
          // Do not forward the turn object or any other reasoning fields.
          if (request.onProgress) for (const part of list(turn.items)) summary(part);
          if (!hasAnswer) throw new CodexError("disconnected");
          return;
        }
      }
    }
  }

  // A single-use worker starts empty. Never carry account metadata across
  // turns, and refresh if the owner spends more time drafting than expected.
  async prepare() {
    this.prepared = { status: await this.inspect(), at: performance.now() };
  }

  async takeStatus() {
    const prepared = this.prepared;
    this.prepared = undefined;
    return prepared && performance.now() - prepared.at < 12_000 ? prepared.status : this.inspect();
  }

  async *run(request: CodexRequest) {
    request.onStage?.({ phase: "checking" });
    const status = await this.takeStatus();
    if (!status.available) throw new CodexError("limit");
    const model = request.model || CODEX_DEFAULT_MODEL;
    const effort=request.effort??CODEX_LIGHT;
    if (!status.models.some(e => e.id === model&&e.efforts.includes(effort))) throw new CodexError("model");
    request.onStage?.({ phase: "starting" });
    if (!this.threadId) await this.start(model, request.system, request.tools?.definitions,effort);
    this.turnId = "";
    this.completed = false;
    this.queued = [];
    yield* this.generate({ ...request, model });
  }

  close() {
    if (!this.completed && this.threadId && this.turnId) {
      try {
        this.peer.write({ id: ++this.sequence, method: "turn/interrupt", params: { threadId: this.threadId, turnId: this.turnId } });
      } catch { /* The peer may already have exited. */ }
    }
    this.peer.close();
  }
}

type ChannelFactory = typeof openChannel;

/** Metadata only. A compatibility check opens an empty ephemeral thread and
 * never starts a turn, including when the user reconnects or changes models. */
export async function inspectCodex(model?: string, open: ChannelFactory = openChannel) {
  const signal = AbortSignal.timeout(20_000);
  const session = new CodexSession(await open(signal), signal);
  try {
    const result = await session.inspect();
    if (model) {
      if (!result.models.some(e => e.id === model&&e.efforts.includes(CODEX_LIGHT))) throw new CodexError("model");
      await session.start(model, "Verify workspace isolation only.");
    }
    return result;
  } finally {
    session.close();
  }
}

// Only idle, successfully completed local sidebar threads may be borrowed.
// Never cache a request, a tool handler, a page snapshot or a request signal.
const digest = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
type SessionHandle = { session: CodexSession; lifetime: AbortController };
type IdleSession = SessionHandle & {
  last: string; signature: string; frame: ChatContinuity["frame"]; timer: NodeJS.Timeout;
};
const idle = new Map<string, IdleSession>();

function takeIdle(key: string) {
  const entry = idle.get(key);
  if (entry) {
    clearTimeout(entry.timer);
    idle.delete(key);
  }
  return entry;
}

function park(handle: SessionHandle, chat: ChatContinuity, signature: string, frame: ChatContinuity["frame"]) {
  takeIdle(chat.key)?.session.close();
  if (idle.size >= 4) takeIdle(idle.keys().next().value!)?.session.close();
  const key = chat.key;
  const timer = setTimeout(() => takeIdle(key)?.session.close(), 30 * 60_000);
  timer.unref();
  idle.set(key, { session: handle.session, lifetime: handle.lifetime, frame, signature, last: chat.next, timer });
}

// The system names a random snapshot delimiter. Keep that thread's original
// pair on follow-ups. The snapshot body has already had all such tags stripped.
function withFrame(value: string, from: ChatContinuity["frame"], to: ChatContinuity["frame"]) {
  return value.replace(from.open, to.open).replace(from.close, to.close);
}

export async function* codexStream(request: CodexRequest, open: ChannelFactory = openChannel) {
  const timeout = AbortSignal.timeout(request.tools ? 240_000 : 120_000);
  // Bound connection setup separately. Once accepted, allow the full tool
  // budget, even for long edits. Never start a second turn on timeout.
  const setup = new AbortController();
  const signal = AbortSignal.any([setup.signal, timeout, ...(request.signal ? [request.signal] : [])]);
  codexAbort(signal);
  const timer = setTimeout(() => setup.abort(new DOMException("Connection timeout", "TimeoutError")), 30_000);
  const chat = request.continuity;
  const signature = chat ? digest([chat.scope, request.model,
    withFrame(request.system, chat.frame, {open:"<snapshot>",close:"</snapshot>"}),
    request.tools?.definitions]) : "";
  let cached = chat ? takeIdle(chat.key) : undefined;
  if (cached && (!cached.session.reusable || cached.last !== chat?.previous || cached.signature !== signature)) {
    cached.session.close();
    cached = undefined;
  }
  const lifetime = cached?.lifetime ?? new AbortController();
  const abort = () => lifetime.abort(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  let session = cached?.session;
  let complete = false;
  try {
    session ??= new CodexSession(await open(lifetime.signal), lifetime.signal);
    yield* session.run({ ...request,
      input: cached && chat ? withFrame(chat.input, chat.frame, cached.frame) : request.input,
      onAccepted() {
        clearTimeout(timer);
        request.onAccepted?.();
      },
    });
    complete = true;
  } catch (error) {
    codexAbort(signal);
    if (error instanceof CodexError) throw error;
    throw new CodexError("disconnected");
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    if (chat && complete && session?.reusable) {
      park({session, lifetime}, chat, signature, cached?.frame ?? chat.frame);
    } else session?.close();
  }
}
