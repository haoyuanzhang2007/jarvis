import { createHash } from "node:crypto";

const width = 2560;
const previews = new Map<string, Promise<Uint8Array | null>>();

// Progressive camera JPEGs can block WebKit for seconds even when only the
// top strip is visible. Produce one baseline JPEG, preserving aspect ratio,
// orientation and the full range of the existing object-position controls.
async function resize(bytes: Uint8Array) {
  try {
    const sharp = (await import("sharp")).default;
    const image = sharp(bytes, { limitInputPixels: 48_000_000, failOn: "error" });
    const info = await image.metadata();
    if (info.format !== "jpeg" || (info.pages ?? 1) > 1 ||
        Math.max(info.width, info.height) <= width) return null;
    const result = await image.rotate()
      .resize(width, width, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 90, progressive: false })
      .toBuffer();
    return result.byteLength <= 4 * 1024 * 1024 ? result : null;
  } catch {
    // A missing platform encoder or an unsupported photo must not lose a cover.
    return null;
  }
}

// Only called AFTER the normal asset access checks and storage read. Key by
// content so replacing or deleting a file cannot resurrect old image bytes.
// Share concurrent encodes and keep at most 8 small derivatives in memory.
export async function coverPreview(bytes: Uint8Array) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff ||
      bytes.byteLength > 32 * 1024 * 1024) return bytes;
  const key = createHash("sha256").update(bytes).digest("hex");
  const hit = previews.get(key);
  if (hit) previews.delete(key);
  else if (previews.size >= 8) previews.delete(previews.keys().next().value!);
  const pending = hit ?? resize(bytes);
  previews.set(key, pending);
  return (await pending) ?? bytes;
}
