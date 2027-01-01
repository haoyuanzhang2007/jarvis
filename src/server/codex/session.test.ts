import { describe, expect, it, vi } from "vitest";
import { CODEX_DEFAULT_MODEL as model } from "@/lib/codex-model";
import { codexStream, inspectCodex, prepareLocal, releaseLocal, type CodexRequest } from "./session";
import { type CodexChannel, type RpcMessage, codexErrors } from "./channel";

const args = { model, input: "test question", system: "test instruction" };
const threadId = "t";
const turnId = "u";
const started = {
  isolatedDynamicTools: true, thread: { ephemeral: true, id: threadId }, sandbox: { type: "readOnly" },
  modelProvider: "openai", model, reasoningEffort: "low", instructionSources: [],
};
const method = (name: string, extra = {}): RpcMessage => ({ method: name, params: { threadId, turnId, ...extra } });
const finish = method("turn/completed", { turn: { id: turnId, status: "completed" } });
const delta = method("item/agentMessage/delta", { itemId: "answer", delta: "answer" });

function fake(overrides: Record<string, object> = {}, events: RpcMessage[] = [delta, finish], before: RpcMessage[] = []) {
  const outgoing: RpcMessage[] = [];
  const incoming: RpcMessage[] = [];
  const steps: Record<string, object> = {
    initialize: {},
    "account/read": { account: { type: "chatgpt", email: "private" } },
    "model/list": { data: [
      { model: "different", supportedReasoningEfforts: [{ reasoningEffort: "high" }] },
      { model, supportedReasoningEfforts: [{ reasoningEffort: "low" }] },
    ] },
    "account/rateLimits/read": {
      ordinaryUsageAllowed: true, accountId: "private",
      rateLimits: { primary: { usedPercent: 5, resetsAt: 50 }, credits: { balance: "private" } },
    },
    "thread/start": started, "turn/start": { turn: { id: turnId } }, ...overrides,
  };
  const channel: CodexChannel = {
    cwd: "/tmp/placeholder",
    write(message) {
      outgoing.push(message);
      const { id, method } = message;
      if (!method || id == null || !steps[method]) return;
      if (method === "turn/start") incoming.push(...before);
      incoming.push({ id, result: steps[method] as Record<string, unknown> });
      if (method === "turn/start") incoming.push(...events);
    },
    async next() {
      const frame = incoming.shift();
      if (!frame) throw new Error("private");
      return frame;
    },
    close: vi.fn(),
  };
  const open = async () => channel;
  return {
    channel, open, outgoing, incoming,
    async run(custom: Partial<CodexRequest> = {}) {
      let text = "";
      for await (const piece of codexStream({ ...args, ...custom }, open)) text += piece;
      return text;
    },
  };
}

