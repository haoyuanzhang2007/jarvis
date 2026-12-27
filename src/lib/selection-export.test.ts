import { describe, it, expect } from "vitest";
import {
  exportStem,
  selectionOptions,
  initialOptions,
} from "./selection-export";

describe("personal page export", () => {
  const pageId = "page-123";
  it("defaults to a single document, without discussions", () => {
    expect(selectionOptions({ pageId })).toEqual(initialOptions(pageId));
    expect(
      selectionOptions({
        pageId,
        viewId: "work",
        view: "default",
        comments: true,
      }),
    ).toEqual({ ...initialOptions(pageId), view: "default" });
    expect(
      selectionOptions({ pageId, format: "html", comments: true })?.comments,
    ).toBe(true);
  });
  it.each([
    { scale: 20 },
    { scale: 200.1 },
    { scale: NaN },
    { format: "exe" },
    { paper: "A0" },
    { subpages: 2 },
    { comments: "false" },
    { includeFiles: 0 },
    { viewId: "../../file" },
    { view: null },
    { title: "New title" },
    { content: {} },
    { path: "/tmp/notes" },
    { slug: "other" },
    { pageId: "" },
    { pageId: "../file" },
  ])("rejects unsupported input %j", (value) => {
    expect(selectionOptions({ pageId, ...value })).toBeNull();
  });
  it("keeps useful Unicode but never builds a path or splits a multibyte character", () => {
    expect(exportStem("../\n 资料：A\u202e / .. ")).toBe("资料：A");
    expect(exportStem(".....")).toBe("Untitled");
    const str = exportStem("🌿".repeat(90));
    expect(Buffer.byteLength(str)).toBeLessThanOrEqual(152);
    expect(str).toBe("🌿".repeat(38));
  });
});
