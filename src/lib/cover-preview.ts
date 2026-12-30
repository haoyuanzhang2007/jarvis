import { decodeCover } from "./page-cover";
import { isUploadedPicture } from "./page-visuals";

// This URL is for display only. Never persist it as the asset or use it for
// downloads. Keep remote URLs (including signed ones) and animation intact.
export function coverPreviewUrl(url: string) {
  return isUploadedPicture(url) && /\.jpe?g$/i.test(url) ? url + "?preview=cover" : url;
}

type Page = { parentId: string | null; coverUrl?: string | null };

export function rootCoverPreviews(pages: readonly Page[]) {
  const urls = new Set<string>();
  for (const page of pages) {
    if (page.parentId || !page.coverUrl) continue;
    const url = decodeCover(page.coverUrl)?.value.url;
    if (!url) continue;
    const preview = coverPreviewUrl(url);
    if (preview !== url) urls.add(preview);
    if (urls.size === 4) break;
  }
  return [...urls];
}

// Only used for the local owner's Home. Do not hold decoded images or start
// more work after navigation. A live banner can join the same image request.
export function prepareRootCovers(pages: readonly Page[]) {
  const urls = rootCoverPreviews(pages);
  let stopped = false;
  const next = () => {
    if (stopped || !urls.length) return;
    const image = new Image();
    image.decoding = "async";
    image.fetchPriority = "low";
    image.onload = image.onerror = next;
    image.src = urls.shift()!;
  };
  const frame = requestAnimationFrame(() => { next(); next(); });
  return () => { stopped = true; cancelAnimationFrame(frame); };
}
