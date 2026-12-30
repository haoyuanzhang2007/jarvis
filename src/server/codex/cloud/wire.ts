import type { Readable, Writable } from "node:stream";

// One RPC conversation per SSH pipe. A limit on incomplete frames matters as
// much as the limit on JSON values (an untrusted peer may omit the newline).
const MAX_FRAME = 8 * 1024 * 1024;
export const protocol = "jarvis-cloud-1";

async function* frames(input: Readable) {
  let pending = "";
  let bytes = 0;
  for await (const chunk of input.setEncoding("utf8")) {
    const parts = String(chunk).split("\n");
    for (const [i, part] of parts.entries()) {
      bytes += Buffer.byteLength(part);
      if (bytes > MAX_FRAME) throw new Error("Oversized frame");
      pending += part;
      if (i < parts.length - 1) {
        const frame: unknown = JSON.parse(pending);
        pending = "";
        bytes = 0;
        yield frame;
      }
    }
  }
}

export function pipe(input: Readable, output: Writable) {
  const messages = frames(input);
  // Keep one read outstanding so EOF interrupts a model call even when no
  // tool is waiting for a reply. Handle an early rejection immediately.
  const take = () => messages.next().catch(() => ({ done: true, value: undefined }));
  let next = take();
  return {
    send(frame: object) {
      const line = JSON.stringify(frame);
      if (Buffer.byteLength(line) > MAX_FRAME || !output.writable) throw new Error("Invalid write");
      output.write(line + "\n");
    },
    async read(): Promise<Record<string, unknown>> {
      const { done, value } = await next;
      next = take();
      if (done || !value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid frame");
      return value as Record<string, unknown>;
    },
  };
}
export type Pipe = ReturnType<typeof pipe>;
