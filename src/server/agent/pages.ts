import { reminderChanges } from "@/server/page-reminders";
import type { Page, Prisma } from "@prisma/client";
import type { PassageEdit } from "@/lib/discussion-moves";
import type { BlockDoc } from "@/lib/blocks";
import { parsePageIcon } from "@/lib/page-icon";
import { COVER_ART } from "@/lib/page-visuals";
import { decodeCover, GRADIENTS } from "@/lib/page-cover";
import { assertScopedParent } from "@/lib/page-parent";
import { pageSearchText } from "@/lib/search";
import { primaryColumn } from "@/lib/database-primary";
import { isEmptyPageDocument } from "@/lib/empty-page";
import { seedDatabaseStructure } from "@/server/database-structure";
import { type Actor, type Tx, type Args, type AgentRun, check, required, editable, json, str, fingerprint } from "./common";
import { formatPreview } from "./format-preview";
import {bindDatabaseCharts} from "./live-chart";
import {readArticle} from "./article";
import { linesPreview, pagePreview } from "./preview";
import { replaceSelection } from "./selection";
import { editBlocks, editDocument, fromMarkdown, readBlocks } from "./documents";
import type { ChangeResult, Journal, Writer } from "./journal";

const stale = "The page changed. Read it again before editing. Do not overwrite the newer text.";

export function rememberPage(run: AgentRun, page: Pick<Page, "id" | "updatedAt">) {
  run.seen.set(page.id, page.updatedAt.toISOString());
}

export function checkPage(run: AgentRun, page: Page, mustRead = false) {
  const seen = run.seen.get(page.id);
  check(!mustRead || (seen && run.readPages.has(page.id)), "Call read_page first to see the current content.");
  check(!seen || seen === page.updatedAt.toISOString(), stale);
}

function description(page: Page) {
  return { id: page.id, title: page.title, type: page.type, parentId: page.parentId, icon: page.icon };
}

export function agentCover(raw: unknown) {
  check(typeof raw === "string", "Choose a built-in cover.");
  const key = raw.toLowerCase().trim();
  if (!key) return null;
  const image = COVER_ART.find(item => item.name.toLowerCase() === key || item.url === key);
  if (image) return image.url;
  if (Object.hasOwn(GRADIENTS, key)) return GRADIENTS[key as keyof typeof GRADIENTS];
  const color = Object.values(GRADIENTS).find(value => value === "linear-gradient(" + key + ", " + key + ")");
  check(color, "Use a color preset or built-in artwork name, e.g. sage, sky, lavender, coast.");
  return color;
}

function pageIcon(value: unknown) {
  check(typeof value === "string", "Choose an emoji or a symbol.");
  if (!value.trim()) return null;
  const icon = parsePageIcon(value);
  check(icon.kind === "emoji" || icon.kind === "symbol", "Choose an emoji or built-in symbol.");
  return icon.value;
}

export function pageResult(page: Page, includeContent: boolean, offset = 0, charOffset = 0, parentBlockId?:string, article=false) {
  const cover = decodeCover(page.coverUrl)?.value;
  const coverName = cover?.type === "gradient" ? cover.gradientId : cover?.type === "image"
    ? COVER_ART.find(art => art.url === cover.url)?.name ?? "custom" : null;
  return {
    ...description(page), locked: page.locked, schemaLocked: page.schemaLocked,
    appearance: { cover: coverName, font: page.font, lineSpacing: page.lineSpacing,
      fullWidth: page.fullWidth, smallText: page.smallText },
    ...(includeContent ? (article?readArticle:readBlocks)(page.content, offset, charOffset, parentBlockId) : {}),
  };
}

type PageJournal = Pick<Journal, "tx" | "record"> & {
  run: Pick<AgentRun,"userId" | "workspaceId" | "assistantName" | "model" | "messageId" | "decision" | "changes">;
};
export async function rowTitle(journal: PageJournal, row: Page) {
  const { tx, record, run } = journal;
  if (!row.parentId) return;
  const parent = await tx.page.findFirst({ where: { id: row.parentId, workspaceId: run.workspaceId }, select: { type: true } });
  if (parent?.type !== "DATABASE") return;
  await editable(tx, run, row.parentId);
  const primary = primaryColumn(await tx.property.findMany({
    where: { databasePageId: row.parentId }, orderBy: { position: "asc" },
  }));
  if (!primary || primary.type !== "TEXT") return;
  const key = { propertyId: primary.id, pageId: row.id };
  const where = { propertyId_pageId: key };
  const old = await tx.propertyValue.findUnique({ where });
  const value = { text: row.title };
  const cell = await tx.propertyValue.upsert({ where, create: { ...key, value }, update: { value } });
  record("propertyValue", old, cell);
}

