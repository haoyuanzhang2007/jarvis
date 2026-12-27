import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { openArchive } from "./archive";
import { MAX_TEXT_BYTES } from "@/lib/agent-files";

const build = (zip: JSZip) =>
  zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    platform: "UNIX",
  });
describe("read-only archives", () => {
  it("does not expose hidden or credential files, aliases, executables, links or nested archives", async () => {
    const zip = new JSZip();
    zip.file("World/内容.txt", "Visible");
    for (const name of [
      "__MACOSX/one.txt",
      "../hidden.txt",
      "./bad.txt",
      "f/../../test.txt",
      "a//b.txt",
      ".git/info.txt",
      "secrets.txt",
      "Passwords/notes.txt",
      "a.zip",
      "logs/.b.csv",
      "C:\\private.md",
      "/bad.txt",
      "look\u202E.txt",
    ]) {
      zip.file(name, "Ignored", { createFolders: false });
    }
    zip.file("link.md", "/other/location", { unixPermissions: 0o120777 });
    zip.file("executable.txt", "no", { unixPermissions: 0o100755 });
    zip.file("oversize.md", "x".repeat(MAX_TEXT_BYTES + 1));
    const bytes = await build(zip);
    const index = openArchive(bytes);
    expect(index.kind).toBe("index");
    if (index.kind !== "index") throw Error("Missing index");
    expect(index.count).toBe(1);
    expect(index.skipped).toBe(16);
    expect(JSON.parse(index.text)).toEqual({
      entryId: "1",
      name: "World/内容.txt",
      size: 7,
    });
    expect(openArchive(bytes, "1")).toEqual({
      kind: "member",
      name: "World/内容.txt",
      bytes: Buffer.from("Visible"),
    });
    for (const id of ["0", "01", 1, "2", "../hidden.txt", "1e0", "", null]) {
      expect(() => openArchive(bytes, id)).toThrow("entryId");
    }
  });
  it("refuses duplicate, encrypted, corrupt or unreasonably large archives", async () => {
    const zip = new JSZip();
    zip.file("data.md", "ok");
    const buf = await build(zip);
    const center = buf.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
    const edited = Buffer.from(buf);
    edited[center + 16] ^= 1;
    expect(() => openArchive(edited, "1")).toThrow("could not be read");
    const weird = Buffer.from(buf);
    weird[30] = 65;
    expect(() => openArchive(weird, "1")).toThrow("could not be read");
    buf[center + 8] |= 1;
    expect(() => openArchive(buf)).toThrow("unencrypted");
    zip.file("DATA.md", "other");
    const duplicate = await build(zip);
    expect(() => openArchive(duplicate)).toThrow("duplicate");
    const many = new JSZip();
    for (let i = 0; i < 501; i++) many.file(i + ".txt", "ok");
    const huge = await build(many);
    expect(() => openArchive(huge)).toThrow("too many");
  });
});
