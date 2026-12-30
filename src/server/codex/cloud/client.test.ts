import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { WebSearch } from "@/server/agent/web-search";
import { cloudStream, forWorkspace, inspectCloud, prepareCloud, releaseCloud, physicalInterface, sshArgs, type Connection } from "./client";
import { CodexSession } from "../session";
import { pipe, protocol } from "./wire";

const hello = { type: "ready", protocol };
const accepted = { type: "accepted" };
const finish = [{ type: "text", delta: "Hello" }, { type: "done" }];
const tool = { type: "tool", name: "read_page", args: { pageId: "p" }, id: 1 };
const request = { model: "m", input: "test", system: "controlled" };
function mock(...incoming: object[]) {
  const connection: Connection = {
    send: vi.fn(),
    read: vi.fn(async () => {
      if (!incoming.length) throw Error("private ssh detail");
      return incoming.shift() as Record<string, unknown>;
    }),
    disconnected: new AbortController().signal, close: vi.fn(),
  };
  const open = vi.fn(async () => connection);
  const tools = {
    definitions: [{ name: "read_page", description: "read", inputSchema: {} }],
    call: vi.fn().mockResolvedValue({ success: true, text: "ok" }),
  };
  const onAccepted = vi.fn(), onProgress = vi.fn(), onUsage = vi.fn();
  return {
    open, connection, tools, onAccepted, onProgress, onUsage,
    async run(signal?: AbortSignal) {
      let result = "";
      for await (const part of cloudStream({ ...request, tools, onAccepted, onProgress, onUsage, signal }, open))
        result += part;
      return result;
    },
  };
}

