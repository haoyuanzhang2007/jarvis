import { describe, expect, it } from "vitest";
import { parseViewConfig } from "./database-query";
import { galleryBody, galleryImage, galleryLayout, galleryOrder, moveGalleryCard } from "./gallery-layout";

describe("gallery configuration", () => {
  it("round trips view-specific controls without changing a page", () => {
    const config = {
      cardSize: "small", openPagesIn: "center",
      gallery: { source: "content", fit: true, hideIcon: true, wrap: false,
        order: ["r2", "r1"], positions: { r1: { x: 60, y: 20.98 } } },
    };
    expect(parseViewConfig(JSON.stringify(config))).toEqual(config);
  });

  it("ignores invalid settings, clamps positions and bounds the list", () => {
    expect(galleryLayout({ order: ["constructor", null, "r2", "r2", "", "r1"], source: "video",
      fit: "no", positions: { constructor: { x: 5, y: 9 }, r1: { x: 156, y: -4 }, r2: "12" },
    })).toEqual({ order: ["r2", "r1"], positions: { r1: { x: 100, y: 0 } } });
    expect(galleryLayout({ order: Array(10001).fill("a") })).toBeUndefined();
  });

  it("reorders in both directions and appends new cards in stable order", () => {
    const ids = ["x", "y", "z"];
    expect(moveGalleryCard(ids, "x", "z")).toEqual(["y", "z", "x"]);
    expect(moveGalleryCard(ids, "z", "x")).toEqual(["z", "x", "y"]);
    expect(moveGalleryCard(ids, "x", "gone")).toBe(ids);
    const rows = [...ids, "a", "b"].map(id => ({ id }));
    expect(galleryOrder(rows, ["z", "missing", "y"]).map(r => r.id)).toEqual(["z", "y", "x", "a", "b"]);
    expect(rows.map(r => r.id)).toEqual(["x", "y", "z", "a", "b"]);
  });
});

describe("inert gallery previews", () => {
  const image = "/api/files/ws-1/a.png";
  it("picks an image from a Files property including a locally uploaded image", () => {
    expect(galleryImage({ files: [{ type: "application/pdf", url: "https://example.org/a.pdf" },
      { type: "image/png", url: image }] })).toBe(image);
    expect(galleryImage({ text: "https://example.org/image.png" })).toBe("https://example.org/image.png");
    for (const src of ["javascript:alert(1)", "file:///tmp/private", "/api/admin/picture.png", "//otherhost"]) {
      expect(galleryImage(src)).toBeUndefined();
    }
  });
  it("uses a leading image without sending the page body", () => {
    expect(galleryBody({ content: [
      { type: "image", attrs: { src: image } },
      { type: "paragraph", content: [{ type: "text", text: "other data" }] },
    ] })).toEqual({ image, text: "" });
  });
  it("keeps readable text and mention labels without ids or active markup", () => {
    expect(galleryBody({ content: [
      { type: "heading", content: [{ type: "text", text: "Notes" }] },
      { type: "taskItem", attrs: { checked: true }, content: [{ type: "mention", attrs: { label: "Work", id: "private" } }] },
    ] })).toEqual({ text: "Notes\n☑ Work", heading: true });
    expect(galleryBody(null)).toBeUndefined();
    expect(galleryBody({ content: [null, { type: "text", text: "x".repeat(1000) }] })?.text.length).toBe(400);
  });
});

