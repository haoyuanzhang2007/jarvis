import { describe, expect, it } from "vitest";
import {
  readCrop,
  originalCrop,
  parseCrop,
  frameCrop,
  moveCrop,
  cropStyles,
  hasCrop,
} from "./media-crop";
describe("Image crop storage and display", () => {
  it("rejects invalid persisted transforms", () => {
    expect(readCrop({ ...originalCrop(1), x: 0.5 })).toBeNull();
    expect(readCrop({ ...originalCrop(1), w: 0 })).toBeNull();
    expect(readCrop(originalCrop(Infinity))).toBeNull();
    expect(parseCrop("oops")).toBeNull();
    expect(
      parseCrop(
        JSON.stringify({
          ...originalCrop(1),
          mask: "external()",
          natural: "oops",
        }),
      ),
    ).toEqual(originalCrop(1));
  });
  it("preserves the source ratio and clips a centered round image", () => {
    const frame = frameCrop(2, 1, "circle");
    expect(frame).toMatchObject({ x: 0.25, y: 0, w: 0.5, h: 1 });
    expect(cropStyles(frame)).toMatchObject({
      frame: { aspectRatio: "1", borderRadius: "50%" },
      image: { left: "-50%", width: "200%" },
    });
    expect(hasCrop(frame)).toBe(true);
    expect(hasCrop(originalCrop(2))).toBe(false);
    expect(readCrop({ ...frame, natural: 600 })).toMatchObject({
      natural: 600,
    });
  });
  it.each(["nw", "ne", "sw", "se"] as const)(
    "keeps opposite corner fixed, clamps and locks ratio (%s)",
    (handle) => {
      const start = frameCrop(2, 1);
      for (const [dx, dy] of [
        [0.1, 0.1],
        [-100, 100],
        [1000, -1000],
        [-0.02, -0.15],
      ]) {
        const next = moveCrop(start, handle, dx, dy, 1);
        expect(readCrop(next)).not.toBeNull();
        expect((next.w * 2) / next.h).toBeCloseTo(1);
        expect(handle.endsWith("w") ? next.x + next.w : next.x).toBeCloseTo(
          handle.endsWith("w") ? 0.75 : 0.25,
        );
        expect(handle.startsWith("n") ? next.y + next.h : next.y).toBeCloseTo(
          handle.startsWith("n") ? 1 : 0,
        );
      }
    },
  );
  it("drags a framed selection without exposing the area outside", () => {
    const frame = frameCrop(2, 1);
    expect(moveCrop(frame, "move", -1, 1)).toMatchObject({
      x: 0,
      y: 0,
      w: 0.5,
      h: 1,
    });
    expect(moveCrop(frame, "move", 2, 1)).toMatchObject({
      x: 0.5,
      y: 0,
      w: 0.5,
      h: 1,
    });
  });
});
