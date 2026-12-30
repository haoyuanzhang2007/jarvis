import { documentSeed } from "./document-wire";
import type { DocumentSeed } from "./document-wire";

export const FIRST_BLOCKS = 80;
export const BLOCKS_PER_CHUNK = 128;
export const MIN_WINDOW_BLOCKS = 256;

type Doc = { type: "doc"; content: unknown[] };
export type DocumentStream = {
  head: string;
  count: number;
  tail: ReadableStream<string>;
};
export type RouteSeed = DocumentSeed | DocumentStream;

// Stream one immutable, authorized read through Flight. The head belongs to
// the initial route, not to a second query that can race a save in another
// window. Never concatenate slices from separate revisions.
export function routeSeed(value: unknown, localOwner: boolean): RouteSeed {
  const doc = value as Doc | null;
  if (!localOwner || doc?.type !== "doc" || !Array.isArray(doc.content) ||
      doc.content.length < MIN_WINDOW_BLOCKS) return documentSeed(value, localOwner);
  const count = doc.content.length;
  let start = FIRST_BLOCKS;
  return {
    head: JSON.stringify({ ...doc, content: doc.content.slice(0, start) }),
    count,
    tail: new ReadableStream<string>({
      pull(controller) {
        const end = Math.min(count, start + BLOCKS_PER_CHUNK);
        controller.enqueue(JSON.stringify([start, doc.content.slice(start, end)]));
        start = end;
        if (start === count) controller.close();
      },
    }, { highWaterMark: 0 }),
  };
}

// A restored App Router entry can use the same single-consumer stream.
// Share the result for this stream only, never by user, URL or page ID.
const pending = new WeakMap<ReadableStream<string>, Promise<Doc>>();
export function collectDocument(seed: DocumentStream) {
  const hit = pending.get(seed.tail);
  if (hit) return hit;
  const request = collect(seed);
  pending.set(seed.tail, request);
  return request;
}

async function collect({ head, count, tail }: DocumentStream): Promise<Doc> {
  const doc = JSON.parse(head) as Doc;
  if (doc.type !== "doc" || doc.content?.length !== FIRST_BLOCKS ||
      !Number.isSafeInteger(count) || count < MIN_WINDOW_BLOCKS)
    throw Error("Invalid document prefix");
  const reader = tail.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const [offset, items] = JSON.parse(value);
      if (offset !== doc.content.length || !Array.isArray(items) ||
          !items.length || items.length !== Math.min(count - offset, BLOCKS_PER_CHUNK))
        throw Error("Out-of-order document chunk");
      doc.content.push(...items);
    }
    if (doc.content.length !== count) throw Error("Incomplete document stream");
    return doc;
  } finally {
    reader.releaseLock();
  }
}