describe("ChatGPT-backed Codex transport", () => {
  it("checks a profile without a billable turn or account details", async () => {
    const peer = fake();
    const status = await inspectCodex(model, peer.open);
    expect(status.models).toEqual([{id:"different",label:"different · High",efforts:["high"]},{ id: model, label: "GPT-6.3 Astra · Light", efforts:["low"] }]);
    expect(status.windows).toHaveLength(1);
    expect(JSON.stringify(status)).not.toContain("private");
    expect(peer.outgoing.at(-1)?.method).toBe("thread/start");
    expect(peer.channel.close).toHaveBeenCalledOnce();
  });
  it("pins both the thread and turn to Light, disables defaults and counts usage once", async () => {
    const peer = fake({}, [
      method("item/agentMessage/delta", { itemId: "internal", delta: "private" }),
      delta,
      method("item/completed", { item: { type: "agentMessage", id: "answer", text: "answer" } }),
      method("thread/tokenUsage/updated", { tokenUsage: { total: { inputTokens: 12, outputTokens: 3 } } }),
      finish,
    ], [method("item/started", { item: { type: "agentMessage", id: "internal", phase: "commentary" } })]);
    const onUsage = vi.fn();
    expect(await peer.run({ onUsage })).toBe("answer");
    expect(onUsage).toHaveBeenCalledWith(12, 3);
    expect(peer.outgoing.find(m => m.method === "thread/start")?.params).toMatchObject({
      model, modelProvider: "openai", allowProviderModelFallback: false,
      sandbox: "read-only", ephemeral: true, environments: [], isolatedDynamicTools: true, dynamicTools: [],
      config: { model_reasoning_effort: "low", web_search: "disabled" },
    });
    expect(peer.outgoing.at(-1)?.params).toMatchObject({ model, effort: "low" });
    expect(peer.channel.close).toHaveBeenCalledOnce();
  });
  it.each([
    ["account/read", { account: { type: "apiKey" } }, "account"],
    ["account/read", { account: null }, "account"],
    ["account/rateLimits/read", { ordinaryUsageAllowed: false }, "limit"],
    ["model/list", { data: [{ model, supportedReasoningEfforts: [] }] }, "model"],
    ["thread/start", { ...started, model: "different" }, "model"],
    ["thread/start", { ...started, reasoningEffort: "medium" }, "model"],
    ["thread/start", { ...started, sandbox: { type: "dangerFullAccess" } }, "capability"],
    ["thread/start", { ...started, isolatedDynamicTools: undefined }, "capability"],
    ["thread/start", { ...started, instructionSources: ["private"] }, "capability"],
    ["thread/start", { ...started, thread: { id: threadId, ephemeral: false } }, "capability"],
  ] as const)("rejects %s misconfiguration before sending the question (%#)", async (name, result, code) => {
    const peer = fake({ [name]: result });
    await expect(peer.run()).rejects.toMatchObject({ code });
    expect(peer.outgoing.some(m => m.method === "turn/start")).toBe(false);
    expect(peer.channel.close).toHaveBeenCalledOnce();
  });
  it("checks login, quota and models concurrently and matches replies by id, including later model pages", async () => {
    const peer = fake();
    const read = peer.channel.next;
    let checked = false;
    peer.channel.next = async () => {
      if (!checked && peer.outgoing.some(m => m.method === "account/read")) {
        checked = true;
        expect(peer.outgoing.slice(-3).map(m => m.method)).toEqual([
          "account/read", "model/list", "account/rateLimits/read",
        ]);
        // Send the limit check first, with an unrelated notification,
        // then page one of the catalogue and finally the login result.
        peer.incoming[1].result = { data: [], nextCursor: "next" };
        peer.incoming.reverse();
        peer.incoming.splice(1, 0, { method: "account/rateLimits/updated", params: {} });
      }
      return read();
    };
    expect(await peer.run()).toBe("answer");
    expect(peer.outgoing.filter(m => m.method === "model/list").map(m => m.params?.cursor))
      .toEqual([undefined, "next"]);
    expect(peer.outgoing.filter(m => m.method === "turn/start")).toHaveLength(1);
  });
  it.each(["duplicate", "early tool", "wrong account", "unavailable"] as const)(
    "sends no instructions or tools if the metadata phase fails (%s)", async mode => {
      const peer = fake();
      const read = peer.channel.next;
      peer.channel.next = async () => {
        if (peer.incoming.length === 3 && !peer.outgoing.some(m => m.method === "thread/start")) {
          const result = peer.incoming[0];
          if (mode === "duplicate") peer.incoming[1] = result;
          if (mode === "early tool") result.method = "item/tool/call";
          if (mode === "wrong account") return { method: "account/updated", params: { authMode: "apiKey" } };
          if (mode === "unavailable") peer.incoming[2].error = { message: "private" };
        }
        return read();
      };
      await expect(peer.run()).rejects.toMatchObject({
        code: mode === "wrong account" ? "account" : mode === "early tool" ? "capability" : "disconnected",
      });
      expect(peer.outgoing.some(m => m.method === "thread/start")).toBe(false);
      expect(peer.channel.close).toHaveBeenCalledOnce();
    },
  );
  it("rejects an unsupported model id even when another model is available", async () => {
    const peer = fake();
    await expect(peer.run({ model: "different" })).rejects.toThrow(codexErrors.model);
    expect(peer.outgoing.some(m => m.method === "thread/start")).toBe(false);
  });
  it("forwards scoped calls and returns only the registered tool's result", async () => {
    const call = vi.fn().mockResolvedValue({ success: true, text: "ok" });
    const request = { ...method("item/tool/call", { callId: "1", tool: "get_page", arguments: { pageId: "p" } }), id: 9 };
    const peer = fake({}, [request, method("item/completed", { item: { type: "agentMessage", id: "q", text: "done" } }), finish]);
    expect(await peer.run({ tools: { definitions: [{ name: "get_page", description: "page", inputSchema: {} }], call } })).toBe("done");
    expect(call).toHaveBeenCalledWith("get_page", { pageId: "p" }, expect.any(AbortSignal));
    expect(peer.outgoing.at(-1)).toEqual({ id: 9, result: { success: true, contentItems: [{ type: "inputText", text: "ok" }] } });
  });
  it("delivers pictures from an MCP tool as an inline preview, never a file or a remote image URL", async () => {
    const request = { ...method("item/tool/call", { callId: "1", tool: "inspect_image", arguments: { fileId: "1" } }), id: 9 };
    const peer = fake({}, [request, method("item/completed", { item: { type: "agentMessage", id: "q", text: "done" } }), finish]);
    const call = vi.fn().mockResolvedValue({ success: true, text: "picture", image:{mimeType:"image/jpeg",data:"/9j/"} });
    const tools = {definitions:[{name:"inspect_image",description:"selected",inputSchema:{}}],call};
    expect(await peer.run({ tools })).toBe("done");
    expect(peer.outgoing.at(-1)).toEqual({id:9,result:{success:true,contentItems:[
      {type:"inputText",text:"picture"},{type:"inputImage",imageUrl:"data:image/jpeg;base64,/9j/"},
    ]}});
    call.mockResolvedValueOnce({success:true,text:"bad",image:{mimeType:"image/jpeg",data:"file:///private"}});
    await expect(fake({},[request,finish]).run({tools})).rejects.toThrow(codexErrors.capability);
  });
  it("never dispatches duplicate, wrong-thread or unregistered calls", async () => {
    const base = { tool: "get_page", callId: "1", arguments: {} };
    for (const update of [{}, { threadId: "foreign" }, { tool: "shell" }]) {
      const call = vi.fn().mockResolvedValue({ success: true, text: "ok" });
      const peer = fake({}, [
        { ...method("item/tool/call", base), id: 1 },
        { ...method("item/tool/call", { ...base, ...update }), id: 2 },
      ]);
      await expect(peer.run({ tools: { definitions: [{ name: "get_page", description: "page", inputSchema: {} }], call } })).rejects.toThrow(codexErrors.capability);
      expect(call).toHaveBeenCalledOnce();
    }
  });
  it("interrupts a partially read stream and never leaks private error text", async () => {
    const peer = fake();
    const output = codexStream(args, peer.open);
    await output.next();
    await output.return();
    expect(peer.outgoing.at(-1)?.method).toBe("turn/interrupt");
    expect(peer.channel.close).toHaveBeenCalledOnce();
    await expect(fake({}, []).run()).rejects.toThrow(codexErrors.disconnected);
  });
  it("exits before spawning when cancelled, or interrupts the active peer", async () => {
    const peer = fake();
    await expect(peer.run({ signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" });
    expect(peer.outgoing).toHaveLength(0);
    const stop = new AbortController();
    const output = codexStream({ ...args, signal: stop.signal }, peer.open);
    await output.next();
    stop.abort();
    await expect(output.next()).rejects.toMatchObject({ name: "AbortError" });
    expect(peer.outgoing.at(-1)?.method).toBe("turn/interrupt");
  });
  it("stops on account switch and maps quota errors to stable messages", async () => {
    await expect(fake({}, [method("account/updated", { authMode: "apiKey" })]).run()).rejects.toThrow(codexErrors.account);
    const turn = { id: turnId, status: "failed", error: { message: "private", codexErrorInfo: "usageLimitExceeded" } };
    await expect(fake({}, [method("turn/completed", { turn })]).run()).rejects.toThrow(codexErrors.limit);
  });
});

describe("Codex progress shown to the user",()=>{
  it("separates commentary and public summaries from an answer and ignores private fields",async()=>{
    const peer=fake({},[
      method("item/started",{item:{type:"agentMessage",id:"msg",phase:"commentary"}}),
      method("item/agentMessage/delta",{itemId:"msg",delta:"Checking pages."}),
      method("item/completed",{item:{id:"msg",type:"agentMessage",text:"Checking pages.",phase:"commentary"}}),
      method("item/reasoning/textDelta",{itemId:"thought",delta:"PRIVATE"}),
      method("item/reasoning/summaryTextDelta",{itemId:"thought",summaryIndex:0,delta:"Comparing documents"}),
      method("item/completed",{item:{id:"thought",type:"reasoning",content:["PRIVATE"],summary:["Compared documents."]}}),
      delta,finish,
    ]);
    const onProgress=vi.fn(),onAccepted=vi.fn();
    expect(await peer.run({onProgress,onAccepted})).toBe("answer");
    expect(onAccepted).toHaveBeenCalledOnce();
    expect(onAccepted.mock.invocationCallOrder[0]).toBeLessThan(onProgress.mock.invocationCallOrder[0]);
    const events=onProgress.mock.calls.map(c=>c[0]);
    expect(events).toContainEqual(expect.objectContaining({kind:"summary",text:"Compared documents.",replace:true}));
    expect(events).toContainEqual(expect.objectContaining({kind:"update",text:"Checking pages."}));
    expect(JSON.stringify(events)).not.toContain("PRIVATE");
    expect(peer.outgoing.at(-1)?.params).toMatchObject({summary:"detailed",effort:"low"});
  });
  it("recovers only public summary parts from a finished turn, with no repeated paragraphs", async () => {
    const onProgress = vi.fn();
    const title = "## Reading the outline";
    const item = { type: "reasoning", id: "r", summary: [title, "**Sources**\nTwo sample pages."], content: ["PRIVATE"] };
    const peer = fake({}, [
      method("item/reasoning/summaryTextDelta", { itemId: "r", summaryIndex: 0, delta: title }),
      method("item/completed", { item: { ...item, summary: [title] } }),
      method("item/reasoning/summaryTextDelta", { threadId: "other", itemId: "r", delta: "PRIVATE" }),
      delta,
      method("turn/completed", { turn: { id: turnId, status: "completed", items: [
        item, { type: "agentMessage", id: "x", summary: ["PRIVATE"] },
      ] } }),
    ]);
    expect(await peer.run({ onProgress })).toBe("answer");
    expect(onProgress.mock.calls.map(c => c[0])).toEqual([
      { kind: "summary", id: "r-0", text: title },
      { kind: "summary", id: "r-1", text: item.summary[1], replace: true },
    ]);
  });
  it("follows section boundaries and recovers only final public commentary without replaying it as an answer", async () => {
    const onProgress = vi.fn();
    const item = { type: "agentMessage", phase: "commentary", id: "c", text: "读取本页。" };
    const peer = fake({}, [
      method("item/started", { item: { type: "reasoning", id: "r", summary: ["标题"], content: ["PRIVATE"] } }),
      method("item/reasoning/summaryPartAdded", { itemId:"r", summaryIndex:1 }),
      method("item/reasoning/summaryTextDelta", { itemId:"r", delta:"核对" }),
      method("item/reasoning/textDelta", { itemId:"r", delta:"PRIVATE" }),
      method("item/agentMessage/delta", { itemId:"c", phase:"commentary", delta:"读取" }),
      method("item/completed", { item }),
      delta,
      method("turn/completed", { turn: { id: turnId, status:"completed", items: [
        item, { ...item, id: "new", text: "已核对两页。" },
        { type: "reasoning", id: "x", content: ["PRIVATE"] },
        { type: "other", text: "PRIVATE", phase: "commentary" },
      ] } }),
    ]);
    expect(await peer.run({ onProgress })).toBe("answer");
    expect(onProgress.mock.calls.map(([e]) => e)).toEqual([
      { kind:"summary", id:"r-0", text:"标题", replace:true },
      { kind:"summary", id:"r-1", text:"核对" },
      { kind:"update", id:"c-0", text:"读取" },
      { kind:"update", id:"c-0", text:"读取本页。", replace:true },
      { kind:"update", id:"new-0", text:"已核对两页。", replace:true },
    ]);
  });

  it("does not announce a model when the turn was rejected",async()=>{
    const onAccepted=vi.fn();
    const peer=fake({"turn/start":{turn:{}}});
    await expect(peer.run({onAccepted})).rejects.toThrow();
    expect(onAccepted).not.toHaveBeenCalled();
  });
});


describe("Account-wide quota shown in chat and settings", () => {
  it("uses the named Codex window and exposes only count and earliest active expiry", async () => {
    const expires = Math.floor(Date.now()/1000) + 7200;
    const grant = {status:"available",resetType:"codexRateLimits",id:"private",description:"private"};
    const peer = fake({
      "account/rateLimits/read": {
        ordinaryUsageAllowed:true,
        accountId:"private",
        rateLimits:{primary:{usedPercent:22}},
        rateLimitsByLimitId:{
          codex:{primary:{usedPercent:91,windowDurationMins:10080,resetsAt:expires+8000},secondary:null},
          other:{primary:{usedPercent:7}},
        },
        rateLimitResetCredits:{availableCount:2,credits:[
          {...grant,expiresAt:expires+650},
          {...grant,status:"used",expiresAt:expires-1},
          {...grant,expiresAt:expires-8000},
          {...grant,expiresAt:expires},
        ]},
      },
    });
    const status = await inspectCodex(undefined,peer.open);
    expect(status.windows).toEqual([{usedPercent:91,windowDurationMins:10080,resetsAt:expires+8000}]);
    expect(status.resetCredits).toEqual({count:2,firstExpiry:expires});
    expect(JSON.stringify(status)).not.toContain("private");
    expect(peer.outgoing.map(e=>e.method)).toEqual([
      "initialize","initialized","account/read","model/list","account/rateLimits/read",
    ]);
  });
  it("keeps unavailable windows unknown and never infers a reset from an expired grant", async () => {
    const peer = fake({
      "account/rateLimits/read":{
        rateLimits:{primary:null,secondary:{usedPercent:null}},
        rateLimitResetCredits:{availableCount:0,credits:[{expiresAt:1}]},
      },
    });
    const status=await inspectCodex(undefined,peer.open);
    expect(status.windows).toEqual([]);
    expect(status.resetCredits).toBeUndefined();
  });
});

it("reports only this turn's retries and recovery without replaying or leaking diagnostics",async()=>{
  const retry = method("error",{willRetry:true,error:{message:"PRIVATE"}});
  const peer=fake({},[method("error",{willRetry:true,turnId:"other"}),retry,retry,
    method("item/started",{item:{type:"reasoning",content:"PRIVATE"}}),delta,finish]);
  const onStage=vi.fn();
  expect(await peer.run({onStage})).toBe("answer");
  expect(onStage.mock.calls.map(([s])=>s)).toEqual([
    {phase:"checking"},{phase:"starting"},{phase:"accepted",connectionMs:expect.any(Number),continued:false},
    {phase:"retrying",attempt:1},{phase:"retrying",attempt:2},{phase:"resumed"},{phase:"thinking"},
  ]);
  expect(peer.outgoing.filter(m=>m.method==="turn/start")).toHaveLength(1);
});

describe("local sidebar continuity", () => {
  const chat = (key: string, previous: string | null, next: string): CodexRequest["continuity"] => ({
    key, previous, next, frame:{open:"<new>",close:"</new>"}, scope:"owner", input:"fresh context only",
  });
  it("keeps one ephemeral thread and sends only fresh context on follow-up",async()=>{
    const peer=fake();
    await peer.run({continuity:chat("a",null,"1")});
    await peer.run({continuity:chat("a","1","2")});
    expect(peer.outgoing.filter(m=>m.method==="thread/start")).toHaveLength(1);
    expect(peer.outgoing.filter(m=>m.method==="account/read")).toHaveLength(2);
    expect(peer.outgoing.filter(m=>m.method==="turn/start").map(m=>m.params?.input)).toMatchObject([
      [{text:args.input}], [{text:"fresh context only"}],
    ]);
  });
  it.each(["scope","history","tools","system","other chat"])("isolates changed %s",async mode=>{
    const key="boundary-"+mode;
    const a=fake(),b=fake();
    await a.run({continuity:chat(key,null,"1")});
    const follow=chat(mode==="other chat"?"other":key,mode==="history"?"different":"1","2")!;
    if(mode==="scope")follow.scope="restricted";
    await b.run({continuity:follow,...(mode==="system"?{system:"other instructions"}:{}),
      ...(mode==="tools"?{tools:{definitions:[],call:vi.fn()}}:{})});
    expect(b.outgoing.filter(m=>m.method==="thread/start")).toHaveLength(1);
    expect(b.outgoing.at(-1)?.params?.input).toMatchObject([{text:args.input}]);
  });
});

describe("local sidebar preflight", () => {
  const chat = (id: string, previous: string | null = null) => ({
    owner: id, key: id + "-chat", previous, next: previous === null ? "one" : "two",
    scope: "local", frame: { open: "<x>", close: "</x>" }, input: "follow-up",
  });
  const count = (peer: ReturnType<typeof fake>, name: string) =>
    peer.outgoing.filter(m => m.method === name).length;
  const flush = () => new Promise<void>(resolve => setImmediate(resolve));

  it("overlaps the checks with drafting once and verifies identity at send on both new and reused threads", async () => {
    const peer = fake(), open = vi.fn(peer.open);
    const first = chat("fast");
    prepareLocal("fast", undefined, open);
    prepareLocal("fast", undefined, open);
    await flush();
    expect(open).toHaveBeenCalledOnce();
    expect(peer.outgoing.map(m => m.method)).toEqual([
      "initialize", "initialized", "account/read", "model/list", "account/rateLimits/read",
    ]);
    expect(JSON.stringify(peer.outgoing)).not.toContain(args.input);
    expect(await peer.run({ continuity: first })).toBe("answer");
    prepareLocal("fast", first.key, open);
    prepareLocal("fast", first.key, open);
    await flush();
    expect(count(peer, "turn/start")).toBe(1);
    expect(count(peer, "account/rateLimits/read")).toBe(2);
    const onStage = vi.fn();
    expect(await peer.run({ continuity: chat("fast", "one"), onStage })).toBe("answer");
    expect(onStage).toHaveBeenCalledWith({ phase: "accepted", continued: true, connectionMs: expect.any(Number) });
    expect(open).toHaveBeenCalledOnce();
    expect(count(peer, "thread/start")).toBe(1);
    expect(count(peer, "account/read")).toBe(4);
    expect(count(peer, "account/rateLimits/read")).toBe(2);
    expect(count(peer, "turn/start")).toBe(2);
    // A later unprepared turn cannot use an earlier result.
    await peer.run({ continuity: chat("fast", "two") });
    expect(count(peer, "account/rateLimits/read")).toBe(3);
  });

  it("joins a pending check with a single reader when immediately sent", async () => {
    const peer = fake();
    const fallback = fake();
    prepareLocal("quick", undefined, peer.open);
    await fallback.run({ continuity: chat("quick") });
    expect(fallback.outgoing).toHaveLength(0);
    expect(count(peer, "initialize")).toBe(1);
    expect(count(peer, "account/rateLimits/read")).toBe(1);
    expect(count(peer, "turn/start")).toBe(1);
  });

  it("keeps the blank helper separate by owner and drops a stale proxy before use", async () => {
    const peer = fake(), other = fake(), fresh = fake();
    peer.channel.alive = () => true;
    prepareLocal("first", undefined, peer.open);
    await flush();
    await other.run({ continuity: chat("other") });
    expect(count(other, "turn/start")).toBe(1);
    expect(count(peer, "turn/start")).toBe(0);
    peer.channel.alive = () => false;
    await fresh.run({ continuity: chat("first") });
    expect(peer.channel.close).toHaveBeenCalledOnce();
    expect(count(fresh, "turn/start")).toBe(1);
  });

  it("rejects an account switch before sending anything from the workspace", async () => {
    const account = { type: "chatgpt", email: "first" };
    const peer = fake({ "account/read": { account } });
    prepareLocal("switched", undefined, peer.open);
    await flush();
    account.email = "someone-else";
    await expect(peer.run({ continuity: chat("switched") })).rejects.toMatchObject({ code: "account" });
    expect(count(peer, "thread/start")).toBe(0);
    expect(count(peer, "turn/start")).toBe(0);
    expect(peer.channel.close).toHaveBeenCalledOnce();
  });

  it.each(["expired", "notified"] as const)("rechecks %s quota before the first turn", async mode => {
    const info = { accountId: "id", ordinaryUsageAllowed: true };
    const peer = fake({ "account/rateLimits/read": info });
    const now = vi.spyOn(performance, "now").mockReturnValue(0);
    try {
      prepareLocal(mode, undefined, peer.open);
      await flush();
      info.ordinaryUsageAllowed = false;
      if (mode === "expired") now.mockReturnValue(12_000);
      else peer.incoming.push({ method: "account/rateLimits/updated", params: {} });
      await expect(peer.run({ continuity: chat(mode) })).rejects.toMatchObject({ code: "limit" });
      expect(count(peer, "account/rateLimits/read")).toBe(2);
      expect(count(peer, "turn/start")).toBe(0);
    } finally { now.mockRestore(); }
  });

  it("cannot send or replay a cancelled question while the helper is opening", async () => {
    const peer = fake(), stop = new AbortController();
    let resolve!: (value: CodexChannel) => void;
    prepareLocal("cancelled", undefined, () => new Promise(r => { resolve = r; }));
    const response = peer.run({ signal: stop.signal, continuity: chat("cancelled") });
    stop.abort();
    resolve(peer.channel);
    await expect(response).rejects.toMatchObject({ name: "AbortError" });
    expect(peer.outgoing).toHaveLength(0);
    expect(peer.channel.close).toHaveBeenCalledOnce();
  });

  it("expires or releases an unused helper and never creates a thread", async () => {
    vi.useFakeTimers();
    try {
      for (const action of ["release", "timeout"]) {
        const peer = fake();
        prepareLocal(action, undefined, peer.open);
        await vi.advanceTimersByTimeAsync(10);
        releaseLocal("other");
        expect(peer.channel.close).not.toHaveBeenCalled();
        if (action === "release") releaseLocal(action);
        await vi.advanceTimersByTimeAsync(15_000);
        expect(peer.channel.close).toHaveBeenCalledOnce();
        expect(count(peer, "thread/start")).toBe(0);
      }
    } finally { vi.useRealTimers(); }
  });
});
