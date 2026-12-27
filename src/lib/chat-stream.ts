import type { AgentStreamEvent } from "./agent-changes";

/** Existing text providers retain their wire format. Agent events are framed
 * separately so a model answer cannot impersonate a trusted change receipt. */
export async function consumeChat(response: Response, emit: (event: AgentStreamEvent) => void) {
  const reader = response.body?.getReader();
  if (!reader) return;
  const structured = response.headers.get("content-type")?.startsWith("application/x-ndjson");
  const decoder = new TextDecoder();
  let buffered = "";
  let ended = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      const text = done ? decoder.decode() : decoder.decode(value, { stream: true });
      if (structured) {
        buffered += text + (done ? "\n" : "");
        let cut;
        while ((cut = buffered.indexOf("\n")) !== -1) {
          const line = buffered.slice(0, cut);
          buffered = buffered.slice(cut + 1);
          if (!line.trim()) continue;
          const frame = JSON.parse(line) as AgentStreamEvent;
          if (frame.type === "end") ended = true;
          emit(frame);
        }
      } else if (text) {
        emit({ type: "text", delta: text });
      }
      if (done) break;
    }
    if (structured && !ended) throw new Error("The answer was interrupted.");
  } finally {
    reader.releaseLock();
  }
}