type PageOptions = { document?: BlockDoc; database?: boolean; icon?: string | null };

export async function createScopedPage(tx: Tx, run: Actor, title: string, requestedParent: string | null, options: PageOptions) {
  const { workspaceId, userId } = run;
  const scope = await assertScopedParent({ workspaceId, parentId: requestedParent }, tx);
  check("ok" in scope, "Choose a parent page in this workspace.");
  const parentId = scope.parentId;
  const parent = parentId ? await editable(tx, run, parentId) : null;
  check(!(parent?.type === "DATABASE" && options.database), "A database cannot be created as a database row.");
  const last = await tx.page.aggregate({ where: { workspaceId, parentId }, _max: { position: true } });
  const content = options.document ?? fromMarkdown("");
  const page = await tx.page.create({
    data: {
      workspaceId, parentId, type: options.database ? "DATABASE" : "PAGE", title: title.slice(0, 500),
      createdById: userId, position: (last._max.position ?? 0) + 1000,
      teamspaceId: parent?.teamspaceId, icon: options.icon, content: json(content),
      searchText: pageSearchText(title, content),
    },
  });
  return { page, parent };
}

export async function newPage(journal: Journal, title: string, requestedParent: string | null, options: PageOptions = {}) {
  const { tx, run, record } = journal;
  const { page, parent } = await createScopedPage(tx, run, title, requestedParent, options);
  record("page", null, page);
  if (options.database) {
    await seedDatabaseStructure(page.id, false, tx);
    for (const property of await tx.property.findMany({ where: { databasePageId: page.id } })) record("property", null, property);
    for (const view of await tx.databaseView.findMany({ where: { databasePageId: page.id } })) record("databaseView", null, view);
  } else if (parent?.type === "DATABASE") await rowTitle(journal, page);
  return page;
}

export async function patchPage(journal: PageJournal, page: Page, patch: Prisma.PageUncheckedUpdateInput) {
  const { tx, record, run } = journal;
  const title = typeof patch.title === "string" ? patch.title : page.title;
  const body = patch.content ?? page.content;
  if (title !== page.title || patch.content !== undefined) {
    await tx.pageVersion.create({
      data: {
        pageId: page.id, title: page.title,
        ...(page.content == null ? {} : { content: json(page.content) }),
        createdById: run.userId, summary: "Before Jarvis edit",
        origin: {kind: "agent", name:(run.assistantName||"Jarvis").slice(0,120), model: run.model, ...(run.decision ? {effort:run.decision.effort} : {}), messageId: run.messageId, step: run.changes.length},
      },
    });
    patch.searchText = pageSearchText(title, body);
  }
  const updated = await tx.page.update({
    where: { id: page.id, workspaceId: run.workspaceId, updatedAt: page.updatedAt, locked: false },
    data: patch.content === undefined ? patch : { ...patch,...reminderChanges(page.content,patch.content,run.userId) },
  });
  record("page", page, updated);
  if (updated.title !== page.title && updated.parentId) await rowTitle(journal, updated);
  return updated;
}

function pageDescription(page: Page, updated?: Page): ChangeResult {
  const current = updated ?? page;
  return {
    pageId: current.id, label: current.title || "Untitled",
    preview: pagePreview(updated ? page : undefined, current),
    result: { page: description(current) },
  };
}

export const createPage: Writer = async (j, args) => {
  const name = args.title ?? str(args.filename).split(/[\\/]/).at(-1)?.replace(/\.md$/i, "");
  const title = required(name, "title", 500);
  const page = await newPage(j, title, str(args.parentId) || null, {
    document: await bindDatabaseCharts(j,fromMarkdown(str(args.markdown))), icon: "icon" in args ? pageIcon(args.icon) : null,
  });
  return pageDescription(page);
};

