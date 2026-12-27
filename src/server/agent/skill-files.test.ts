import { it, describe, expect } from "vitest";
import JSZip from "jszip";
import { checkedFiles, referenceFile, skillDocument } from "./skill-files";

describe("portable skill imports", () => {
  it("reads scalar metadata and Markdown, treating a ZIP as plain documents only", async () => {
    const file =
      "---\r\nname: 'Weekly update'\r\ndescription: >-\n  Summarize progress\n  every Friday.\n---\n## Progress\n\nList three points.";
    const zip = new JSZip();
    zip.file("Weekly/SKILL.md", file);
    zip.file("Weekly/examples/out.md", "Example text");
    zip.file("Weekly/bin/start.sh", "echo hi");
    zip.file("Weekly/.ignored.txt", "Hidden");
    zip.file("Other/ignored.md", "Not included");
    const result = skillDocument(
      "Weekly.zip",
      await zip.generateAsync({ type: "nodebuffer" }),
    );
    expect(result).toEqual({
      title: "Weekly update",
      description: "Summarize progress every Friday.",
      markdown: "## Progress\n\nList three points.",
      files: [{ name: "examples/out.md", text: "Example text" }],
      skipped: 3,
    });
    expect(
      skillDocument("Review.md", Buffer.from("# Review\n\nCheck spelling.")),
    ).toMatchObject({ title: "Review", description: "" });
    zip.file("different/SKILL.md", file);
    const ambiguous = await zip.generateAsync({ type: "nodebuffer" });
    expect(() => skillDocument("B.zip", ambiguous)).toThrow(/exactly one/);
  });
  it("rejects duplicate, binary, private, blank and oversized examples", () => {
    const doc = referenceFile("example.md", Buffer.from("sample"));
    expect(() => checkedFiles([doc, { ...doc, name: "Example.MD" }])).toThrow();
    for (const filename of [
      "api_keys.txt",
      "../temp.md",
      "./x.md",
      "x.bin",
      "secret.txt",
      ".env.md",
    ]) {
      expect(() => referenceFile(filename, Buffer.from("data"))).toThrow();
    }
    for (const data of [
      Buffer.alloc(0),
      Buffer.alloc(100, 0xff),
      Buffer.from("x".repeat(16001)),
    ]) {
      expect(() => referenceFile("text.txt", data)).toThrow();
    }
  });
});
