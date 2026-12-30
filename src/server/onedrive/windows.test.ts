import { afterEach, expect, it, vi } from "vitest";
import { join } from "node:path";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import * as host from "@/lib/desktop-host";
import { localGuidePage } from "@/lib/local-guide-page";
import { desktopFolder, mounts, readBounded, windowsMounts } from "./folder";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("recognizes personal, work, relocated and Unicode accounts and keeps labels stable and private", () => {
  const personal = "C:\\Users\\Alice\\OneDrive";
  const office = "D:\\Work\\OneDrive - 组织";
  const extra = "E:\\Data\\OneDrive";
  const accounts = windowsMounts({
    OneDrive: personal,
    OneDriveConsumer: personal.toUpperCase(),
    OneDriveCommercial: office,
    JARVIS_ONEDRIVE_ACCOUNTS: JSON.stringify([office, extra]),
  });
  expect([...accounts.values()]).toEqual([personal, office, extra]);
  const names = [...accounts.keys()];
  expect(names.join()).not.toContain("Alice");
  expect(names[2]).toBe([...windowsMounts({ OneDrive: extra }).keys()][0]);
  expect(names[0]).not.toBe(names[2]);
});

it.each([
  "\\\\server\\data",
  "\\\\?\\C:\\root",
  "C:\\",
  "Z:relative",
  "..\\fake",
  "C:\\OneDrive\\..\\bad",
  "C:\\test:ads",
  "/data",
])("ignores untrusted locations %s", (OneDrive) => {
  expect(windowsMounts({ OneDrive }).size).toBe(0);
});

it("includes cross-device help and Windows shortcuts on the actual starter note", () => {
  vi.spyOn(host, "windowsHost").mockReturnValue(true);
  vi.spyOn(host, "supportsDesktopServices").mockReturnValue(true);
  const { searchText } = localGuidePage("zh");
  expect(searchText).toContain("OneDrive");
  expect(searchText).toContain("任务栏");
  expect(searchText).toContain("Ctrl K");
  expect(searchText).not.toMatch(/⌘|Mac/);
});

it("does not follow a replaced Windows mount or linked file", async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "jv-win-")));
  try {
    const drive = join(temp, "OneDrive");
    await mkdir(drive);
    vi.spyOn(host, "windowsHost").mockReturnValue(true);
    vi.spyOn(host, "supportsDesktopServices").mockReturnValue(true);
    for (const key of ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"])
      vi.stubEnv(key, drive);
    vi.stubEnv("JARVIS_ONEDRIVE_ACCOUNTS", "[]");
    const [mount] = await mounts();
    expect(mount).toBeTruthy();
    const space = "Jarvis-" + "3".repeat(32);
    await expect(desktopFolder(drive, space, true)).rejects.toThrow("folder");
    const outside = join(temp, "outside");
    await mkdir(outside);
    await rm(drive, { recursive: true });
    await symlink(outside, drive, "junction");
    await expect(desktopFolder(mount, space, true)).rejects.toThrow("folder");
    const secret = join(outside, "file");
    await writeFile(secret, "unrelated");
    await expect(readBounded(join(drive, "file"))).rejects.toThrow();
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
