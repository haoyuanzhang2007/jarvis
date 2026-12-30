import { mkdir, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { encryptSecret, decryptSecret } from "@/lib/secrets";
import { prisma } from "@/lib/db";
import { localMode } from "@/lib/local-mode";
import {
  atomic,
  desktopFolder,
  missing,
  mounts,
  readBounded,
  safeFolder,
} from "./folder";
import {
  Backoff,
  deviceLogin,
  graphStore,
  pollLogin,
  type Challenge,
  type GraphLogin,
} from "./graph";
import { synchronize, type Cursor } from "./sync";
import {
  digest,
  json,
  headSchema,
  indexSchema,
  unpack,
  ensure,
  keyPattern,
  SyncProblem,
  Vault,
} from "./vault";
import type { Scope } from "./workspace";
import type { Conflict } from "./merge";
import type { Progress } from "./archive";

export const command = z.strictObject({
  workspaceId: z.string().regex(/^[\w-]{1,120}$/),
  action: z.enum([
    "status",
    "accounts",
    "authorize",
    "poll",
    "preview",
    "connect",
    "pause",
    "resume",
    "disconnect",
    "run",
    "check",
  ]),
  client: z.string().max(64).optional(),
  mount: z.string().max(300).optional(),
  previewToken: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  recovery: z.string().regex(keyPattern).optional(),
  create: z.boolean().optional(),
  choices: z
    .record(z.string().regex(/^[a-f0-9]{64}$/), z.enum(["local", "remote"]))
    .optional(),
});
type Command = z.infer<typeof command>;
type Config = {
  key: string;
  device: string;
  workspace: string;
  paused: boolean;
  creating: boolean;
  mount?: string;
  login?: GraphLogin;
  cursor: Cursor;
};
type Runtime = {
  busy?: boolean;
  problem?: string;
  retry?: number;
  conflicts?: Conflict[];
  progress?: Parameters<Progress>;
  at?: number;
  challenge?: Challenge;
  login?: GraphLogin;
  authorizedUntil?: number;
};
const globalSync = globalThis as typeof globalThis & {
  jarvisDrives?: Map<string, Runtime>;
};
const sessions = (globalSync.jarvisDrives ??= new Map<string, Runtime>());

async function localState(scope: Scope) {
  const root = process.env.LATENT_DATA_DIR;
  ensure(root && localMode() && !process.env.S3_BUCKET, "disabled");
  const folder = join(await realpath(root), "onedrive");
  const file = join(folder, scope.workspaceId + ".bin");
  let config: Config | undefined;
  try {
    await safeFolder(folder);
    const text = decryptSecret(
      (await readBounded(file, 512 * 1024)).toString("utf8"),
    );
    ensure(text, "locked");
    config = JSON.parse(text);
    ensure(config?.workspace === scope.workspaceId, "locked");
  } catch (e) {
    if (!missing(e)) throw e;
  }
  return {
    config,
    async save(data: Config) {
      await safeFolder(folder, true);
      await atomic(file, encryptSecret(JSON.stringify(data)));
    },
    remove: () => rm(file, { force: true }),
    async cache(space: string) {
      const path = join(folder, space);
      await safeFolder(folder, true);
      await safeFolder(path, true);
      return path;
    },
  };
}
function problem(err: unknown) {
  if (err instanceof SyncProblem) return err.code;
  if (err instanceof z.ZodError) return "damaged";
  const code = String((err as NodeJS.ErrnoException)?.code);
  if (code === "ENOSPC") return "quota";
  if (code === "P2034" || code === "P2025") return "busy";
  if (code === "P2002") return "collision";
  if (["EACCES", "EPERM", "ENOTDIR", "ENOENT", "ELOOP"].includes(code))
    return "folder";
  if (code.startsWith("P2")) return "database";
  return "network";
}
export async function driveCommand(scope: Scope, cmd: Command) {
  ensure(scope.workspaceId === cmd.workspaceId, "access");
  const rt = sessions.get(scope.workspaceId) ?? {};
  sessions.set(scope.workspaceId, rt);
  if (rt.authorizedUntil && Date.now() >= rt.authorizedUntil)
    rt.login = undefined;
  if (rt.challenge && Date.now() >= rt.challenge.end) rt.challenge = undefined;
  const action = cmd.action;
  const read = action === "status" || action === "accounts";
  // Take the writer lock before reading disk. A delayed poll must not
  // reconnect a workspace immediately after the user disconnected it.
  const locked = !read && !rt.busy;
  if (locked) rt.busy = true;
  const state = await localState(scope).catch((e) => {
    if (locked) rt.busy = false;
    throw e;
  });
  let cfg = state.config;
  function status() {
    const c = cfg?.cursor;
    return {
      linked: !!cfg,
      mount: cfg?.mount,
      paused: cfg?.paused,
      drive: cfg?.mount ? "folder" : "graph",
      pages: c?.pages,
      files: c?.files,
      devices: c?.seen ? Object.keys(c.seen).length : 0,
      activity: Object.entries(c?.activity ?? {})
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, at]) => ({
          here: name === "head-" + c?.device + ".jv",
          at,
        })),
      at: rt.at ?? c?.at,
      problem: rt.problem,
      busy: !!rt.busy,
      progress: rt.progress,
      retry: rt.retry,
      conflicts: rt.conflicts,
    };
  }
  if (action === "status") return status();
  if (action === "accounts") return { ...status(), mounts: await mounts() };
  if (!locked)
    return { ...status(), ...(action === "run" ? {} : { issue: "busy" }) };
  let applied: string[] | undefined;
  try {
    if (action === "authorize") {
      ensure(cmd.client, "client");
      rt.login = undefined;
      rt.challenge = await deviceLogin(cmd.client);
      const { code, interval, end } = rt.challenge;
      return { code, interval, end };
    }
    if (action === "poll") {
      ensure(rt.challenge, "expired");
      const login = await pollLogin(rt.challenge);
      if (!login) return { waiting: true, interval: rt.challenge.interval };
      rt.challenge = undefined;
      if (cfg?.login) {
        ensure(cfg.login.client === login.client, "client");
        login.root = cfg.login.root;
        await graphStore(
          login,
          new Vault(cfg.key).name,
          cfg.creating,
          async () => {},
        );
        cfg.login = login;
        await state.save(cfg);
        rt.problem = undefined;
      } else {
        rt.login = login;
        rt.authorizedUntil = Date.now() + 15 * 60000;
      }
      return { authorized: true };
    }
    if (action === "disconnect") {
      await state.remove();
      sessions.delete(scope.workspaceId);
      return { linked: false };
    }
    if (action === "pause" || action === "resume") {
      ensure(cfg, "disabled");
      cfg.paused = action === "pause";
      await state.save(cfg);
    } else if (action === "connect" || action === "preview") {
      if (action === "preview") ensure(cmd.create === false, "invalid");
      ensure(!cfg && cmd.recovery && typeof cmd.create === "boolean", "key");
      const vault = new Vault(cmd.recovery);
      const device = randomBytes(16).toString("hex");
      const mount = cmd.mount;
      const login = mount ? undefined : rt.login;
      ensure(
        mount || (login && Date.now() < (rt.authorizedUntil ?? 0)),
        "auth",
      );
      const store = mount
        ? await desktopFolder(mount, vault.name, cmd.create)
        : await graphStore(login!, vault.name, cmd.create, async () => {});
      const names = await store.heads();
      if (cmd.create) ensure(!names.length, "collision");
      else {
        ensure(names.length, "missing");
        ensure(names.length <= 128, "collision");
        const markers = [];
        for (const n of names.sort()) {
          markers.push(
            headSchema.parse(unpack(vault.open(n, await store.get(n)))),
          );
        }
        const token = digest(json([scope.workspaceId, vault.name, markers]));
        if (action === "preview") {
          const latest = markers.sort((a, b) => b.at.localeCompare(a.at))[0];
          const indexName = "version-" + latest.id + ".jv";
          const index = indexSchema.parse(
            unpack(vault.open(indexName, await store.get(indexName))),
          );
          const localPages = await prisma.page.count({
            where: { workspaceId: scope.workspaceId, deletedAt: null },
          });
          return {
            preview: {
              token,
              localName: scope.name,
              localPages,
              remoteName: latest.label,
              remoteAt: latest.at,
              remotePages: Object.keys(index.rows).filter((k) =>
                k.startsWith("page:"),
              ).length,
              remoteFiles: Object.keys(index.files).length,
            },
          };
        }
        ensure(cmd.previewToken === token, "changed");
      }
      const candidate: Config = {
        device,
        workspace: scope.workspaceId,
        key: cmd.recovery,
        mount,
        login,
        cursor: { device },
        paused: false,
        creating: cmd.create,
      };
      await state.save(candidate);
      cfg = candidate;
      rt.login = undefined;
      rt.problem = undefined;
      rt.at = undefined;
    }
    if (
      action === "pause" ||
      !cfg ||
      cfg.paused ||
      (rt.retry && rt.retry > Date.now()) ||
      (action === "run" && rt.conflicts?.length)
    ) {
      rt.busy = false;
      return status();
    }
    rt.problem = undefined;
    rt.conflicts = undefined;
    rt.retry = undefined;
    const config = cfg;
    const vault = new Vault(cfg.key);
    const save = async () => {
      config.creating = false;
      await state.save(config);
    };
    const store = cfg.mount
      ? await desktopFolder(cfg.mount, vault.name, false)
      : await graphStore(cfg.login!, vault.name, false, () =>
          state.save(config),
        );
    const storage = process.env.STORAGE_DIR;
    ensure(storage, "disabled");
    await mkdir(storage, { recursive: true, mode: 0o700 });
    const result = await synchronize({
      client: prisma,
      scope,
      key: cfg.key,
      cursor: cfg.cursor,
      store,
      cache: await state.cache(vault.name),
      storage: await realpath(storage),
      creating: cfg.creating,
      choices: cmd.choices,
      applied: (ids) => {
        applied = ids;
      },
      check: action === "check",
      progress: (...args) => {
        rt.progress = args;
      },
      save,
    });
    rt.at = cfg.cursor.at;
    rt.conflicts = result.conflicts;
    rt.busy = false;
    rt.progress = undefined;
    return { ...status(), updated: result.updated };
  } catch (err) {
    rt.busy = false;
    rt.progress = undefined;
    const issue = problem(err);
    if (err instanceof Backoff) rt.retry = Date.now() + err.seconds * 1000;
    if (
      ["check", "run", "resume"].includes(action) ||
      (action === "connect" && cfg)
    )
      rt.problem = issue;
    return { ...status(), issue, updated: applied };
  } finally {
    rt.busy = false;
    rt.progress = undefined;
  }
}
