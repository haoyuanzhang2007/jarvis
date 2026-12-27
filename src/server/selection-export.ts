import { prisma } from "@/lib/db";
import {
  attachmentZipPath,
  buildWorkspaceZip,
  collectExportPageIds,
  type WorkspaceZipFile,
} from "@/lib/export-format";
import { docBlocks } from "@/lib/page-export";
import {
  MAX_SELECTION_BYTES,
  exportStem,
  type SelectionOptions,
} from "@/lib/selection-export";
import { storageDriver } from "@/lib/storage";
import { collectFileUrls, fileKeyFromUrl } from "@/lib/trash";
import { getDatabase } from "./queries/database";
import { displayDatabase } from "./queries/database-display";
import {
  extension,
  renderSelection,
  selectionMimes,
  textContent,
  type ExportDocument,
} from "./selection-render";
import { projectTable } from "./selection-table";

export class ExportError extends Error {
  constructor(public readonly status: 403 | 404 | 409 | 413) {
    super("Export unavailable");
  }
}
type PageRef = {
  id: string;
  parentId: string | null;
  type: string;
  title: string;
};
const meta = { id: true, type: true, parentId: true, title: true } as const;
const scope = (userId: string) => ({
  deletedAt: null,
  workspace: {
    ownerId: userId,
    members: { some: { userId, role: "OWNER" as const } },
  },
});

// A folder stem is also the base name of its document. Avoid case-only
// conflicts on macOS and reserve archive internals before traversing the tree.
function archiveNames() {
  const taken = new Set([
    "attachments",
    "readme.md",
    "manifest.json",
    "__proto__",
  ]);
  return (parent: string, title: string, ext: string) => {
    const base = parent + exportStem(title);
    let path = base,
      n = 1;
    while (
      taken.has(path.toLowerCase()) ||
      taken.has((path + "." + ext).toLowerCase())
    ) {
      path = base + " (" + ++n + ")";
    }
    taken.add(path.toLowerCase());
    taken.add((path + "." + ext).toLowerCase());
    return path;
  };
}

