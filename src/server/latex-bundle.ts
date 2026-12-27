import { createHash, randomUUID } from "node:crypto";
import {
  lstat,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  statfs,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Tectonic's default v33 tlextras-2022.0r0. Only a known, locally pinned
// index can select a destination. We do not unpack archives, follow links,
// or accept package/URL/path parameters from an editor, model, or client.
const BUNDLE =
  "6ffe055852f8faf66c0acbe1a7fb27f87b869a90bad1204f3bf4d9683f597c7c";
const INDEX =
  "0fb434b0fa5fdebea7f767ed9c31939c99a780d6f95cd3f540aae55910bb5697";
const URL = "https://data1b.fullyjustified.net/tlextras-2022.0r0.tar";
const VERSION = '"d05e3fe386482141bf5a66dec029ef49-275"';
const SIZE = 2881562112;
const WINDOW = 8 * 1024 * 1024;
const LIMIT = 20 * 1024 * 1024;
export const fullMarker = "all-" + BUNDLE;
type File = { name: string; offset: number; size: number };

export function bundleEntries(data: Buffer) {
  if (createHash("sha256").update(data).digest("hex") !== INDEX)
    throw Error("version");
  const files: File[] = [];
  let header = 0;
  for (const line of data.toString("ascii").trimEnd().split("\n")) {
    const [name, at, length] = line.split(" ");
    const offset = Number(at),
      size = Number(length);
    if (
      !/^[a-z0-9_.-]{1,100}$/i.test(name) ||
      name === "." ||
      name === ".." ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      size + 512 > LIMIT ||
      offset !== header + 512
    )
      throw Error("version");
    files.push({ name, offset, size });
    header = offset + Math.ceil(size / 512) * 512;
  }
  if (
    header + 1024 !== SIZE ||
    files.length !== 134980 ||
    files.at(-1)?.name !== "SHA256SUM"
  )
    throw Error("version");
  return files;
}

// The proxy may ignore Range and send the entire archive. Validate headers
// first and cap bytes while streaming. A chunk is retried independently.
export async function bundleRange(
  begin: number,
  end: number,
  signal: AbortSignal,
): Promise<Buffer> {
  const length = end - begin;
  if (
    !Number.isSafeInteger(begin) ||
    !Number.isSafeInteger(end) ||
    begin < 0 ||
    end > SIZE ||
    length < 1 ||
    length > LIMIT
  )
    throw Error("version");
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    const timeout = AbortSignal.timeout(100_000);
    const stop = AbortSignal.any([signal, timeout]);
    try {
      const response = await fetch(URL, {
        method: "GET",
        mode: "cors",
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        signal: stop,
        headers: {
          Range: `bytes=${begin}-${end - 1}`,
          "If-Match": VERSION,
          "Accept-Encoding": "identity",
        },
      });
      const h = response.headers;
      if (
        response.status !== 206 ||
        h.get("etag") !== VERSION ||
        h.get("content-range") !== `bytes ${begin}-${end - 1}/${SIZE}` ||
        Number(h.get("content-length")) !== length ||
        !response.body
      ) {
        await response.body?.cancel();
        throw Error(
          [404, 412, 416, 200, 206].includes(response.status)
            ? "version"
            : "download",
        );
      }
      const result = Buffer.alloc(length);
      let received = 0;
      const reader = response.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (received + value.length > length) throw Error("version");
          result.set(value, received);
          received += value.length;
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      if (received !== length) throw Error("download");
      return result;
    } catch (e) {
      signal.throwIfAborted();
      if (e instanceof Error && e.message === "version") throw e;
      if (attempt >= 2) throw Error("download");
      await delay(600 * 2 ** attempt, undefined, { signal });
    }
  }
}

/** Each offset points immediately past its 512-byte tar header. The pinned
 * index supplies the name. No paths in downloaded bytes are ever used. */
export function fileBytes(chunk: Buffer, begin: number, file: File) {
  const start = file.offset - begin;
  const header = chunk.subarray(start - 512, start);
  if (
    start < 512 ||
    start + file.size > chunk.length ||
    header.length !== 512 ||
    ![0, 48].includes(header[156]) ||
    header.subarray(0, 100).toString("ascii").split("\0")[0] !== file.name ||
    parseInt(header.subarray(124, 136).toString("ascii"), 8) !== file.size
  )
    throw Error("version");
  return chunk.subarray(start, start + file.size);
}

export async function installBundle(
  cache: string,
  progress: (percent: number) => void,
  signal: AbortSignal,
) {
  const root = await realpath(cache);
  const data = join(root, "bundles", "data");
  const dir = join(data, BUNDLE);
  if ((await realpath(dir)) !== dir) throw Error("version");
  const index = join(data, BUNDLE + ".index");
  const file = await lstat(index);
  if (!file.isFile() || file.size !== 5143485) throw Error("version");
  const entries = bundleEntries(await readFile(index));
  const last = entries.at(-1)!;
  if (
    (
      await bundleRange(last.offset, last.offset + last.size, signal)
    ).toString() !== BUNDLE
  )
    throw Error("version");
  const local = new Set(await readdir(dir));
  const missing: File[] = [];
  let size = 0;
  for (let i = 0; i < entries.length; i += 24) {
    signal.throwIfAborted();
    const batch = entries.slice(i, i + 24);
    const included = await Promise.all(
      batch.map(async (file) => {
        if (!local.has(file.name)) return false;
        const stat = await lstat(join(dir, file.name));
        if (!stat.isFile()) throw Error("version");
        return stat.size === file.size;
      }),
    );
    for (const [j, entry] of batch.entries()) {
      if (included[j]) continue;
      missing.push(entry);
      size += Math.ceil(entry.size / 4096) * 4096;
    }
  }
  const disk = await statfs(dir);
  if (disk.bavail * disk.bsize < size + 512 * 1024 * 1024) throw Error("disk");
  const temp = join(dir, ".install-" + randomUUID());
  try {
    // Install atomically per file. Cancelling or restarting only loses the
    // current request. Already installed packages remain available offline.
    for (let i = 0; i < missing.length;) {
      const begin = missing[i].offset - 512;
      let j = i + 1;
      while (
        j < missing.length &&
        missing[j].offset + missing[j].size - begin <= WINDOW
      )
        j++;
      const last = missing[j - 1];
      const chunk = await bundleRange(begin, last.offset + last.size, signal);
      for (; i < j; i++) {
        signal.throwIfAborted();
        const entry = missing[i];
        const bytes = fileBytes(chunk, begin, entry);
        const path = join(dir, entry.name);
        // One pair of font names differs only by case in v33. On default
        // APFS the first of those files already serves both spellings.
        if (
          entry.name === "Cherokee.tfm" &&
          (await lstat(path).then(
            (s) => s.isFile(),
            () => false,
          ))
        )
          continue;
        await writeFile(temp, bytes, { flag: "wx", mode: 0o600 });
        await rename(temp, path);
      }
      progress(
        Math.min(99, Math.floor((100 * (last.offset + last.size)) / SIZE)),
      );
    }
    signal.throwIfAborted();
    await writeFile(join(root, fullMarker), "ok", { mode: 0o600 });
    progress(100);
  } finally {
    await rm(temp, { force: true });
  }
}
