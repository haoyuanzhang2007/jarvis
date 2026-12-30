import { vi, afterAll, beforeAll, describe, it, expect } from "vitest";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";
import {
  mkdtemp,
  realpath,
  mkdir,
  rm,
  readFile,
  writeFile,
  readdir,
  rename,
} from "node:fs/promises";
import { embeddedDatabase } from "../testing/embedded";
import { synchronize, type SyncOptions } from "./sync";
import * as host from "@/lib/desktop-host";
import { folderStore, windowsMounts } from "./folder";
import paths from "node:path";
import { Archive } from "./archive";
import { chunkSize, Vault, recovery } from "./vault";
import { applyRows, capture, fingerprint } from "./workspace";

type Db = Awaited<ReturnType<typeof embeddedDatabase>>;
let root: string, a: SyncOptions, b: SyncOptions;
const dbs: Db[] = [];
let requestOwner: string;
const key = recovery(),
  vault = new Vault(key);
const paragraph = (id: string, text: string) => ({
  type: "paragraph",
  attrs: { id },
  content: [{ type: "text", text }],
});
const doc = (first: string, last: string) => ({
  type: "doc",
  content: [paragraph("first", first), paragraph("second", last)],
});
const initial = doc("private journal", "Second");
const pageId = "cnotebook12345678901234567";
const file = Buffer.from("sample picture contents");
async function instance(slug: string): Promise<SyncOptions> {
  const db = await embeddedDatabase();
  dbs.push(db);
  const client = db.client;
  const user = await client.user.create({
    data: { email: slug + "@example.invalid", name: slug, passwordHash: "!" },
  });
  const w = await client.workspace.create({
    data: {
      slug,
      name: slug,
      ownerId: user.id,
      members: { create: { userId: user.id, role: "OWNER" } },
    },
  });
  const cache = join(root, slug + "cache"),
    storage = join(root, slug);
  await mkdir(join(storage, w.id), { recursive: true });
  await mkdir(cache);
  return {
    client,
    scope: { slug, workspaceId: w.id, userId: user.id },
    key,
    cursor: { device: randomBytes(16).toString("hex") },
    storage,
    cache,
    store: await folderStore(root, vault.name, slug === "a"),
    save: async () => {},
  };
}
const page = (opt: SyncOptions) =>
  opt.client.page.findUniqueOrThrow({ where: { id: pageId } });
const edit = (opt: SyncOptions, content: ReturnType<typeof doc>) =>
  opt.client.page.update({ where: { id: pageId }, data: { content } });
const assetPath = (opt: SyncOptions, name: string) =>
  join(opt.storage, opt.scope.workspaceId, name);
beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "jarvis-sync-")));
  a = await instance("a");
  b = await instance("b");
  const { workspaceId, userId } = a.scope;
  await a.client.page.create({
    data: {
      id: pageId,
      workspaceId,
      createdById: userId,
      title: "Private journal",
      content: initial,
      coverUrl: "/api/files/" + workspaceId + "/sample.png",
      comments: {
        create: {
          body: "@Jarvis review",
          authorId: userId,
          blockId: "first",
          agent: { kind: "request", status: "queued" },
        },
      },
      assets: {
        create: {
          url: "/api/files/" + workspaceId + "/photo.png",
          name: "test",
          mimeType: "image/png",
        },
      },
      favorites: { create: { userId } },
    },
  });
  await writeFile(assetPath(a, "sample.png"), file);
  await writeFile(assetPath(a, "photo.png"), file);
  const data = { workspaceId, createdById: userId };
  const table = await a.client.page.create({
    data: {
      ...data,
      parentId: pageId,
      title: "Table",
      type: "DATABASE",
      properties: { create: { name: "Status", type: "TEXT" } },
      views: { create: { name: "All" } },
    },
    include: { properties: true },
  });
  await a.client.page.create({
    data: {
      ...data,
      parentId: table.id,
      title: "A row",
      propertyValues: {
        create: {
          propertyId: table.properties[0].id,
          value: { text: "hello" },
        },
      },
    },
  });
  const other = await a.client.workspace.create({
    data: { slug: "elsewhere", name: "other", ownerId: userId },
  });
  await a.client.page.create({
    data: { ...data, workspaceId: other.id, title: "Excluded" },
  });
}, 95000);
afterAll(async () => {
  for (const db of dbs) await db.close();
  if (root) await rm(root, { recursive: true, force: true });
}, 45000);
describe("two separate owner databases over an encrypted OneDrive folder", () => {
  it("rolls back incoming links to another workspace and to the page itself", async () => {
    const { client, scope } = a;
    const other = await client.workspace.create({
      data: { name: "Other", slug: "other", ownerId: scope.userId },
    });
    const foreign = await client.page.create({
      data: {
        workspaceId: other.id,
        createdById: scope.userId,
        title: "Foreign",
      },
    });
    const before = await capture(client, scope);
    const stamp = await fingerprint(client, scope);
    const key = "page:" + pageId;
    for (const link of [
      { parentId: foreign.id },
      { subOfId: foreign.id },
      { parentId: pageId },
    ]) {
      const after = new Map(before);
      after.set(key, { ...before.get(key)!, ...link, title: "Forbidden" });
      await expect(
        applyRows(client, scope, before, after, stamp),
      ).rejects.toThrow("relation");
      expect(await page(a)).toMatchObject({
        title: "Private journal",
        parentId: null,
        subOfId: null,
      });
    }
  });

  it("publishes one copy of duplicate media, does not disclose names or unused workspace data", async () => {
    await synchronize({ ...a, creating: true });
    expect(a.cursor.pages).toBe(3);
    const folder = join(root, vault.name, "objects");
    const items = await readdir(folder);
    expect(items.filter((n) => n.startsWith("blob-"))).toHaveLength(1);
    for (const n of items) {
      const encrypted = await readFile(join(folder, n));
      expect(encrypted.includes(Buffer.from("journal"))).toBe(false);
      expect(encrypted.includes(file)).toBe(false);
    }
    const result = await synchronize(b);
    expect(result.updated).toHaveLength(3);
    expect((await page(b)).content).toEqual(initial);
    expect((await page(b)).coverUrl).toContain(b.scope.workspaceId);
    expect((await page(b)).searchText).toContain("private journal");
    expect((await b.client.comment.findFirstOrThrow()).agent).toBeNull();
    expect(await b.client.favorite.count()).toBe(1);
    expect((await b.client.propertyValue.findFirstOrThrow()).value).toEqual({
      text: "hello",
    });
    expect(await b.client.databaseView.count()).toBe(1);
    expect(await readFile(assetPath(b, "photo.png"))).toEqual(file);
    expect(await capture(a.client, a.scope)).toEqual(
      await capture(b.client, b.scope),
    );
    const before = b.cursor.last;
    expect((await synchronize(b)).updated).toEqual([]);
    expect(b.cursor.last).toBe(before);
  }, 45000);
  it("merges concurrent edits to distinct blocks, even if two machines published while disconnected", async () => {
    await edit(a, doc("Edited on Mac A", "Second"));
    await edit(b, doc("private journal", "Edited on Mac B"));
    const heads = await a.store.heads();
    const frozen = new Map(
      await Promise.all(
        heads.map(async (n) => [n, await a.store.get(n)] as const),
      ),
    );
    await synchronize(a);
    await synchronize({
      ...b,
      store: { ...b.store, get: async (n) => frozen.get(n) || b.store.get(n) },
    });
    await synchronize(a);
    await synchronize(b);
    expect((await page(a)).content).toEqual(
      doc("Edited on Mac A", "Edited on Mac B"),
    );
    expect((await page(b)).content).toEqual((await page(a)).content);
    expect(a.cursor.last).toBe(b.cursor.last);
  }, 25000);
  it("leaves both copies intact for conflicts, supports explicit resolution and protects the before-image", async () => {
    await edit(a, doc("Alpha", "End"));
    await edit(b, doc("Beta", "End"));
    await synchronize(a);
    const result = await synchronize(b);
    expect(result.conflicts.length).toBe(1);
    expect((await page(b)).content).toEqual(doc("Beta", "End"));
    await synchronize({
      ...b,
      choices: { [result.conflicts[0].token]: "remote" },
    });
    expect((await page(b)).content).toEqual(doc("Alpha", "End"));
    expect(
      await b.client.pageVersion.count({ where: { pageId } }),
    ).toBeGreaterThan(0);
  }, 25000);
  it("soft deletes and restores whole page trees without losing attachment or property rows", async () => {
    await a.client.page.updateMany({
      where: { workspaceId: a.scope.workspaceId },
      data: { deletedAt: new Date() },
    });
    await synchronize(a);
    await synchronize(b);
    expect((await page(b)).deletedAt).toBeTruthy();
    const saved = await b.client.pageVersion.count({ where: { pageId } });
    await edit(a, doc("Changed during restore", "End"));
    await a.client.page.updateMany({
      where: { workspaceId: a.scope.workspaceId },
      data: { deletedAt: null },
    });
    await synchronize(a);
    await synchronize(b);
    expect((await page(b)).deletedAt).toBeNull();
    expect(await b.client.pageVersion.count({ where: { pageId } })).toBe(
      saved + 1,
    );
    expect(await b.client.asset.count()).toBe(1);
    expect(await capture(a.client, a.scope)).toEqual(
      await capture(b.client, b.scope),
    );
  }, 25000);
  it("rolls back a page ID collision in a different workspace before publishing a marker", async () => {
    const other = await a.client.workspace.findUniqueOrThrow({
      where: { slug: "elsewhere" },
    });
    const scope = { ...a.scope, workspaceId: other.id, slug: other.slug };
    const heads = await a.store.heads();
    const original = await capture(a.client, scope);
    await expect(
      synchronize({
        ...a,
        scope,
        cursor: { device: randomBytes(16).toString("hex") },
      }),
    ).rejects.toThrow("collision");
    await expect(readdir(join(a.storage, other.id))).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(await capture(a.client, scope)).toEqual(original);
    expect(await a.store.heads()).toEqual(heads);
  }, 25000);
  it("does not publish an incomplete upload or turn lost device markers into deletion", async () => {
    await edit(b, doc("Offline", "Retry"));
    const old = b.cursor.last;
    await expect(
      synchronize({
        ...b,
        store: {
          ...b.store,
          put: async () => {
            throw new Error("offline");
          },
        },
      }),
    ).rejects.toThrow("offline");
    expect(b.cursor.last).toBe(old);
    await synchronize(b);
    await synchronize(a);
    expect((await page(a)).content).toEqual(doc("Offline", "Retry"));
    const name = join(
      root,
      vault.name,
      "heads",
      "head-" + a.cursor.device + ".jv",
    );
    await rename(name, name + ".gone");
    await expect(synchronize(b)).rejects.toThrow("incomplete");
    expect(await b.client.page.count()).toBe(3);
  }, 25000);
});

