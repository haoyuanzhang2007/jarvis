import type { JSONContent } from "@tiptap/core";
import { MIN_WINDOW_BLOCKS } from "@/lib/document-chunks";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import {
  MAX_PARTS,
  PAGE_SIZE,
  type Directory,
  type Part,
} from "@/lib/document-directory";

type Ref = { index: number; math: boolean; width: number };
type Envelope = { revision: string; parts: Part[] };

// Use the same stable addresses regardless of how a legacy import arrived.
// Only the editor seed receives IDs. The original snapshot still supplies
// the save precondition, and opening a page never writes it back.
const address = (page: string, index: number) => "blk_" + page + "_" + index;
function addressedRows(page: string, rows: JSONContent[]) {
  return rows.map((row, index) => ({
    ...row, attrs: { ...row.attrs, id: address(page, index) },
  }));
}

export function addressImportedDocument(page: string, input: unknown) {
  const doc = input as JSONContent | null;
  if (doc?.type !== "doc" || !Array.isArray(doc.content) ||
      doc.content.length < MIN_WINDOW_BLOCKS ||
      doc.content.some(row => !row?.type || row.attrs?.id != null)) return input;
  return { ...doc, content: addressedRows(page, doc.content) };
}

// Per mount. Never reuse mutable state across pages, actors or revisions.
// Only a reference to an actual seed node is deferred. An empty paragraph
// made by the user, even with the same id, is a real edit.
export class DocumentParts {
  readonly seed: JSONContent;
  private readonly anonymous: boolean;
  private readonly indices = new Map<string, Ref>();
  private readonly refs = new WeakMap<PMNode, Ref>();
  private readonly stored = new Map<number, JSONContent[]>();
  private readonly nodes = new Map<number, PMNode>();
  private readonly pending = new Map<number, Promise<void>>();
  private readonly headers: Record<string, string>;
  private readonly total: number;
  private captured?: PMNode;
  private original?: string;
  private replaced = false;

  constructor(
    workspace: string,
    page: string,
    head: JSONContent,
    readonly directory: Directory,
  ) {
    const { count, slots } = directory;
    if (
      head.type !== "doc" ||
      head.content?.length !== PAGE_SIZE ||
      count !== PAGE_SIZE + slots.length
    )
      throw Error("Invalid document directory");
    this.headers = { "x-latent-workspace": workspace, "x-latent-page": page };
    this.total = Math.ceil(count / PAGE_SIZE);
    this.stored.set(0, head.content);
    this.anonymous = slots.some(slot => Array.isArray(slot) && slot[0] === null);
    const content = head.content.slice();
    for (const slot of slots) {
      if (Array.isArray(slot)) {
        const [storedId, hint] = slot;
        const id = storedId ?? address(page, content.length);
        this.indices.set(id, {
          index: content.length,
          math: hint < 0,
          width: Math.abs(hint),
        });
        content.push({ type: "paragraph", attrs: { id } });
      } else content.push(slot);
    }
    this.seed = {
      ...head,
      content: this.anonymous ? addressedRows(page, content) : content,
    };
  }

