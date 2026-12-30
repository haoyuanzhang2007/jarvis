/** Compiled only for the isolated Linux unit. No database or local secrets. */
import { access } from "node:fs/promises";
import { CodexError, openBinary } from "../../src/server/codex/channel";
import { CodexSession, type ToolDefinition, type ToolReply } from "../../src/server/codex/session";
import { isEffort } from "../../src/lib/codex-model";
import { WebSearch } from "../../src/server/agent/web-search";
import { pipe, protocol } from "../../src/server/codex/cloud/wire";

const stop = new AbortController();
const abort = () => stop.abort();
process.stdin.on("end", abort).on("close", abort).on("error", abort);
process.stdout.on("error", abort);
process.on("SIGTERM", abort).on("SIGHUP", abort);
const { send, read } = pipe(process.stdin, process.stdout);
const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(292_000)]);
let session: CodexSession | undefined;

async function run() {
  // Authenticate only through the dedicated Linux CLI. Never accept a token
  // or a home directory from the client, even for account or usage checks.
  await access("/var/lib/jarvis-agent/auth.json").catch(() => { throw new CodexError("account"); });
  session = new CodexSession(await openBinary(signal, "/opt/jarvis-agent/bin/codex"), signal);
  send({ type: "checking" });
  await session.prepare();
  send({ type: "ready", protocol });
  const req = await read();
  if (req.type === "inspect") {
    send({ type: "status", status: await session.takeStatus() });
    return;
  }
  if (req.type !== "start" || typeof req.model !== "string" || !isEffort(req.effort) ||
      typeof req.system !== "string" || typeof req.input !== "string" ||
      (req.definitions !== undefined && !Array.isArray(req.definitions))) throw new CodexError("capability");
  const search = new WebSearch();
  let seq = 0;
  const tools = Array.isArray(req.definitions) ? {
    definitions: req.definitions as ToolDefinition[],
    async call(name: string, args: unknown, signal: AbortSignal) {
      const id = ++seq;
      send({ type: "tool", id, name, args });
      let reply = await read();
      // Only the Mac's scoped MCP adapter can grant a lookup. The search
      // requests and markup parsing stay here, on the same metered worker.
      if (name === "search_web" && reply.type === "lookup" && reply.id === id && typeof reply.query === "string") {
        const hits = await search.search(reply.query, signal).catch(() => []);
        send({ type: "hits", id, hits });
        reply = await read();
      }
      if (reply.type !== "reply" || reply.id !== id || !reply.result) throw new CodexError("capability");
      return reply.result as ToolReply;
    },
  } : undefined;
  const deadline = setTimeout(abort, tools ? 240_000 : 120_000);
  deadline.unref();
  for await (const delta of session.run({
    model: req.model, effort: req.effort, input: req.input, system: req.system,
    tools, signal: stop.signal,
    onAccepted: () => send({ type: "accepted" }),
    onProgress: req.progress ? event => send({ type: "progress", event }) : undefined,
    onUsage: (input, output) => send({ type: "usage", input, output }),
  })) send({ type: "text", delta });
  send({ type: "done" });
}

run().catch(error => {
  if (!stop.signal.aborted && process.stdout.writable)
    send({ type: "error", code: error instanceof CodexError ? error.code : "disconnected" });
}).finally(() => {
  session?.close();
  process.stdin.destroy();
  process.stdout.end();
});
