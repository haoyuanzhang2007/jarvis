import { link, open, rm, realpath, lstat } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  atomic,
  missing,
  readBounded,
  regularFile,
  safeFolder,
} from "./folder";
import {
  type Store,
  type Rows,
  type Version,
  Vault,
  ensure,
  digest,
  pack,
  unpack,
  headSchema,
  json,
  chunkSize,
  SyncProblem,
} from "./vault";
import { references } from "./workspace";
import { isValidAssetKey } from "@/lib/asset-key";

import { Timeline, type Progress } from "@/lib/drive/timeline";
export type { Progress } from "@/lib/drive/timeline";
export class Archive extends Timeline {
  constructor(
    private vault: Vault,
    private store: Store,
    private cache: string,
    report: Progress,
  ) {
    super(digest, report);
  }
  protected async readObject(name: string) {
    return unpack(await this.get(name));
  }
  protected async writeObject(kind: "pack" | "version", data: unknown) {
    return this.put(kind, pack(data));
  }
  readonly activity: Record<string, string> = {};
  async heads() {
    const ids: Record<string, string> = {};
    const list = await this.store.heads();
    ensure(list.length <= 128, "collision");
    for (const name of list) {
      const bytes = this.vault.open(name, await this.store.get(name));
      const head = headSchema.parse(unpack(bytes));
      ids[name] = head.id;
      this.activity[name] = head.at;
    }
    return ids;
  }
  async publish(name: string, id: string, label?: string) {
    const at = new Date().toISOString();
    const body = pack({ id, at, label: label?.slice(0, 240) });
    this.activity[name] = at;
    await this.store.put(name, this.vault.seal(name, body));
  }
  // Cache immutable encrypted packs, never mutable device heads. A cache miss
  // can always be refetched. Attachments already live in local storage.
  private async get(name: string) {
    if (name.startsWith("blob-"))
      return this.vault.open(name, await this.store.get(name));
    const path = join(this.cache, name);
    try {
      return this.vault.open(name, await readBounded(path));
    } catch (e) {
      if (!missing(e) && !(e instanceof SyncProblem)) throw e;
    }
    const cipher = await this.store.get(name);
    const bytes = this.vault.open(name, cipher);
    await atomic(path, cipher);
    return bytes;
  }
  private receipts = new Set<string>();
  // Remember only a digest of the provider revision for acknowledged chunks.
  // On restart revalidate it before skipping any upload, even if the user
  // switched OneDrive folders. Clear receipts only after saving the cursor.
  private async uploadChunk(id: string, bytes: Buffer) {
    const name = "blob-" + id + ".jv";
    const path = join(this.cache, ".sent-" + id);
    if (this.store.revision) {
      this.receipts.add(path);
      const previous = await readBounded(path, 64).catch((e) => {
        if (!missing(e)) throw e;
        return null;
      });
      if (previous) {
        const revision = await this.store.revision(name);
        if (revision && previous.toString() === digest(revision)) return;
      }
    }
    const revision = await this.store.put(name, this.vault.seal(name, bytes));
    if (revision && this.store.revision) await atomic(path, digest(revision));
  }
  async clearReceipts() {
    for (const path of this.receipts)
      await rm(path, { force: true }).catch(() => undefined);
  }
  private async put(kind: "pack" | "version", bytes: Buffer) {
    const id = this.vault.id(kind, bytes);
    const name = kind + "-" + id + ".jv";
    const cipher = this.vault.seal(name, bytes);
    await this.store.put(name, cipher);
    await atomic(join(this.cache, name), cipher);
    return id;
  }
  async files(
    rows: Rows,
    folder: string,
    versions: Version[],
    local: Rows,
    checkExisting = false,
  ) {
    const names = references(rows);
    const owned = references(local);
    const known = new Set(
      versions.flatMap((v) => Object.values(v.files).flat()),
    );
    const files: Version["files"] = Object.create(null);
    if (!names.size) return files;
    const root = await realpath(folder);
    await safeFolder(root);
    let done = 0;
    for (const name of names) {
      ensure(isValidAssetKey("root/" + name) && name !== "." && name !== "..");
      const path = join(root, name);
      const choices = versions.flatMap((v) =>
        Object.hasOwn(v.files, name) ? [v.files[name]] : [],
      );
      const prior = choices[0];
      ensure(
        choices.every((ids) => json(ids) === json(prior)),
        "collision",
      );
      this.report("files", done++, names.size);
      const stat = await lstat(path).catch((e) => {
        if (missing(e)) return;
        throw e;
      });
      if (!stat) {
        ensure(prior, "attachment");
        const tmp = join(root, ".drive-" + randomUUID());
        const file = await open(tmp, "wx", 0o600);
        try {
          try {
            for (const id of prior) {
              const bytes = await this.get("blob-" + id + ".jv");
              ensure(bytes.length <= chunkSize);
              await file.writeFile(bytes);
            }
            await file.sync();
          } finally {
            await file.close();
          }
          // A concurrent upload must never be overwritten.
          await link(tmp, path);
        } finally {
          await rm(tmp, { force: true });
        }
        files[name] = prior;
      } else {
        ensure(stat.isFile() && stat.nlink === 1, "attachment");
        if (
          prior &&
          Object.hasOwn(versions[0].files, name) &&
          owned.has(name) &&
          !checkExisting &&
          Math.max(1, Math.ceil(stat.size / chunkSize)) === prior.length
        ) {
          files[name] = prior;
          continue;
        }
        const file = await regularFile(path);
        const chunks: string[] = [];
        try {
          const buffer = Buffer.alloc(chunkSize);
          let remaining = stat.size;
          do {
            const size = Math.min(buffer.length, remaining);
            for (let offset = 0; offset < size; ) {
              const { bytesRead } = await file.read(
                buffer,
                offset,
                size - offset,
                null,
              );
              ensure(bytesRead > 0, "busy");
              offset += bytesRead;
            }
            remaining -= size;
            const data = buffer.subarray(0, size);
            const id = this.vault.id("blob", data);
            if (prior) ensure(prior[chunks.length] === id, "collision");
            else if (!known.has(id)) {
              await this.uploadChunk(id, data);
              known.add(id);
            }
            chunks.push(id);
            ensure(chunks.length <= 8192, "large");
          } while (remaining);
          const end = await file.stat();
          ensure(
            end.size === stat.size &&
              end.mtimeMs === stat.mtimeMs &&
              end.ino === stat.ino,
            "busy",
          );
        } finally {
          await file.close();
        }
        ensure(!prior || prior.length === chunks.length, "collision");
        files[name] = chunks;
      }
    }
    return files;
  }
}
