/** The local export endpoint accepts choices, never a path or document body. */
export const exportFormats = ["pdf", "html", "md", "json"] as const;
export const paperSizes = ["A4", "A3", "Letter", "Legal", "Tabloid"] as const;
export const MAX_SELECTION_BYTES = 64 * 1024 * 1024;
export type SelectionOptions = {
  pageId: string;
  format: (typeof exportFormats)[number];
  view: "current" | "default";
  viewId?: string;
  includeFiles: boolean;
  subpages: boolean;
  folders: boolean;
  comments: boolean;
  paper: (typeof paperSizes)[number];
  scale: number;
};

export const defaultSelection = {
  format: "md",
  view: "current",
  includeFiles: true,
  subpages: false,
  folders: true,
  comments: false,
  paper: "A4",
  scale: 100,
} as const;

export function initialOptions(
  pageId: string,
  viewId?: string | null,
): SelectionOptions {
  return { ...defaultSelection, pageId, ...(viewId ? { viewId } : {}) };
}

export function selectionOptions(value: unknown): SelectionOptions | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const key = (s: unknown): s is string =>
    typeof s === "string" && /^[a-zA-Z0-9_-]{1,180}$/.test(s);
  if (
    Object.keys(source).some(
      (field) =>
        field !== "pageId" &&
        field !== "viewId" &&
        !Object.hasOwn(defaultSelection, field),
    ) ||
    !key(source.pageId) ||
    (source.viewId !== undefined && !key(source.viewId))
  )
    return null;
  const opts = {
    ...initialOptions(source.pageId),
    ...source,
  } as SelectionOptions;
  if (
    !exportFormats.includes(opts.format) ||
    !paperSizes.includes(opts.paper) ||
    (opts.view !== "current" && opts.view !== "default") ||
    ![opts.includeFiles, opts.subpages, opts.folders, opts.comments].every(
      (x) => typeof x === "boolean",
    ) ||
    !Number.isInteger(opts.scale) ||
    opts.scale < 25 ||
    opts.scale > 200
  )
    return null;
  if (opts.format !== "html") opts.comments = false;
  if (opts.view === "default") delete opts.viewId;
  return opts;
}

export function exportStem(value: string) {
  const name = value
    .normalize("NFC")
    .replace(/[/\\:*?"<>|\p{Cc}\p{Cf}]+/gu, " ")
    .replace(/\.{2,}/g, ".")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[. ]+|[. ]+$/g, "");
  const encoder = new TextEncoder();
  let stem = "",
    bytes = 0;
  for (const char of name) {
    const size = encoder.encode(char).length;
    if (bytes + size > 152) break;
    stem += char;
    bytes += size;
  }
  return stem.replace(/[. ]+$/g, "") || "Untitled";
}
