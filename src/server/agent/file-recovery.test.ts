import { execFileSync, spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  discardRecovery,
  recoveryDownload,
  recoveryList,
  reserveCopy,
} from "./file-recovery";
const owner = { workspaceId: "demo", userId: "me" };
const key = "1".repeat(64);
let root: string, folder: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "latent-recovery-")));
  folder = join(root, "agent-attachments");
  await mkdir(folder, { mode: 0o700 });
  vi.stubEnv("LATENT_LOCAL", "1");
  vi.stubEnv("LATENT_DATA_DIR", root);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  if (root) await rm(root, { recursive: true, force: true });
});
describe.skipIf(process.platform === "win32")(
  "Recovery and exclusive native file saves",
  () => {
    it("recovers a byte-identical copy after a process exits midway, without overwriting the current file", async () => {
      const original = Buffer.from("\uFEFF# Notes\r\n中文\r\n");
      const file = join(root, "notes.md");
      await writeFile(file, original);
      // This subprocess exits before commit or cleanup. Its only inputs are
      // a newly-created temporary file and the isolated private folder.
      const child = spawnSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "-e",
          `
      const {reserveCopy}=require("./src/server/agent/file-recovery.ts");
      const fs=require("node:fs/promises");
      const [folder,file,key]=process.argv.slice(1);
      (async()=>{
        await reserveCopy(folder,key,{workspaceId:"demo",userId:"me"},"notes.md",await fs.readFile(file));
        const f=await fs.open(file,"r+");
        await f.write(Buffer.from("part"),0,4,0);
        await f.sync();
        process.exit(77);
      })().catch(()=>process.exit(9))
    `,
          folder,
          file,
          key,
        ],
        { cwd: process.cwd(), timeout: 12000 },
      );
      expect(child.status).toBe(77);
      expect((await readFile(file)).subarray(0, 4).toString()).toBe("part");
      await writeFile(file, "Newer version.");
      const list = await recoveryList(owner);
      expect(list).toHaveLength(1);
      const [{ id, name, size }] = list;
      expect({ name, size }).toEqual({
        name: "notes.md",
        size: original.length,
      });
      expect(JSON.stringify(list)).not.toContain(folder);
      expect((await lstat(join(folder, id + ".recovery"))).mode & 0o777).toBe(
        0o600,
      );
      expect(await recoveryDownload(owner, id)).toEqual({
        name: "Recovered-notes.md",
        bytes: original,
      });
      const next = await reserveCopy(
        folder,
        key,
        owner,
        name,
        Buffer.from("Newer version."),
      );
      await next.discard();
      expect(await recoveryList(owner)).toEqual(list);
      await discardRecovery(owner, id);
      expect(await readdir(folder)).toEqual([]);
      expect(await readFile(file, "utf8")).toBe("Newer version.");
    }, 15_000);
    it("never steals a live writer's lock, overwrites its copy or grants access by id alone", async () => {
      const a = await reserveCopy(
        folder,
        key,
        owner,
        "notebook.markdown",
        Buffer.from("original"),
      );
      await expect(
        reserveCopy(folder, key, owner, "test.txt", Buffer.from("newer")),
      ).rejects.toThrow(/saved/);
      expect(await recoveryList(owner)).toEqual([]);
      await a.preserve();
      const [copy] = await recoveryList(owner);
      const other = { ...owner, userId: "other" };
      expect(await recoveryList(other)).toEqual([]);
      expect(await recoveryList({ ...owner, workspaceId: "other" })).toEqual(
        [],
      );
      await expect(discardRecovery(other, copy.id)).rejects.toThrow();
      await expect(recoveryDownload(other, copy.id)).rejects.toThrow();
      await expect(recoveryDownload(owner, "../" + copy.id)).rejects.toThrow();
      expect((await recoveryDownload(owner, copy.id)).name).toBe(
        "Recovered-notebook.md",
      );
      const archive = join(folder, copy.id + ".recovery");
      const alternate = join(folder, "f".repeat(64) + ".recovery");
      await symlink(archive, alternate);
      expect(await recoveryList(owner)).toEqual([copy]);
      await unlink(alternate);
      await link(archive, alternate);
      expect(await recoveryList(owner)).toEqual([]);
      await unlink(alternate);
      await chmod(archive, 0o640);
      expect(await recoveryList(owner)).toEqual([]);
    });
    it("frees a dead writer's lock on the next edit even before opening Settings", async () => {
      const pending = join(folder, key + ".pending");
      await mkdir(pending, { mode: 0o700 });
      const pid = execFileSync(process.execPath, ["-p", "process.pid"], {
        encoding: "utf8",
      }).trim();
      await writeFile(
        join(pending, pid + "-" + key + ".copy"),
        JSON.stringify({
          ...owner,
          name: "book.txt",
          createdAt: 1,
          before: "YQ==",
        }),
        { mode: 0o600 },
      );
      const next = await reserveCopy(
        folder,
        key,
        owner,
        "book.txt",
        Buffer.from("next"),
      );
      await next.discard();
      const [copy] = await recoveryList(owner);
      expect((await recoveryDownload(owner, copy.id)).bytes.toString()).toEqual(
        "a",
      );
    });
  },
);
