import { MAX_DOCUMENT_BYTES } from "./agent-files";

export const pdfByteLimit = MAX_DOCUMENT_BYTES;
export const pdfZoomLevels = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4] as const;

export function isUploadedPdf(src: string) {
  return /^\/api\/files\/[\w-]+\/[\w-][\w.-]*\.pdf$/i.test(src);
}

/** Fit a PDF page inside the stage. Keep the raster bounded independently of
 * the CSS zoom so large/scanned pages cannot allocate a huge canvas. */
export function pdfViewport(
  page: { width: number; height: number },
  stage: { width: number; height: number },
  zoom: number,
  pixelRatio: number,
) {
  const { width, height } = page;
  if (
    ![width, height, stage.width, stage.height, zoom, pixelRatio].every(
      (n) => Number.isFinite(n) && n > 0,
    )
  ) {
    return null;
  }
  const scale =
    Math.min(stage.width / width, stage.height / height) * Math.min(4, zoom);
  const rasterScale = Math.min(
    scale * Math.min(2.5, pixelRatio),
    4096 / Math.max(width, height),
    Math.sqrt(8_000_000 / (width * height)),
  );
  if (
    !Number.isFinite(rasterScale) ||
    rasterScale <= 0 ||
    !Number.isFinite(scale)
  )
    return null;
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
    rasterScale,
    canvasWidth: Math.max(1, Math.floor(width * rasterScale)),
    canvasHeight: Math.max(1, Math.floor(height * rasterScale)),
  };
}

export function pdfPageNumber(value: string, pages: number) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || !/^\d+$/.test(value.trim()) || pages < 1)
    return null;
  return Math.min(pages, Math.max(1, n));
}