export function pageWriter(tool: string): Writer {
  return async (j, args) => {
    const selection = tool === "edit_selection" ? j.run.selection : undefined;
    const page = await editable(j.tx, j.run, selection?.pageId ?? str(args.pageId));
    const patch: Prisma.PageUncheckedUpdateInput = {};
    const editsBody = tool !== "update_page" || "content" in args;
    const rewrite = tool === "format_blocks" || tool === "update_page" && editsBody || ["replace_all", "revise_passages", "replace", "delete", "update",
      "replace_block", "remove_block", "set_checked", "duplicate_block", "move_block", "insert_before", "insert_after", "insert"].includes(str(args.action));
    checkPage(j.run, page, !!args.blockId || !!args.parentBlockId || tool === "format_blocks" || (rewrite && !isEmptyPageDocument(page.content)));
    if (tool === "update_page") {
      check(!("locked" in args), "Change locks in the page menu.");
      if ("title" in args) patch.title = required(args.title, "title", 500);
      if ("icon" in args) patch.icon = pageIcon(args.icon);
      if ("coverUrl" in args) patch.coverUrl = agentCover(args.coverUrl);
      for (const key of ["fullWidth", "smallText"] as const) if (typeof args[key] === "boolean") patch[key] = args[key];
      for (const key of ["font", "lineSpacing"] as const) if (typeof args[key] === "string") patch[key] = args[key];
    }
    const edits: PassageEdit[] = [];
    if (editsBody) {
      check(page.type === "PAGE", "This is a database. Use database_manage to edit it.");
      const body = selection ? replaceSelection(page.content, selection, args, edit => edits.push(edit))
        : tool === "edit_page" ? editDocument(page.content, args, (_, position, {find, text}) => edits.push({...position,find,text}))
        : editBlocks(page.content, args, tool);
      if (fingerprint(body) !== fingerprint(page.content)) patch.content = json(await bindDatabaseCharts(j,body,page.content));
    }
    if (!Object.keys(patch).length) return pageDescription(page, page);
    const updated = await patchPage(j, page, patch);
    if (edits.length && patch.content) j.recordTextEdits({pageId:page.id,before:page.content,after:updated.content,edits});
    const result = pageDescription(page, updated);
    if(tool==="edit_page" && args.action==="revise_passages" && Array.isArray(args.passages)){
      const before=args.passages.map(item=>String(item.find)).join("\n");
      const after=args.passages.map(item=>String(item.text)).join("\n");
      result.preview=linesPreview(before,after)??result.preview;
      result.result={page:description(updated),passages:args.passages.length};
    }
    if (tool === "format_blocks") {
      result.preview = formatPreview(page.content,updated.content,args) ?? result.preview;
    }
    return result;
  };
}

async function movePage(j: Journal, page: Page, args: Args) {
  const { tx, run } = j;
  check(typeof args.parentId === "string", "Choose a destination. An empty parentId means workspace root.");
  const scope = await assertScopedParent({
    workspaceId: run.workspaceId, pageId: page.id, parentId: args.parentId,
  }, tx);
  check("ok" in scope, "Choose a valid destination in this workspace.");
  const parentId = scope.parentId;
  if (page.parentId) {
    const old = await editable(tx, run, page.parentId);
    check(old.type !== "DATABASE", "Keep database rows inside their database.");
  }
  let next = parentId;
  const seen = new Set([page.id]);
  while (next) {
    check(!seen.has(next) && seen.size < 100, "This move would create a cycle.");
    seen.add(next);
    const target = await editable(tx, run, next);
    check(target.type !== "DATABASE" || next !== parentId, "Create a row instead of moving a page into a database.");
    if (next === parentId) check(target.teamspaceId === page.teamspaceId, "Use the page menu to move across teamspaces.");
    next = target.parentId;
  }
  const tail = await tx.page.aggregate({ where: { workspaceId: run.workspaceId, parentId }, _max: { position: true } });
  return patchPage(j, page, { parentId, position: (tail._max.position ?? 0) + 1000 });
}

export const lifecycle: Writer = async (j, args) => {
  const { tx, run } = j;
  const restore = args.action === "restore";
  const page = await editable(tx, run, str(args.pageId), restore);
  checkPage(run, page);
  if (args.action === "move") {
    const moved = await movePage(j, page, args);
    return { ...pageDescription(page, moved), result: { moved: description(moved) } };
  }
  if (args.action === "duplicate") {
    check(page.type === "PAGE", "Duplicate the database from the workspace menu.");
    const copy = await newPage(j, page.title + " (copy)", str(args.parentId) || page.parentId, {
      document: page.content as BlockDoc | undefined, icon: page.icon,
    });
    return pageDescription(copy);
  }
  check(restore || args.action === "archive");
  if (restore && page.parentId) await editable(tx, run, page.parentId);
  const stamp = restore ? null : new Date();
  const pages = [page];
  // Limit restoration to the subtree archived at the same time. Independently
  // trashed children must stay in the trash.
  for (let i = 0; i < pages.length; i++) {
    const children = await tx.page.findMany({
      where: { parentId: pages[i].id, workspaceId: run.workspaceId, deletedAt: page.deletedAt },
      take: 101, select: { id: true },
    });
    check(children.length + pages.length <= 100, "Move large subtrees from the page menu.");
    for (const child of children) pages.push(await editable(tx, run, child.id, restore));
  }
  if (!restore) pages.reverse();
  for (const row of pages) await patchPage(j, row, { deletedAt: stamp, isArchived: !restore });
  return { label: page.title, pageId: page.id, result: { pageId: page.id, archived: !restore, count: pages.length } };
};
