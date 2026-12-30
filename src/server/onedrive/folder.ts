import { constants } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readdir,
  rename,
  rm,
  realpath,
} from "node:fs/promises";
import { homedir } from "node:os";
import nativePaths, { join, resolve, win32 } from "node:path";
import { supportsDesktopServices, windowsHost } from "@/lib/desktop-host";
import { randomUUID } from "node:crypto";
import {
  ensure,
  digest,
  objectPattern,
  maxObject,
  SyncProblem,
  type Store,
} from "./vault";

export const missing = (e: unknown) =>
  (e as NodeJS.ErrnoException)?.code === "ENOENT";
export async function atomic(path: string, body: string | Buffer) {
  const tmp = path + "." + randomUUID() + ".part";
  const file = await open(tmp, "wx", 0o600);
  try {
    try {
      await file.writeFile(body);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(tmp, path);
  } finally {
    await rm(tmp, { force: true }).catch(() => undefined);
  }
}
// NTFS has no O_NOFOLLOW. Check both sides of open, including the
// file identity, and reject aliases/junctions before consuming any bytes.
export async function regularFile(path: string) {
  const windows = windowsHost();
  const before = windows ? await lstat(path, { bigint: true }) : undefined;
  if (before) {
    ensure(before.isFile() && !before.isSymbolicLink());
    ensure(samePath(await realpath(path), path));
  }
  const file = await open(
    path,
    windows
      ? "r"
      : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    if (before) {
      const opened = await file.stat({ bigint: true });
      ensure(
        opened.isFile() &&
          before.dev === opened.dev &&
          before.ino === opened.ino,
      );
    }
    return file;
  } catch (error) {
    await file.close();
    throw error;
  }
}
export async function readBounded(path: string, limit = maxObject) {
  const file = await regularFile(path);
  try {
    const stat = await file.stat();
    ensure(stat.isFile() && stat.size <= limit);
    const bytes = await file.readFile();
    ensure(bytes.length === stat.size);
    return bytes;
  } finally {
    await file.close();
  }
}
function samePath(real: string, requested: string) {
  return windowsHost()
    ? real.toLowerCase() === resolve(requested).toLowerCase()
    : real === resolve(requested);
}
export async function safeFolder(path: string, create = false) {
  if (create)
    await mkdir(path, { mode: 0o700 }).catch((e) => {
      if (e.code !== "EEXIST") throw e;
    });
  ensure(
    (await lstat(path)).isDirectory() && samePath(await realpath(path), path),
    "folder",
  );
}
// The renderer sees a label, never an arbitrary destination path. Include a
// stable suffix on Windows so moving or removing a second account cannot
// silently redirect the existing workspace into a different folder.
export function windowsMounts(env: Readonly<Record<string, string | undefined>>, paths = win32) {
  const accounts = new Map<string, string>();
  let extra: unknown = [];
  try {
    extra = JSON.parse(env.JARVIS_ONEDRIVE_ACCOUNTS || "[]");
  } catch {
    /* Optional accounts from the desktop process. */
  }
  const roots = [
    env.OneDrive,
    env.OneDriveConsumer,
    env.OneDriveCommercial,
    ...(Array.isArray(extra) ? extra.slice(0, 16) : []),
  ];
  const seen = new Set<string>();
  for (const value of roots) {
    if (
      typeof value !== "string" ||
      !paths.isAbsolute(value) ||
      (paths.sep === "\\" && !/^[a-z]:[\\/]/i.test(value)) ||
      /[\u0000-\u001f]/.test(value) ||
      value.split(/[\\/]/).includes("..")
    )
      continue;
    const path = paths.resolve(value);
    const key = path.toLowerCase();
    if (seen.has(key) || paths.parse(path).root === path) continue;
    const name = paths.basename(path);
    if (!name || name.length > 255 || /[:*?"<>|]|[. ]$/.test(name)) continue;
    seen.add(key);
    accounts.set(name + " · " + digest(key).slice(0, 12), path);
  }
  return accounts;
}

async function locations() {
  const result = new Map<string, string>();
  if (!supportsDesktopServices()) return result;
  if (windowsHost()) {
    for (const [name, root] of windowsMounts(process.env, nativePaths)) {
      if (
        await safeFolder(root).then(
          () => true,
          () => false,
        )
      )
        result.set(name, root);
    }
  } else {
    const cloud = join(homedir(), "Library", "CloudStorage");
    const dirs = await readdir(cloud, { withFileTypes: true }).catch(() => []);
    for (const d of dirs) {
      if (d.isDirectory() && /^OneDrive(?:-|$)/i.test(d.name))
        result.set(d.name, join(cloud, d.name));
    }
  }
  return result;
}
export async function mounts() {
  return [...(await locations()).keys()].sort();
}
export async function desktopFolder(
  mount: string,
  space: string,
  create: boolean,
) {
  const root = (await locations()).get(mount);
  ensure(root, "folder");
  return folderStore(root, space, create);
}
export async function folderStore(
  root: string,
  space: string,
  create: boolean,
): Promise<Store> {
  ensure(/^Jarvis-[a-f0-9]{32}$/.test(space));
  const base = join(root, space);
  try {
    await safeFolder(root);
    await safeFolder(base, create);
    for (const group of ["heads", "objects"])
      await safeFolder(join(base, group), create);
  } catch (e) {
    if (missing(e)) throw new SyncProblem("missing");
    throw e;
  }
  async function pathFor(name: string) {
    ensure(objectPattern.test(name));
    const dir = join(base, name.startsWith("head-") ? "heads" : "objects");
    await safeFolder(dir);
    return join(dir, name);
  }
  async function revision(name: string) {
    try {
      const info = await lstat(await pathFor(name), { bigint: true });
      ensure(info.isFile(), "collision");
      return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(
        "/",
      );
    } catch (e) {
      if (missing(e)) return;
      throw e;
    }
  }
  return {
    revision,
    async heads() {
      const dir = join(base, "heads");
      await safeFolder(dir);
      const list = await readdir(dir);
      ensure(
        !list.some(
          (n) =>
            n.startsWith("head-") &&
            n.endsWith(".jv") &&
            !objectPattern.test(n),
        ),
        "collision",
      );
      return list.filter((n) => n.startsWith("head-") && objectPattern.test(n));
    },
    async get(name) {
      try {
        return await readBounded(await pathFor(name));
      } catch (e) {
        if (missing(e)) throw new SyncProblem("incomplete");
        throw e;
      }
    },
    async put(name, bytes) {
      await atomic(await pathFor(name), bytes);
      if (name.startsWith("blob-")) return revision(name);
    },
  };
}