describe("SSH Cloud Agent", () => {
  it("launches a fixed command without forwarding and only with a trusted local alias", () => {
    for (const value of ["host -x", "-oProxyCommand=id", "user@host", "", "cloud\nx", "h;sh"])
      expect(() => sshArgs(value, "en0")).toThrow();
    expect(() => physicalInterface("default 10.0.0.1 UGSc utun4")).toThrow();
    expect(physicalInterface("default 10.0.0.1 UGSc utun4\ndefault 10.0.0.2 UGScg en1")).toBe("en1");
    expect(() => sshArgs("cloud-east", "en0 -x proxy")).toThrow();
    const args = sshArgs("cloud-east", "en0");
    expect(args).toContain("ProxyCommand=/usr/bin/nc -4 -b en0 -G 12 %h %p");
    expect(args).toContain("ControlMaster=no");
    expect(args.slice(-2)).toEqual(["cloud-east", "/opt/jarvis-agent/launch run"]);
    expect(args).toEqual(expect.arrayContaining(["ForwardAgent=no","ClearAllForwardings=yes","StrictHostKeyChecking=yes","BatchMode=yes"]));
  });
  it("prepares a single empty worker and hands it to one turn in the same workspace", async () => {
    const a = mock(), b = mock();
    const stop = new AbortController();
    prepareCloud("one", a.open);
    prepareCloud("one", a.open);
    expect(a.open).toHaveBeenCalledOnce();
    expect(a.connection.send).not.toHaveBeenCalled();
    expect(await forWorkspace("other", b.open)(stop.signal)).toBe(b.connection);
    expect((await forWorkspace("one", b.open)(stop.signal)).send).toBe(a.connection.send);
    expect(await forWorkspace("one", b.open)(stop.signal)).toBe(b.connection);
    releaseCloud("one");
    expect(b.open).toHaveBeenCalledTimes(2);
  });
  it("releases unused connections after 55 seconds or on deselection", () => {
    vi.useFakeTimers();
    try {
      for (const release of [true,false]) {
        const p = mock();
        let stop: AbortSignal | undefined;
        prepareCloud("workspace", async signal => {stop = signal;return p.connection;});
        expect(stop?.aborted).toBe(false);
        if (release) releaseCloud("workspace");
        else vi.advanceTimersByTime(55_000);
        expect(stop?.aborted).toBe(true);
      }
    } finally {vi.useRealTimers();}
  });

  it("uses the prepared account once and refreshes it at the 12 second boundary", async () => {
    const session = new CodexSession({
      cwd: "/tmp", write: vi.fn(), next: vi.fn(), close: vi.fn(),
    }, new AbortController().signal);
    const available = { models: [], windows: [], available: true };
    const limited = { ...available, available: false };
    const inspect = vi.spyOn(session, "inspect").mockResolvedValueOnce(available)
      .mockResolvedValueOnce(limited).mockResolvedValueOnce(available).mockResolvedValue(limited);
    const now = vi.spyOn(performance, "now").mockReturnValue(0);
    try {
      await session.prepare();
      now.mockReturnValue(11_999);
      expect(await session.takeStatus()).toBe(available);
      expect(inspect).toHaveBeenCalledOnce();
      expect(await session.takeStatus()).toBe(limited);
      await session.prepare();
      now.mockReturnValue(23_999);
      expect(await session.takeStatus()).toBe(limited);
      expect(inspect).toHaveBeenCalledTimes(4);
    } finally {
      now.mockRestore();
    }
  });

  it("keeps split UTF-8 and multiple frames intact and refuses oversized partial frames", async () => {
    const stdin = new PassThrough();
    const peer = pipe(stdin, new PassThrough());
    const buf = Buffer.from('{"text":"云"}\n{"id":2}\n');
    stdin.write(buf.subarray(0,10));
    stdin.write(buf.subarray(10));
    expect(await peer.read()).toEqual({ text: "云" });
    expect(await peer.read()).toEqual({ id: 2 });
    stdin.end(Buffer.alloc(8 * 1024 * 1024 + 1, 97));
    await expect(peer.read()).rejects.toThrow();
  });
  it("only returns projected status and never asks for a turn during inspection", async () => {
    const p = mock(hello, { type: "status", status: { available: true, account: "private",
      models: [{ id: "m", label: "m", efforts: ["low"] }], windows: [] } });
    expect(await inspectCloud(p.open)).not.toHaveProperty("account");
    expect(p.connection.send).toHaveBeenCalledExactlyOnceWith({ type: "inspect" });
    expect(p.connection.close).toHaveBeenCalledOnce();
  });
  it("streams scoped tools, public progress, usage and text over one connection", async () => {
    const p = mock({type:"starting"}, {type:"checking"}, hello, accepted, {type:"progress",event:{kind:"update",id:"s",text:"working",private:"omit"}},
      tool, {type:"usage", input:8, output:2}, ...finish);
    await expect(p.run()).resolves.toBe("Hello");
    expect(p.onAccepted).toHaveBeenCalledOnce();
    expect(p.onProgress).toHaveBeenCalledWith({kind:"update", id:"s", text:"working"});
    expect(p.onUsage).toHaveBeenCalledWith(8,2);
    expect(p.tools.call).toHaveBeenCalledWith("read_page",{pageId:"p"},expect.any(AbortSignal));
    expect(p.connection.send).toHaveBeenLastCalledWith({type:"reply",id:1,result:{success:true,text:"ok"}});
    expect(p.connection.close).toHaveBeenCalledOnce();
  });
  it("runs approved web lookups on the worker, validates results locally", async () => {
    const hit = {url:"https://example.org/",title:"Example",snippet:"Text"};
    const p = mock(hello, accepted, {...tool,name:"search_web"}, {type:"hits",id:1,hits:[hit]}, ...finish);
    const web = new WebSearch();
    Object.assign(p.tools, { web });
    p.tools.definitions[0].name="search_web";
    p.tools.call.mockImplementation(async (_name, _args, signal) =>
      ({ success:true, text:JSON.stringify(await web.search("example",signal)) }));
    expect(await p.run()).toBe("Hello");
    expect(p.connection.send).toHaveBeenCalledWith({type:"lookup",id:1,query:"example"});
    expect(web.results).toEqual([{url:hit.url,title:hit.title}]);
  });
  it.each(["busy","account","private trace"])("rejects %s before sending data", async code => {
    const p = mock({ type:"error",code });
    await expect(p.run()).rejects.toMatchObject({providerClass:true,message:expect.not.stringContaining("private")});
    expect(p.connection.send).not.toHaveBeenCalled();
    expect(p.connection.close).toHaveBeenCalledOnce();
  });
  it("never executes unadvertised, premature or repeated tools, or retries after losing the pipe", async () => {
    for (const events of [[tool], [accepted,{...tool,name:"shell"}], [accepted,tool,tool], [accepted,tool]]) {
      const p = mock(hello, ...events);
      await expect(p.run()).rejects.toMatchObject({providerClass:true,message:expect.not.stringContaining("private")});
      expect(p.tools.call.mock.calls.length).toBe(events[1]===tool ? 1 : 0);
      expect(p.open).toHaveBeenCalledOnce();
      expect(p.connection.close).toHaveBeenCalledOnce();
    }
  });
  it("aborts in-flight tools without sending their result", async () => {
    const stop = new AbortController();
    const p = mock(hello,accepted,tool,...finish);
    p.tools.call.mockImplementation(async () => {stop.abort();return {success:true,text:"unused"};});
    await expect(p.run(stop.signal)).rejects.toMatchObject({name:"AbortError"});
    expect(p.connection.send).toHaveBeenCalledTimes(1);
    expect(p.connection.close).toHaveBeenCalledOnce();
  });
});