it.each(["darwin", "win32"])(
  "%s restricts setup to the local owner, reconnects with the saved key, and preserves data on disconnect",
  async (system) => {
    const { workspaceId, userId } = a.scope;
    const windows = system === "win32";
    const home = join(root, "fixture-" + system);
    const name = "OneDrive-Fixture";
    const drive = windows
      ? join(home, name)
      : join(home, "Library", "CloudStorage", name);
    const mount = windows
      ? [...windowsMounts({ OneDrive: drive }, paths).keys()][0]
      : name;
    vi.spyOn(host, "windowsHost").mockReturnValue(windows);
    vi.spyOn(host, "supportsDesktopServices").mockReturnValue(true);
    vi.stubEnv("USERPROFILE", home);
    vi.stubEnv("OneDrive", drive);
    vi.stubEnv("OneDriveConsumer", drive);
    vi.stubEnv("OneDriveCommercial", "");
    vi.stubEnv("JARVIS_ONEDRIVE_ACCOUNTS", "[]");
    await mkdir(drive, { recursive: true });
    vi.stubEnv("HOME", home);
    vi.stubEnv("LATENT_LOCAL", "1");
    vi.stubEnv("LATENT_DATA_DIR", home);
    vi.stubEnv("STORAGE_DIR", a.storage);
    vi.stubEnv("AUTH_SECRET", randomBytes(32).toString("hex"));
    vi.stubEnv("S3_BUCKET", "");
    requestOwner = "not-owner";
    vi.doMock("@/lib/db", () => ({ prisma: a.client }));
    vi.doMock("@/lib/auth", () => ({
      getCurrentUser: async () => ({ id: requestOwner }),
    }));
    try {
      expect(homedir()).toBe(home);
      const { POST } = await import("@/app/api/desktop/onedrive/route");
      const host = "127.0.0.1:3200";
      const url = "http://" + host;
      const send = (action: string, params = {}, origin = url) =>
        POST(
          new Request(url + "/api/desktop/onedrive", {
            method: "POST",
            headers: {
              origin,
              host,
              "content-type": "application/json",
              "x-jarvis-sync": "onedrive",
            },
            body: JSON.stringify({ action, workspaceId, ...params }),
          }),
        );
      expect((await send("accounts")).status).toBe(403);
      requestOwner = userId;
      expect((await send("accounts", {}, "https://example.org")).status).toBe(
        403,
      );
      const run = async (action: string, params = {}) =>
        (await send(action, params)).json();
      expect(await run("accounts")).toMatchObject({
        linked: false,
        mounts: [mount],
      });
      const code = recovery(),
        space = new Vault(code).name;
      const config = join(home, "onedrive", workspaceId + ".bin");
      await expect(readFile(config)).rejects.toMatchObject({ code: "ENOENT" });
      const args = { mount, recovery: code, create: true };
      expect(
        await run("connect", { ...args, mount: "../escape" }),
      ).toMatchObject({ linked: false, issue: "folder" });
      expect(await run("connect", args)).toMatchObject({
        linked: true,
        pages: 3,
        files: 2,
      });
      expect((await readFile(config, "utf8")).includes(code)).toBe(false);
      expect(JSON.stringify(await run("status"))).not.toContain(code);
      expect(await run("pause")).toMatchObject({ paused: true });
      const heads = join(drive, space, "heads"),
        marker = join(heads, (await readdir(heads))[0]);
      const original = await readFile(marker);
      await edit(a, doc("new-" + system, "text"));
      expect(await run("run")).toMatchObject({ paused: true });
      expect(await readFile(marker)).toEqual(original);
      expect(await run("resume")).toMatchObject({
        paused: false,
        linked: true,
      });
      expect(await readFile(marker)).not.toEqual(original);
      expect(await run("disconnect")).toEqual({ linked: false });
      await expect(readFile(config)).rejects.toMatchObject({ code: "ENOENT" });
      expect(await readdir(heads)).toHaveLength(1);
      expect(
        await run("connect", { mount, create: false, recovery: recovery() }),
      ).toMatchObject({ linked: false, issue: "missing" });
      const { preview } = await run("preview", { ...args, create: false });
      expect(preview).toMatchObject({
        localName: "a",
        remoteName: "a",
        localPages: 3,
        remotePages: 3,
        remoteFiles: 2,
      });
      expect(
        await run("connect", {
          ...args,
          create: false,
          previewToken: "0".repeat(64),
        }),
      ).toMatchObject({ linked: false, issue: "changed" });
      await expect(readFile(config)).rejects.toMatchObject({ code: "ENOENT" });
      expect(
        await run("connect", {
          ...args,
          create: false,
          previewToken: preview.token,
        }),
      ).toMatchObject({
        linked: true,
        pages: 3,
        files: 2,
      });
      expect((await page(a)).content).toEqual(doc("new-" + system, "text"));
      await run("disconnect");
    } finally {
      vi.doUnmock("@/lib/db");
      vi.doUnmock("@/lib/auth");
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    }
  },
  60000,
);

