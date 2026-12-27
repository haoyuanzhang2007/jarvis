/** Normalized crop in the original image. Resizing a block or undoing a crop
 * never re-encodes the asset or changes the bytes an attachment downloads. */
export type Mask = "rect" | "round" | "circle";
export type Crop = {
  x: number;
  y: number;
  w: number;
  h: number;
  ratio: number;
  natural?: number;
  mask: Mask;
};
export type Handle = "move" | "nw" | "ne" | "sw" | "se";
export const originalCrop = (ratio: number): Crop => ({
  x: 0,
  y: 0,
  w: 1,
  h: 1,
  mask: "rect",
  ratio,
});
const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(n, max));
const minimum = 0.035;
const eps = 1e-6;
const round = (n: number) => Math.round(n * 1e6) / 1e6;
export function readCrop(raw: unknown): Crop | null {
  if (!raw || typeof raw !== "object") return null;
  const { x, y, w, h, ratio, mask, natural } = raw as Crop;
  if (
    ![x, y, w, h, ratio].every(Number.isFinite) ||
    ratio < 0.001 ||
    ratio > 1000 ||
    x < 0 ||
    y < 0 ||
    w < 0.001 ||
    h < 0.001 ||
    x + w > 1 + eps ||
    y + h > 1 + eps
  )
    return null;
  const shape = mask === "circle" || mask === "round" ? mask : "rect";
  return {
    x: round(x),
    y: round(y),
    w: round(w),
    h: round(h),
    ratio: round(ratio),
    mask: shape,
    ...(typeof natural === "number" &&
    Number.isInteger(natural) &&
    natural > 0 &&
    natural < 100000
      ? { natural }
      : {}),
  };
}
export function parseCrop(value: string | null) {
  if (!value || value.length > 500) return null;
  try {
    return readCrop(JSON.parse(value));
  } catch {
    return null;
  }
}
export function frameCrop(
  ratio: number,
  aspect: number,
  mask: Mask = "rect",
): Crop {
  const f = aspect / ratio;
  const w = Math.min(1, f),
    h = Math.min(1, 1 / f);
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h, ratio, mask };
}
export function moveCrop(
  crop: Crop,
  handle: Handle,
  dx: number,
  dy: number,
  aspect?: number,
): Crop {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return crop;
  const { x, y, w, h, ratio } = crop;
  if (handle === "move")
    return { ...crop, x: clamp(x + dx, 0, 1 - w), y: clamp(y + dy, 0, 1 - h) };
  const left = handle.endsWith("w"),
    top = handle.startsWith("n");
  const anchorX = left ? x + w : x,
    anchorY = top ? y + h : y;
  const limitX = left ? anchorX : 1 - anchorX,
    limitY = top ? anchorY : 1 - anchorY;
  let width = clamp(
    w + dx * (left ? -1 : 1),
    Math.min(minimum, limitX),
    limitX,
  );
  let height = clamp(
    h + dy * (top ? -1 : 1),
    Math.min(minimum, limitY),
    limitY,
  );
  const lock = crop.mask === "circle" ? 1 : aspect;
  if (lock && lock > 0) {
    const f = lock / ratio;
    const max = Math.min(limitX, limitY * f);
    const min = Math.min(max, minimum * Math.max(1, f));
    width = clamp(
      Math.abs(dx) > Math.abs(dy) * f ? width : height * f,
      min,
      max,
    );
    height = width / f;
  }
  return {
    ...crop,
    w: width,
    h: height,
    x: left ? anchorX - width : anchorX,
    y: top ? anchorY - height : anchorY,
  };
}
export function cropStyles(crop: Crop) {
  const { x, y, w, h, mask, ratio } = crop;
  return {
    frame: {
      display: "block",
      position: "relative" as const,
      overflow: "hidden",
      aspectRatio: String((ratio * w) / h),
      borderRadius:
        mask === "circle"
          ? "50%"
          : mask === "round"
            ? "9%"
            : "var(--radius-md)",
    },
    image: {
      position: "absolute" as const,
      width: 100 / w + "%",
      height: 100 / h + "%",
      left: (-100 * x) / w + "%",
      top: (-100 * y) / h + "%",
      maxWidth: "none",
      borderRadius: 0,
    },
  };
}
export function hasCrop(crop: Crop) {
  return (
    crop.x > 0 || crop.y > 0 || crop.w < 1 || crop.h < 1 || crop.mask !== "rect"
  );
}