  capture(doc: PMNode) {
    if (this.captured === doc) return;
    const extraCaret = doc.childCount === this.directory.count + 1 &&
      this.seed.content?.at(-1)?.type !== "paragraph" &&
      doc.lastChild?.type.name === "paragraph" && !doc.lastChild.content.size;
    if (doc.childCount !== this.directory.count && !extraCaret)
      throw Error("Invalid document layout");
    doc.forEach((node, _, index) => {
      const slot = this.indices.get(node.attrs.id);
      if (!slot) return;
      if (
        index !== slot.index ||
        node.type.name !== "paragraph" ||
        node.childCount
      )
        throw Error("Mismatched document slot");
      this.refs.set(node, slot);
    });
    this.captured = doc;
  }
  ref(node: PMNode) {
    return this.refs.get(node);
  }
  // A full, committed external edit has a different revision. A later save
  // must never try to read or resurrect slots belonging to its predecessor.
  replaceBase() {
    this.replaced = true;
  }
  get ready() {
    return this.replaced || this.stored.size === this.total;
  }
  private url(start: number, count: number) {
    const query = new URLSearchParams({
      revision: this.directory.revision,
      start: String(start),
      count: String(count),
    });
    return "/api/desktop/document/parts?" + query;
  }
  private accept(start: number, count: number, { revision, parts }: Envelope) {
    if (
      revision !== this.directory.revision ||
      !Array.isArray(parts) ||
      parts.length !== count
    )
      throw Error("Document revision changed");
    parts.forEach(({ part, body }, i) => {
      const offset = part * PAGE_SIZE;
      if (
        part !== start + i ||
        !Array.isArray(body) ||
        body.length !== Math.min(PAGE_SIZE, this.directory.count - offset)
      )
        throw Error("Invalid document part");
      body.forEach((row, k) => {
        const expected = this.seed.content![offset + k];
        if (this.anonymous ? row.attrs?.id != null || row.type !== expected.type
          : expected.attrs?.id !== row.attrs?.id)
          throw Error("Invalid document order");
      });
    });
    for (const { part, body } of parts) this.stored.set(part, body);
  }
  private async read(start: number, count: number) {
    const result = await fetch(this.url(start, count), {
      cache: "no-store",
      mode: "same-origin",
      headers: this.headers,
      signal: AbortSignal.timeout(15000),
    });
    if (!result.ok) throw Error("Document unavailable");
    this.accept(start, count, await result.json());
  }
  // One bounded request covers adjacent misses. Multiple overlapping calls
  // share pending ranges. Failed reads can be retried without poisoning cache.
  load(from = 0, to = this.directory.count - 1) {
    const reads = new Set<Promise<void>>();
    const end = Math.min(this.total, Math.floor(to / PAGE_SIZE) + 1);
    for (let i = Math.max(1, Math.floor(from / PAGE_SIZE)); i < end; ) {
      if (this.stored.has(i)) {
        i++;
        continue;
      }
      const hit = this.pending.get(i);
      if (hit) {
        reads.add(hit);
        i++;
        continue;
      }
      const start = i++;
      while (
        i < end &&
        i - start < MAX_PARTS &&
        !this.stored.has(i) &&
        !this.pending.has(i)
      )
        i++;
      const stop = i;
      const request = this.read(start, stop - start).finally(() => {
        for (let j = start; j < stop; j++) this.pending.delete(j);
      });
      for (let j = start; j < stop; j++) this.pending.set(j, request);
      reads.add(request);
    }
    return reads.size ? Promise.all(reads) : undefined;
  }
  // Printing and the editor's synchronous export/selection APIs have no
  // await point. Normal scroll, focus, typing and saving never use this path.
  readForCommand() {
    if (this.ready) return;
    for (let i = 1; i < this.total; ) {
      if (this.stored.has(i)) {
        i++;
        continue;
      }
      const start = i++;
      while (i < this.total && i - start < MAX_PARTS && !this.stored.has(i))
        i++;
      const request = new XMLHttpRequest();
      request.open("GET", this.url(start, i - start), false);
      for (const [key, val] of Object.entries(this.headers))
        request.setRequestHeader(key, val);
      request.send();
      if (request.status !== 200) throw Error("Document unavailable");
      this.accept(start, i - start, JSON.parse(request.responseText));
    }
  }
  resolve(node: PMNode) {
    const ref = this.refs.get(node);
    if (!ref) return node;
    const { index } = ref;
    const hit = this.nodes.get(index);
    if (hit) return hit;
    const row = this.stored.get(Math.floor(index / PAGE_SIZE))?.[
      index % PAGE_SIZE
    ];
    if (!row) return;
    const actual = node.type.schema.nodeFromJSON(this.anonymous
      ? { ...row, attrs: { ...row.attrs, id: node.attrs.id } }
      : row);
    this.nodes.set(index, actual);
    return actual;
  }
  baseline() {
    if (this.replaced || !this.ready) throw Error("Missing original document");
    return (this.original ??= JSON.stringify({
      ...this.seed,
      content: Array.from(
        { length: this.total },
        (_, i) => this.stored.get(i)!,
      ).flat(),
    }));
  }
  // Materialize an immutable snapshot without mounting offscreen node views.
  complete(doc: PMNode) {
    if (!this.ready) throw Error("Incomplete document");
    return doc.copy(
      Fragment.fromArray(
        doc.content.content.map((node) => {
          const resolved = this.resolve(node);
          if (!resolved) throw Error("Missing block");
          return resolved;
        }),
      ),
    );
  }
}
