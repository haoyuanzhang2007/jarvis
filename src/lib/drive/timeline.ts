import {
  indexSchema,
  ensure,
  SyncProblem,
  chunkSize,
  json,
  type Row,
  type Rows,
  type Version,
} from "./format";
const encoder = new TextEncoder();
export type Progress = (
  phase: "files" | "pages" | "merge",
  done: number,
  total: number,
) => void;
type Ref = Version["rows"][string];

/** Only the object transport and byte codec depend on the OS. */
export abstract class Timeline {
  private indexes = new Map<string, Version>();
  constructor(
    protected hash: (data: string) => string,
    protected report: Progress,
  ) {}
  protected abstract readObject(name: string): Promise<unknown>;
  protected abstract writeObject(
    kind: "pack" | "version",
    data: unknown,
  ): Promise<string>;
  async version(id: string) {
    let data = this.indexes.get(id);
    if (!data) {
      data = indexSchema.parse(await this.readObject("version-" + id + ".jv"));
      this.indexes.set(id, data);
    }
    return data;
  }
  // Newer commits link to all merged heads. Descend only to their common
  // ancestor, so a routine fast-forward needs no history scan.
  async common(left: string, right: string) {
    const queue = new Map<string, number>();
    queue.set(left, 1);
    queue.set(right, (queue.get(right) || 0) | 2);
    for (let count = 0; queue.size && count < 5000; count++) {
      let next = "",
        depth = -1;
      for (const id of queue.keys()) {
        const d = (await this.version(id)).depth;
        if (d > depth) {
          next = id;
          depth = d;
        }
      }
      const seen = queue.get(next)!;
      if (seen === 3) return next;
      queue.delete(next);
      for (const p of (await this.version(next)).parents) {
        const parent = await this.version(p);
        ensure(parent.depth < depth);
        queue.set(p, (queue.get(p) || 0) | seen);
      }
    }
    throw new SyncProblem("history");
  }
  async rows(v: Version, local: Rows) {
    const result: Rows = new Map();
    const packs = new Map<string, string[]>();
    for (const [key, [hash, id]] of Object.entries(v.rows)) {
      const row = local.get(key);
      if (row && this.hash(json(row)) === hash) {
        result.set(key, row);
        continue;
      }
      const list = packs.get(id) || [];
      list.push(key);
      packs.set(id, list);
    }
    let done = 0;
    for (const [id, keys] of packs) {
      this.report("pages", done++, packs.size);
      const rows = (await this.readObject("pack-" + id + ".jv")) as Record<
        string,
        Row
      >;
      for (const k of keys) {
        ensure(
          rows &&
            Object.hasOwn(rows, k) &&
            this.hash(json(rows[k])) === v.rows[k][0],
        );
        result.set(k, rows[k]);
      }
    }
    return result;
  }
  async write(rows: Rows, parents: string[], files: Version["files"]) {
    const old = await Promise.all(parents.map((id) => this.version(id)));
    const refs: Version["rows"] = {};
    let bytes = 0,
      chunk: Record<string, Row> = {};
    const flush = async () => {
      if (!bytes) return;
      const id = await this.writeObject("pack", chunk);
      for (const k of Object.keys(chunk)) refs[k][1] = id;
      bytes = 0;
      chunk = {};
    };
    let done = 0;
    for (const [k, row] of rows) {
      const data = json(row),
        hash = this.hash(data);
      const prior = old
        .map((v) => v.rows[k])
        .find((ref) => ref && ref[0] === hash);
      done++;
      if (prior) {
        refs[k] = prior;
        continue;
      }
      if (bytes >= chunkSize) {
        this.report("pages", done, rows.size);
        await flush();
      }
      const ref: Ref = [hash, ""];
      refs[k] = ref;
      chunk[k] = row;
      bytes += encoder.encode(data).byteLength;
    }
    await flush();
    if (
      old.length === 1 &&
      json(refs) === json(old[0].rows) &&
      json(files) === json(old[0].files)
    )
      return parents[0];
    const index: Version = {
      format: 1,
      parents: [...parents].sort(),
      depth: 1 + Math.max(-1, ...old.map((v) => v.depth)),
      rows: refs,
      files,
    };
    const id = await this.writeObject("version", indexSchema.parse(index));
    this.indexes.set(id, index);
    return id;
  }
}
