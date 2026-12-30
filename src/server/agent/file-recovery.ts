import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  rmdir,
  unlink,
  writeFile,
} from "node:fs/promises";
import { windowsHost } from "@/lib/desktop-host";
import { privateEntry, openPrivateFile } from "../desktop-files";
import { basename, join, isAbsolute } from "node:path";
import { attachmentFormat } from "@/lib/agent-files";
import { localMode } from "@/lib/local-mode";
import { asObject, check, str, ToolError, type Actor } from "./common";

const token = /^[a-f0-9]{64}$/;
const pending = /^[a-f0-9]{64}\.pending$/;
const active = /^([1-9]\d{0,9})-([a-f0-9]{64})\.copy$/;
const archived = /^([a-f0-9]{64})\.recovery$/;
const unavailable = "The file recovery copy is unavailable.";
const locked =
  "A previous change is still being saved. Try again after it finishes.";
const key = () => randomBytes(32).toString("hex");

export async function attachmentFolder() {
  const data = process.env.LATENT_DATA_DIR;
  check(
    localMode() &&
      data &&
      isAbsolute(data) &&
      (windowsHost() ? process.env.JARVIS_PRIVATE_FILES === "1" : process.getuid && constants.O_NOFOLLOW),
    unavailable,
  );
  const root = await realpath(data);
  const grants = join(root, "agent-attachments");
  const dir = await lstat(grants);
  check(
    dir.isDirectory() && privateEntry(dir) && (await realpath(grants)) === grants,
    unavailable,
  );
  return { root, grants };
}

async function syncDirectory(path: string) {
  // Windows cannot fsync a directory through libuv. Each recovery file
  // itself is still written with flush:true before touching an original.
  if (windowsHost()) return;
  const dir = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_DIRECTORY,
  );
  try {
    await dir.sync();
  } finally {
    await dir.close();
  }
}

function alive(pid: number) {
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

/** Never write to a user's file while detecting a crash. Keep the prior
 * bytes separately. A unique child name prevents two cleanup attempts from
 * moving a newer transaction's copy if a writer re-acquires the directory. */
async function recover(folder: string, name: string) {
  check(pending.test(name), unavailable);
  const lock = join(folder, name);
  const meta = await lstat(lock);
  check(
    meta.isDirectory() &&
      privateEntry(meta),
    unavailable,
  );
  const entries = await readdir(lock);
  if (!entries.length) {
    // A crash before creating the copy cannot have touched the original.
    if (Date.now() - meta.mtimeMs > 30_000) await rmdir(lock);
    return;
  }
  const match = active.exec(entries[0]);
  if (entries.length !== 1 || !match || alive(Number(match[1]))) return;
  const copy = join(lock, entries[0]);
  const stat = await lstat(copy);
  check(
    stat.isFile() &&
      stat.nlink === 1 &&
      privateEntry(stat),
    unavailable,
  );
  await keep(folder, lock, copy);
}

async function keep(folder: string, lock: string, copy: string) {
  await rename(copy, join(folder, key() + ".recovery"));
  await syncDirectory(folder);
  await rmdir(lock);
}

/** The recovery copy and lock exist for the full DB commit interval. Never
 * persist the absolute source path or a reusable grant in a recovery copy. */
export async function reserveCopy(
  folder: string,
  identity: string,
  actor: Actor,
  name: string,
  bytes: Buffer,
) {
  check(token.test(identity) && basename(name) === name, unavailable);
  const entry = identity + ".pending";
  const lock = join(folder, entry);
  const acquire = () => mkdir(lock, { mode: 0o700 });
  try {
    await acquire();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST")
      throw new ToolError(unavailable);
    try {
      await recover(folder, entry);
      await acquire();
    } catch {
      throw new ToolError(locked);
    }
  }
  const file = join(lock, process.pid + "-" + key() + ".copy");
  try {
    const data = {
      workspaceId: actor.workspaceId,
      userId: actor.userId,
      name,
      createdAt: Date.now(),
      before: bytes.toString("base64"),
    };
    await writeFile(file, JSON.stringify(data), {
      mode: 0o600,
      flag: "wx",
      flush: true,
    });
    await syncDirectory(lock);
    await syncDirectory(folder);
  } catch {
    await unlink(file).catch(() => {});
    await rmdir(lock).catch(() => {});
    throw new ToolError(
      "The original could not be backed up. No changes were made.",
    );
  }
  return {
    async discard() {
      await unlink(file);
      await rmdir(lock);
    },
    async preserve() {
      await keep(folder, lock, file);
    },
  };
}

async function readCopy(folder: string, owner: Actor, id: string) {
  check(token.test(id), unavailable);
  const file = await openPrivateFile(join(folder, id + ".recovery"));
  try {
    const stat = await file.stat();
    check(
      stat.isFile() &&
        stat.nlink === 1 &&
        privateEntry(stat) &&
        stat.size <= 4 * 1024 * 1024 + 16384,
      unavailable,
    );
    const data = asObject(JSON.parse(await file.readFile("utf8")));
    const name = str(data.name),
      before = str(data.before);
    check(
      data.workspaceId === owner.workspaceId &&
        data.userId === owner.userId &&
        Number.isSafeInteger(data.createdAt) &&
        name === basename(name) &&
        attachmentFormat(name) &&
        !name.startsWith(".") &&
        !/[\p{Cc}\p{Cf}]/u.test(name),
      unavailable,
    );
    const bytes = Buffer.from(before, "base64");
    check(
      bytes.toString("base64") === before && bytes.length <= 3 * 1024 * 1024,
      unavailable,
    );
    return { name, bytes, createdAt: Number(data.createdAt) };
  } finally {
    await file.close();
  }
}

export type RecoverySummary = {
  id: string;
  name: string;
  createdAt: number;
  size: number;
};
export async function recoveryList(owner: Actor) {
  const rows: RecoverySummary[] = [];
  const paths = await attachmentFolder().catch(() => null);
  if (!paths) return rows;
  const { grants } = paths;
  for (const entry of await readdir(grants)) {
    if (pending.test(entry)) await recover(grants, entry).catch(() => {});
  }
  for (const entry of await readdir(grants)) {
    const id = archived.exec(entry)?.[1];
    if (!id) continue;
    const copy = await readCopy(grants, owner, id).catch(() => null);
    if (copy)
      rows.push({
        id,
        name: copy.name,
        createdAt: copy.createdAt,
        size: copy.bytes.length,
      });
  }
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export async function recoveryDownload(owner: Actor, id: string) {
  const { grants } = await attachmentFolder();
  const { name, bytes } = await readCopy(grants, owner, id);
  const suffix = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  const extension = ["markdown", "mdown"].includes(suffix) ? "md" : suffix;
  const title = Array.from(
    name.slice(0, name.lastIndexOf(".")).replace(/[^\p{L}\p{N}_ -]/gu, "-"),
  )
    .slice(0, 36)
    .join("");
  return {
    bytes,
    name: "Recovered-" + (title || "document") + "." + extension,
  };
}

export async function discardRecovery(owner: Actor, id: string) {
  const { grants } = await attachmentFolder();
  await readCopy(grants, owner, id);
  await unlink(join(grants, id + ".recovery"));
}