export async function exportSelection(
  userId: string,
  opts: SelectionOptions,
  signal?: AbortSignal,
) {
  const root = await prisma.page.findFirst({
    where: { id: opts.pageId, ...scope(userId) },
    select: {
      ...meta,
      workspaceId: true,
      workspace: { select: { slug: true } },
    },
  });
  if (!root) throw new ExportError(404);
  const { workspaceId } = root;
  const where = { workspaceId, ...scope(userId) };
  const refs: PageRef[] = opts.subpages
    ? await prisma.page.findMany({
        where,
        select: meta,
        orderBy: [{ position: "asc" }, { id: "asc" }],
      })
    : [root];
  const byId = new Map(refs.map((p) => [p.id, p]));
  const ids = collectExportPageIds(refs, {
    rootIds: [root.id],
    includeSubpages: opts.subpages,
  });
  const children = new Set(refs.map((p) => p.parentId));
  const tableRows = new Map<string, Set<string>>();
  const folders = new Map<string, string>();
  const names = archiveNames();
  const files: WorkspaceZipFile[] = [];
  const assets = new Map<string, Uint8Array>();
  const links = new Map<string, string>();
  let total = 0;
  const budget = (amount: number) => {
    total += amount;
    if (total > MAX_SELECTION_BYTES || files.length >= 2048)
      throw new ExportError(413);
  };
  const capture = async (doc: ExportDocument) => {
    if (!opts.includeFiles) return;
    const urls = collectFileUrls([
      doc.content,
      doc.coverUrl,
      doc.table?.data.rows,
    ]);
    for (const url of urls) {
      signal?.throwIfAborted();
      if (assets.has(url)) continue;
      const key = fileKeyFromUrl(url, workspaceId);
      const relative = attachmentZipPath(url);
      if (!key || !relative) continue;
      const stored = await storageDriver().get(key);
      if (!stored) throw new ExportError(409);
      budget(stored.body.byteLength);
      assets.set(url, stored.body);
      // Local uploads can include source files. Never give active attachments
      // executable extensions in an unpacked selection.
      const path =
        /\.(?:png|jpe?g|gif|webp|avif|heic|pdf|mp[34]|mov|webm|wav|m4a|ogg|aac|docx?|xlsx?|pptx?|csv|tsv|txt|md|zip)$/i.test(
          relative,
        )
          ? relative
          : relative + ".bin";
      links.set(url, path);
      files.push({
        kind: "attachment",
        path,
        content: stored.body,
        mimeType: stored.contentType,
      });
    }
  };
  // Read only selected bodies in small windows. A row has a separate page
  // file only if it has content and was included in the exported view.
  for (let cursor = 0; cursor < ids.length; cursor += 24) {
    signal?.throwIfAborted();
    const batch = ids.slice(cursor, cursor + 24);
    const pages = await prisma.page.findMany({
      where: { ...where, id: { in: batch } },
      select: { ...meta, content: true, coverUrl: true, updatedAt: true },
    });
    const bodies = new Map(pages.map((p) => [p.id, p]));
    for (const id of batch) {
      signal?.throwIfAborted();
      const ref = byId.get(id);
      const page = bodies.get(id);
      if (
        !ref ||
        !page ||
        ref.parentId !== page.parentId ||
        ref.type !== page.type
      )
        throw new ExportError(409);
      const parent = id === root.id ? null : page.parentId;
      if (parent && !folders.has(parent)) continue;
      const allowed = parent ? tableRows.get(parent) : undefined;
      if (allowed && !allowed.has(id)) continue;
      const title = page.title || "Untitled";
      const doc: ExportDocument = {
        title,
        comments: [],
        content: opts.includeFiles ? page.content : textContent(page.content),
        coverUrl: opts.includeFiles ? page.coverUrl : null,
      };
      const database = page.type === "DATABASE";
      if (database) {
        const source = await getDatabase(id, null, { rowLimit: 20_000 });
        if (source.nextRowCursor) throw new ExportError(413);
        const table = projectTable(
          displayDatabase(source),
          id,
          title,
          id === root.id ? opts.viewId : undefined,
          opts.includeFiles,
        );
        if (!table) throw new ExportError(409);
        doc.table = table;
        if (opts.subpages)
          tableRows.set(id, new Set(table.data.rows.map((r) => String(r.id))));
      }
      if (opts.comments)
        doc.comments = await prisma.comment.findMany({
          where: { pageId: id, page: where },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: {
            body: true,
            quote: true,
            createdAt: true,
            author: { select: { name: true } },
          },
        });
      if (
        allowed &&
        !database &&
        !children.has(id) &&
        !doc.comments.length &&
        !doc.coverUrl &&
        !docBlocks(doc.content).some(
          (b) => b.type !== "paragraph" || b.content?.length,
        )
      )
        continue;
      const ext = extension(opts.format, database);
      const parentDir = parent ? (folders.get(parent) ?? "") : "";
      const stem = names(parentDir, title, ext);
      folders.set(id, opts.folders && stem.length < 700 ? stem + "/" : "");
      await capture(doc);
      let content = await renderSelection(doc, opts, assets);
      if (typeof content === "string" && links.size && opts.format !== "json") {
        const prefix = "../".repeat(parentDir.split("/").length - 1);
        content = content.replace(
          /\/api\/files\/[A-Za-z0-9_-]+\/[A-Za-z0-9._-]+/g,
          (url) => (links.has(url) ? prefix + links.get(url) : url),
        );
      }
      budget(
        typeof content === "string"
          ? Buffer.byteLength(content)
          : content.byteLength,
      );
      files.push({
        path: stem + "." + ext,
        kind: database ? "database" : "page",
        pageId: id,
        content,
        mimeType: selectionMimes[ext],
      });
    }
  }
  signal?.throwIfAborted();
  // Recheck after expensive table queries and PDF rendering; a concurrent
  // move or trash operation cannot turn a stale selection into a download.
  const selected = files.flatMap((f) => (f.pageId ? [f.pageId] : []));
  if (
    !selected.includes(root.id) ||
    (await prisma.page.count({ where: { ...where, id: { in: selected } } })) !==
      selected.length
  )
    throw new ExportError(409);
  const single = files.length === 1 ? files[0] : null;
  const bytes = single
    ? Buffer.from(single.content)
    : await buildWorkspaceZip({
        workspaceName: root.title || "Untitled",
        includeSubpages: opts.subpages,
        files,
      });
  if (bytes.length > MAX_SELECTION_BYTES) throw new ExportError(413);
  return {
    slug: root.workspace.slug,
    name: single ? single.path : exportStem(root.title) + ".zip",
    mime: single?.mimeType ?? selectionMimes.zip,
    bytes,
  };
}
