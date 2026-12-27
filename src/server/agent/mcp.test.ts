import { describe, expect, it, vi } from "vitest";
import { agentCatalog } from "./catalog";
import { localMcpServer, connectLocalTools } from "./mcp";
import { fileTools } from "./files";
import { listTools } from "@/lib/mcp-server";

const signal = new AbortController().signal;
function session() {
  const invoke = vi.fn(async () => ({ success: true, text: '{"saved":true}' }));
  const resource = vi.fn(async () => '{"name":"Sample"}');
  const server = localMcpServer({ tools: agentCatalog(["edit_page"]), invoke, resource });
  const send = (id: number, method: string, params = {}) => server({ jsonrpc: "2.0", id, method, params }, signal);
  return { send, server, invoke, resource };
}

describe("in-memory MCP transport", () => {
  it("requires a handshake, advertises only granted descriptors, and rejects duplicate writes", async () => {
    const { send, server, invoke } = session();
    const args = { name: "edit_page", arguments: { pageId: "p", action: "append", markdown: "hello" } };
    expect((await send(10, "tools/call", args))?.error?.code).toBe(-32002);
    expect(invoke).not.toHaveBeenCalled();
    const client = await connectLocalTools(server);
    expect(client.definitions.some(t => t.name === "read_page")).toBe(true);
    expect(client.definitions.some(t => t.name === "share_manage")).toBe(false);
    expect(client.definitions.some(t => t.name === "edit_local_file")).toBe(false);
    expect((await client.call("edit_local_file", {}, signal)).success).toBe(false);
    expect((await send(11, "tools/call", args))?.result?.isError).toBe(false);
    expect((await send(11, "tools/call", args))?.error?.code).toBe(-32600);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("transports image results as MCP content in the isolated session", async()=>{
    const invoke=vi.fn(async()=>({success:true,text:"metadata",image:{mimeType:"image/jpeg" as const,data:"/9j/"}}));
    const server=localMcpServer({tools:fileTools,invoke,resource:async()=>""});
    const client=await connectLocalTools(server);
    expect(await client.call("inspect_image",{fileId:"1"},signal)).toEqual({
      success:true,text:"metadata",image:{mimeType:"image/jpeg",data:"/9j/"},
    });
    const reply=await server({jsonrpc:"2.0",id:8,method:"tools/call",params:{name:"inspect_image",arguments:{fileId:"1"}}},signal);
    expect(reply?.result?.content).toEqual([{type:"text",text:"metadata"},{type:"image",mimeType:"image/jpeg",data:"/9j/"}]);
  });
  it("serves only scoped resource templates and rejects arbitrary paths", async () => {
    const { send, server, resource } = session();
    await connectLocalTools(server);
    expect((await send(3, "resources/templates/list"))?.result?.resourceTemplates).toHaveLength(4);
    expect((await send(4, "resources/read", { uri: "file:///home/test.md" }))?.error?.code).toBe(-32602);
    const result = await send(5, "resources/read", { uri: "notion://pages/p" });
    expect(result?.result?.contents).toEqual([{ uri: "notion://pages/p", mimeType: "application/json", text: '{"name":"Sample"}' }]);
    expect(resource).toHaveBeenCalledTimes(1);
  });

  it("rejects cancelled requests and never leaks thrown handler errors", async () => {
    const { server, invoke } = session();
    const client = await connectLocalTools(server);
    const aborted = AbortSignal.abort();
    await expect(client.call("read_page", {}, aborted)).rejects.toThrow();
    expect(invoke).not.toHaveBeenCalled();
    invoke.mockRejectedValueOnce(new Error("private path"));
    expect(await client.call("read_page", {}, signal)).toEqual({ success: false, text: '{"error":"The requested operation is unavailable"}' });
  });

  it("cannot promote attachment permissions into the public HTTP catalog", () => {
    const names = listTools({ allowAdmin: true, allowWrite: true, includeExtended: true }).map(t => t.name);
    const read = agentCatalog([], fileTools, true).map(t => t.name);
    expect(read).toContain("read_local_file");
    expect(read).not.toContain("edit_local_file");
    for (const tool of fileTools) expect(names).not.toContain(tool.name);
  });
});
