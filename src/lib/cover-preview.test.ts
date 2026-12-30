import { describe, expect, it, vi } from "vitest";
import { coverPreviewUrl, prepareRootCovers, rootCoverPreviews } from "./cover-preview";

const photo = "/api/files/ws_1/photo.jpg";
const root = (coverUrl: string) => ({ coverUrl, parentId: null });

describe("cover display URLs", () => {
  it("only requests a derivative for a local JPEG", () => {
    expect(coverPreviewUrl(photo)).toBe(photo + "?preview=cover");
    for (const url of ["https://example.com/a.jpg", photo + "?x=1", "/covers/photo.jpg",
      "/api/files/ws/../a.jpg", "/api/files/ws/a.svg", "/api/files/ws/a.gif"])
      expect(coverPreviewUrl(url)).toBe(url);
  });

  it("keeps the original focal point out of the cache key and limits local warm-up", () => {
    const pages = [root('url("' + photo + '") 50% 30%'), root(photo),
      root("https://example.com/a.jpg"), { ...root("/api/files/ws/sub.jpg"), parentId: "folder" },
      ...Array.from({ length: 20 }, (_, i) => root("/api/files/ws/" + i + ".JPEG"))];
    expect(rootCoverPreviews(pages)).toEqual([photo, ...[0, 1, 2].map(i => "/api/files/ws/" + i + ".JPEG")]
      .map(url => url + "?preview=cover"));
  });

  it("does not start the remaining images once Home is gone", () => {
    const loading: { onload?: () => void }[] = [];
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => { run(); return 1; });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    vi.stubGlobal("Image", class {
      onload?: () => void;
      constructor() { loading.push(this); }
    });
    try {
      const stop = prepareRootCovers([1, 2, 3].map(i => root("/api/files/ws/" + i + ".jpg")));
      expect(loading).toHaveLength(2);
      stop();
      loading[0].onload!();
      expect(loading).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
