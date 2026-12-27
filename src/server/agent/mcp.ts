import { RESOURCE_CATALOG, toJsonSchema, validateUri, type McpTool, type UriMatch } from "@/lib/mcp-server";
import type { CodexTools, ToolDefinition } from "@/server/codex/session";
import { asObject, check, str, type Args } from "./common";

const protocolVersion = "2025-11-25";
type Reply = {
  jsonrpc: "2.0";
  id: number | string | null;
  result?: Args;
  error?: { code: number; message: string };
};

type Handlers = {
  tools: readonly McpTool[];
  invoke: CodexTools["call"];
  resourceTemplates?: typeof RESOURCE_CATALOG;
  resource: (request: UriMatch, signal: AbortSignal) => Promise<string>;
};

/** Per-turn MCP server. Nothing is bound to a port or installed in the user's
 * global Codex configuration. The only transport is the in-process adapter
 * below. There is no workspace, owner, token or file path selector on the wire. */
export function localMcpServer(handlers: Handlers) {
  const catalog = new Map(handlers.tools.map(tool => [tool.name, JSON.parse(toJsonSchema(tool))]));
  const seen = new Set<number | string>();
  let state: "new" | "starting" | "ready" = "new";
  let busy = false;
  return async function request(input: unknown, signal: AbortSignal): Promise<Reply | undefined> {
    signal.throwIfAborted();
    const packet = asObject(input);
    const id = typeof packet.id === "string" || Number.isSafeInteger(packet.id) ? packet.id as string | number : null;
    const ok = (result: Args): Reply => ({ jsonrpc: "2.0", id, result });
    const fail = (code: number, message: string): Reply => ({ jsonrpc: "2.0", id, error: { code, message } });
    if (packet.jsonrpc !== "2.0" || typeof packet.method !== "string") return fail(-32600, "Invalid request");
    const { method } = packet;
    if (!("id" in packet)) {
      if (method === "notifications/initialized" && state === "starting") state = "ready";
      return;
    }
    if (id === null || seen.has(id) || seen.size >= 128) return fail(-32600, "Invalid or repeated request");
    seen.add(id);
    const params = asObject(packet.params);
    if (method === "ping") return ok({});
    if (method === "initialize") {
      if (state !== "new" || !str(params.protocolVersion)) return fail(-32602, "Invalid initialization");
      state = "starting";
      return ok({
        protocolVersion, serverInfo: { name: "jarvis-desktop", version: "1.0.0" },
        capabilities: { tools: { listChanged: false }, resources: { listChanged: false, subscribe: false } },
      });
    }
    if (state !== "ready") return fail(-32002, "Initialize the session first");
    if (method === "tools/list") return ok({ tools: Array.from(catalog.values()) });
    if (method === "resources/list") return ok({ resources: [] });
    if (method === "resources/templates/list") return ok({ resourceTemplates: handlers.resourceTemplates??RESOURCE_CATALOG });
    if (busy) return fail(-32000, "Wait for the current request to finish");
    busy = true;
    try {
      if (method === "tools/call") {
        const name = str(params.name);
        if (!catalog.has(name)) return fail(-32602, "Tool unavailable in this conversation");
        const reply = await handlers.invoke(name, params.arguments ?? {}, signal);
        const content: Args[] = [{ type: "text", text: reply.text }];
        if (reply.success && reply.image) content.push({ type: "image", mimeType:reply.image.mimeType, data:reply.image.data });
        return ok({ content, isError: !reply.success });
      }
      if (method === "resources/read") {
        const match = validateUri(params.uri);
        if (!match.ok) return fail(-32602, "Invalid resource URI");
        const text = await handlers.resource(match, signal);
        return ok({ contents: [{ uri: params.uri, mimeType: match.mimeType, text }] });
      }
      return fail(-32601, "Method not found");
    } catch {
      signal.throwIfAborted();
      return fail(-32603, "The requested operation is unavailable");
    } finally {
      busy = false;
    }
  };
}

type McpRequest = ReturnType<typeof localMcpServer>;

/** Codex's isolated dynamic tool interface is the client-facing transport.
 * Tool schemas and tool calls both travel through the same MCP session. */
export async function connectLocalTools(request: McpRequest): Promise<CodexTools> {
  let sequence = 0;
  const setup = new AbortController().signal;
  const send = (method: string, params: Args, signal = setup) =>
    request({ jsonrpc: "2.0", id: ++sequence, method, params }, signal);
  const init = await send("initialize", {
    protocolVersion, clientInfo: { name: "jarvis-codex", version: "1.0.0" }, capabilities: {},
  });
  check(init?.result?.protocolVersion === protocolVersion && asObject(init.result.capabilities).tools);
  await request({ jsonrpc: "2.0", method: "notifications/initialized" }, setup);
  const list = await send("tools/list", {});
  check(Array.isArray(list?.result?.tools));
  const definitions: ToolDefinition[] = list.result.tools.map(({ name, description, inputSchema }) =>
    ({ name, description, inputSchema }));
  return {
    definitions,
    async call(name, args, signal) {
      const reply = await send("tools/call", { name, arguments: args }, signal);
      const content = reply?.result?.content;
      const parts = Array.isArray(content) ? content.map(asObject) : [];
      const text = parts[0]?.type === "text" ? str(parts[0].text) : "";
      const picture = parts[1];
      if (!text || reply?.error || parts.length > 2) {
        return { success: false, text: JSON.stringify({ error: reply?.error?.message ?? "Invalid tool response" }) };
      }
      const success = reply?.result?.isError === false;
      if (success && picture) {
        const { type, data, mimeType } = picture;
        if (type !== "image" || typeof data !== "string" || data.length > 3_000_000 ||
            (mimeType !== "image/jpeg" && mimeType !== "image/png")) {
          return { success:false,text: JSON.stringify({ error:"Invalid image response" }) };
        }
        return { success, text, image:{ data, mimeType } };
      }
      return { success, text };
    },
  };
}