it("resumes a multi-part upload after interruption and rechecks the destination revision", async () => {
  const local = join(root, "chunks"),
    remote = join(root, "chunksReplica");
  const cache = join(root, "chunksCache");
  for (const folder of [local, remote, cache]) await mkdir(folder);
  const image = Buffer.concat([
    Buffer.alloc(chunkSize, 0xab),
    Buffer.from("tail"),
  ]);
  await writeFile(join(local, "sample.bin"), image);
  const rows = new Map([
    ["page:id", { coverUrl: "/api/files/_jarvis_/sample.bin" }],
  ]);
  const vault = new Vault(recovery());
  const folder = await folderStore(root, vault.name, true);
  let puts = 0;
  const store = {
    ...folder,
    put: async (name: string, bytes: Buffer) => {
      puts++;
      if (puts === 2) throw new Error("interrupted");
      return folder.put(name, bytes);
    },
  };
  const open = () => new Archive(vault, store, cache, () => {});
  await expect(open().files(rows, local, [], rows)).rejects.toThrow(
    "interrupted",
  );
  const retry = open();
  const files = await retry.files(rows, local, [], rows);
  expect(puts).toBe(3);
  expect(files["sample.bin"]).toHaveLength(2);
  // Deleting a received object must invalidate the receipt even before
  // the final device marker is committed.
  await rm(
    join(root, vault.name, "objects", "blob-" + files["sample.bin"][0] + ".jv"),
  );
  const third = open();
  expect(await third.files(rows, local, [], rows)).toEqual(files);
  expect(puts).toBe(4);
  await third.clearReceipts();
  expect(await readdir(cache)).toEqual([]);
  const versions = [
    { format: 1 as const, parents: [], depth: 0, rows: {}, files },
  ];
  await open().files(rows, remote, versions, new Map());
  expect((await readFile(join(remote, "sample.bin"))).equals(image)).toBe(true);
  await writeFile(join(remote, "sample.bin"), Buffer.alloc(image.length));
  await expect(
    open().files(rows, remote, versions, rows, true),
  ).rejects.toThrow("collision");
  await expect(
    open().files(
      rows,
      remote,
      [{ ...versions[0], files: {} }, ...versions],
      rows,
    ),
  ).rejects.toThrow("collision");
}, 35000);
