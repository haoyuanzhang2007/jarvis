import { reminderChanges } from "@/server/page-reminders";
import { trackAnchorMoves, type DocumentEdits } from "../discussions/anchor-moves";
import { Prisma } from "@prisma/client";
import type { AttachmentPatch } from "./asset-batch";
import type { DownloadPatch } from "./exports";
import { stageCell, type CellVersions } from "./cell-versions";
import { tableState } from "./table-state";
import { changeVerb } from "@/lib/agent-verbs";
import type { AgentChange } from "@/lib/agent-changes";
import { prisma } from "@/lib/db";
import { withFiles, type FileBatch, type FilePatch } from "./local-documents";
import {
  type Args, type Tx, type AgentRun, type Actor, ToolError, check, json, fingerprint, ownedThread, str, asObject,
} from "./common";

export type Entity =
  | "agentMemory" | "agentSkill" | "table" | "page" | "property" | "databaseView" | "propertyValue" | "template"
  | "comment" | "commentReaction" | "favorite" | "pageFollow" | "notification"
  | "ticket" | "ticketLabel" | "ticketRelation" | "ticketComment" | "label"
  | "project" | "milestone" | "cycle";

export type JournalRow = { id: string };
type Patch = {
  kind: Entity;
  id: string;
  before: Args | null;
  after: string | null;
};
export type Journal = {
  tx: Tx;
  run: AgentRun;
  files: FileBatch;
  signal: AbortSignal;
  recordTextEdits: (edit: DocumentEdits) => void;
  recordFile: (patch: FilePatch) => void;
  recordDownload: (patch: DownloadPatch) => void;
  recordAttachment: (patch: AttachmentPatch) => void;
  record: <T extends JournalRow>(kind: Entity, before: T | null, after: T | null) => void;
};
type Summary = Omit<AgentChange, "id" | "tool" | "undone">;
export type ChangeResult = Summary & { result: unknown };
export type Writer = (journal: Journal, args: Args) => Promise<ChangeResult>;

function stable(row: JournalRow) {
  const copy = { ...row } as Args;
  delete copy.updatedAt;
  return copy;
}
function hashRow(row: JournalRow | null) {
  return row ? fingerprint(stable(row)) : null;
}
export function recordPatch(kind: Entity, before: JournalRow | null, after: JournalRow | null) {
  const id = before?.id ?? after?.id;
  check(id && (!before || !after || before.id === after.id));
  const digest = hashRow(after);
  if (digest === hashRow(before)) return null;
  return { kind, id, before: before && stable(before), after: digest };
}

export async function persistReceipt(tx: Tx, run: AgentRun, tool: string, summary: Summary, patches: unknown) {
  // A cancellation or failed final generation may follow a successful write.
  // Commit the assistant turn and its recovery record with that write.
  const step = run.changes.length;
  const fallback = "Changes saved.";
  const data = { threadId: run.threadId, role: "assistant", body: fallback, userId: null };
  if (!step) {
    await tx.chatMessage.create({ data: { id: run.messageId, ...data } });
  } else {
    const existing = await tx.chatMessage.findFirst({
      where: { id: run.messageId, threadId: run.threadId, role: "assistant", userId: null, changes: { none: { undoneAt: { not: null } } } },
      select: { id: true },
    });
    check(existing, "The conversation changed. Try again.");
  }
  return appendReceipt(tx, run.messageId, step, tool, summary, patches,
    { model: run.model, provider: "codex", ...(run.executionTarget ? {executionTarget:run.executionTarget} : {}), ...(run.decision?{decision:run.decision}:{}), ...(run.reads?.length ? { reads: run.reads } : {}) }, run.changes);
}

export async function appendReceipt(tx: Tx, messageId: string, step: number, tool: string, summary: Summary,
  patches: unknown, previous: Args, changes: AgentChange[]) {
  const row = await tx.agentChange.create({
    data: { messageId, step, tool, label: summary.label.slice(0, 500), pageId: summary.pageId, patches: json(patches) },
    select: { id: true },
  });
  const change: AgentChange = { id: row.id, tool, ...summary };
  const meta = { ...previous, changes: [...changes, change] };
  await tx.chatMessage.update({ where: { id: messageId }, data: { meta: json(meta) } });
  return change;
}

export async function writeWithUndo(run: AgentRun, tool: string, args: Args, writer: Writer, signal: AbortSignal) {
  signal.throwIfAborted();
  check(run.changes.length < 30, "This request has made 30 changes. Continue in another message.");
  // Capture the exact versions produced by this transaction. A second
  // lookup after commit could accidentally trust a later edit by the user.
  const versions = new Map<string, string>();
  const cells: CellVersions = new Map();
  const operation = await withFiles(run, files => prisma.$transaction(async tx => {
    await ownedThread(tx, run, run.threadId);
    if(run.discussion){
      const task=await tx.comment.findFirst({where:{id:run.discussion.questionId,authorId:run.userId,
        page:{workspaceId:run.workspaceId,deletedAt:null}},select:{agent:true}});
      const assignment=asObject(task?.agent);
      check(assignment.kind==="request"&&assignment.status==="running"&&assignment.messageId===run.messageId&&
        assignment.threadId===run.threadId,"The discussion is no longer active.");
    }
    const edits: DocumentEdits[] = [];
    const patches: (Patch | FilePatch | DownloadPatch | AttachmentPatch)[] = [];
    const record: Journal["record"] = (kind, before, after) => {
      if (kind === "propertyValue") stageCell(run, cells, before, after);
      const patch = recordPatch(kind, before, after);
      if (patch) patches.push(patch);
      if ((kind === "page" || kind === "table") && after && "updatedAt" in after && after.updatedAt instanceof Date) {
        versions.set(after.id, after.updatedAt.toISOString());
      } else if ((kind === "databaseView" || kind === "property") && after && "updatedAt" in after && after.updatedAt instanceof Date) {
        versions.set(kind + "/" + after.id, after.updatedAt.toISOString());
      }
    };
    const { result, ...summary } = await writer({
      tx, run, record, files, signal, recordTextEdits: edit => edits.push(edit), recordFile: patch => patches.push(patch), recordDownload: patch => patches.push(patch), recordAttachment: patch => patches.push(patch),
    }, args);
    signal.throwIfAborted();
    if (!patches.length) return { result, change: null };
    check(patches.length <= 250 && JSON.stringify(patches).length <= 5_000_000,
      "This change is too large to undo at once. Split it into smaller steps.");
    const change = await persistReceipt(tx, run, tool, { ...summary, verb: changeVerb(tool, args) }, patches);
    for (const edit of edits) await trackAnchorMoves(tx,change.id,edit);
    await files.flush(signal);
    signal.throwIfAborted();
    return { result, change };
  }, { isolationLevel: "Serializable", timeout: 20_000 }));
  if (operation.change) run.changes.push(operation.change);
  for (const [id, version] of versions) run.seen.set(id, version);
  for (const [id, row] of cells) (run.cells ??= new Map()).set(id, row);
  return operation;
}

const conflict = "This item has changed since the assistant edited it. Your newer changes have been kept.";

/** The actor and workspace are resolved afresh. Undo only accepts a message
 * identifier from the UI. Entity IDs and old values come from private rows. */
async function lookup(tx: Tx, owner: Actor, patch: Patch) {
  const id = patch.id;
  const { workspaceId, userId } = owner;
  const page = { workspaceId, locked: false };
  const databasePage = { ...page, schemaLocked: false };
  switch (patch.kind) {
    case "agentMemory": return tx.agentMemory.findFirst({ where: { id, workspaceId, userId } });
    case "agentSkill": {
      const row = await tx.agentSkill.findFirst({ where: { workspaceId, userId, pageId: id, page: { workspaceId } } });
      return row && { ...row, id };
    }
    case "table": return tableState(tx, owner, id);
    case "page": return tx.page.findFirst({ where: { id, ...page, suggestionSession: null } });
    case "property": return tx.property.findFirst({ where: { id, databasePage } });
    case "databaseView": return tx.databaseView.findFirst({ where: { id, databasePage } });
    case "propertyValue": return tx.propertyValue.findFirst({
      where: { id, page, property: { databasePage: page } },
    });
    case "comment": return tx.comment.findFirst({ where: { id, page } });
    case "commentReaction": return tx.commentReaction.findFirst({ where: { id, userId, comment: { page } } });
    case "favorite": return tx.favorite.findFirst({ where: { id, userId, page: { workspaceId } } });
    case "pageFollow": return tx.pageFollow.findFirst({ where: { id, userId, page: { workspaceId } } });
    case "notification": return tx.notification.findFirst({ where: { id, userId } });
    case "template": return tx.template.findFirst({ where: { id, databasePage } });
    case "ticket": return tx.ticket.findFirst({ where: { id, workspaceId } });
    case "ticketComment": return tx.ticketComment.findFirst({ where: { id, authorId: userId, ticket: { workspaceId } } });
    case "ticketLabel": return tx.ticketLabel.findFirst({ where: { id, ticket: { workspaceId }, label: { workspaceId } } });
    case "ticketRelation": return tx.ticketRelation.findFirst({ where: { id, from: { workspaceId }, to: { workspaceId } } });
    case "label": return tx.label.findFirst({ where: { id, workspaceId } });
    case "project": return tx.project.findFirst({ where: { id, workspaceId } });
    case "milestone": return tx.milestone.findFirst({ where: { id, project: { workspaceId } } });
    case "cycle": return tx.cycle.findFirst({ where: { id, workspaceId } });
    default: throw new ToolError(conflict);
  }
}

type SeedStructure = { properties: string[]; views: string[] };

async function reverseCreate(tx: Tx, patch: Patch, seed?: SeedStructure) {
  const where = { id: patch.id };
  // Soft-remove creations in the same way as the UI. Never cascade over
  // dependent records another person may have added in the meantime.
  switch (patch.kind) {
    case "page": {
      const result = await tx.page.updateMany({
        where: { ...where, children: { none: { deletedAt: null } }, comments: { none: {} },
          skillFor: { none: {} }, instructionFor: { none: {} },
          assets: { none: {} }, shareLinks: { none: {} }, propertyValues: { none: {} },
          properties: { none: seed ? { id: { notIn: seed.properties } } : {} },
          views: { none: seed ? { id: { notIn: seed.views } } : {} }, templates: { none: {} },
        },
        data: { deletedAt: new Date(), isArchived: true },
      });
      check(result.count === 1, conflict);
      return;
    }
    case "ticket": {
      const result = await tx.ticket.updateMany({ where: {
        ...where, children: { none: {} }, relations: { none: {} }, relatedBy: { none: {} },
        labels: { none: {} }, comments: { none: {} },
      }, data: { archived: true, projectId: null, milestoneId: null, cycleId: null, parentId: null } });
      check(result.count === 1, conflict);
      return;
    }
    case "property": return tx.property.delete({ where: { ...where, values: { none: {} } } });
    case "databaseView": return tx.databaseView.delete({ where: {
      ...where, shareLinks: { none: {} }, responses: { none: {} },
    } });
    case "propertyValue": return tx.propertyValue.delete({ where });
    case "comment": return tx.comment.delete({ where: { ...where, replies: { none: {} }, reactions: { none: {} } } });
    case "commentReaction": return tx.commentReaction.delete({ where });
    case "favorite": return tx.favorite.delete({ where });
    case "pageFollow": return tx.pageFollow.delete({ where });
    case "ticketLabel": return tx.ticketLabel.delete({ where });
    case "ticketComment": return tx.ticketComment.delete({ where });
    case "ticketRelation": return tx.ticketRelation.delete({ where });
    case "milestone": return tx.milestone.delete({ where: { ...where, tickets: { none: {} } } });
    case "cycle": return tx.cycle.delete({ where: { ...where, tickets: { none: {} } } });
    case "label": return tx.label.delete({ where: { ...where, tickets: { none: {} } } });
    case "project": return tx.project.delete({ where: { ...where, milestones: { none: {} }, pages: { none: {} },
      members: { none: {} }, invites: { none: {} }, tickets: { none: {} } } });
    case "template": return tx.template.delete({ where: { ...where, runs: { none: {} } } });
    default: throw new ToolError(conflict);
  }
}

async function reverseDelete(tx: Tx, owner: Actor, patch: Patch, old: Args) {
  const { userId, workspaceId } = owner;
  const id = patch.id;
  const pageId = str(old.pageId);
  const page = { workspaceId, deletedAt: null, locked: false };
  switch (patch.kind) {
    case "favorite":
    case "pageFollow": {
      check(old.userId === userId && await tx.page.findFirst({ where: { ...page, id: pageId } }), conflict);
      const data = { id, userId, pageId };
      return patch.kind === "favorite" ? tx.favorite.create({ data }) : tx.pageFollow.create({ data });
    }
    case "commentReaction": {
      const commentId = str(old.commentId);
      check(old.userId === userId && await tx.comment.findFirst({ where: { id: commentId, page } }), conflict);
      return tx.commentReaction.create({ data: { id, userId, commentId, emoji: str(old.emoji) } });
    }
    case "ticketLabel": {
      const labelId = str(old.labelId), ticketId = str(old.ticketId);
      check(await tx.label.count({ where: { id: labelId, workspaceId } }), conflict);
      check(await tx.ticket.count({ where: { id: ticketId, workspaceId } }), conflict);
      return tx.ticketLabel.create({ data: { id, labelId, ticketId } });
    }
    case "ticketRelation": {
      const fromId = str(old.fromId), toId = str(old.toId);
      check(await tx.ticket.count({ where: { id: { in: [fromId, toId] }, workspaceId } }) === 2, conflict);
      return tx.ticketRelation.create({ data: { id, fromId, toId, type: str(old.type) } });
    }
    default: throw new ToolError(conflict);
  }
}

type UndoSource = {messageId:string;step:number}|null;
async function reverseUpdate(tx: Tx, owner: Actor, patch: Patch, old: Args, current: JournalRow, source:UndoSource) {
  const where = { id: patch.id };
  const row = current as Args;
  // Only restore columns affected by the original operation. In particular
  // never restore tenant / creator ids, permission or billing fields.
  const fields = (keys: string) => {
    const result: Args = {};
    for (const key of keys.split(" ")) {
      if (!(key in old) || fingerprint(row[key]) === fingerprint(old[key])) continue;
      result[key] = old[key] === null && ["value", "config", "content"].includes(key) ? Prisma.DbNull : old[key];
    }
    return result;
  };
  switch (patch.kind) {
    case "page": {
      if (old.parentId && (old.parentId !== row.parentId || old.deletedAt !== row.deletedAt)) {
        let parent: string | null = str(old.parentId);
        const visited = new Set([where.id]);
        while (parent) {
          check(!visited.has(parent) && visited.size < 256, conflict);
          visited.add(parent);
          const node: { parentId: string | null } | null = await tx.page.findFirst({
            where: { id: parent, workspaceId: owner.workspaceId, deletedAt: null },
            select: { parentId: true },
          });
          check(node, conflict);
          parent = node.parentId;
        }
      }
      const data = fields("title icon coverUrl fullWidth smallText font lineSpacing content searchText parentId position deletedAt isArchived");
      // Capture the actual document before reversing an edit. This snapshot
      // also covers intermediate states when several edits are undone at once.
      // Undoing a freshly imported attachment must be able to remove its
      // local copy. A historical reference to that copy would keep it alive.
      if (source && ("content" in data || "title" in data)) {
        await tx.pageVersion.create({data:{
          pageId:patch.id, title:str(row.title),
          ...(row.content==null?{}:{content:json(row.content)}),
          createdById:owner.userId, summary:"Undid Jarvis edit",
          origin:{kind:"undo", ...source},
        }});
      }
      return tx.page.update({ where, data: "content" in data ? {...data,...reminderChanges(row.content,old.content,owner.userId)} : data });
    }
    case "property": return tx.property.update({ where, data: fields("name position config") });
    case "databaseView": return tx.databaseView.update({ where, data: fields("name type position config") });
    case "propertyValue": return tx.propertyValue.update({ where, data: fields("value") });
    case "comment": return tx.comment.update({ where, data: fields("body resolved") });
    case "notification": return tx.notification.update({ where, data: fields("read") });
    case "ticket": {
      const data = fields("title description status priority type estimate estimateUnit startDate dueDate completedAt archived projectId milestoneId cycleId assigneeId");
      if (data.description === null) data.description = Prisma.DbNull;
      return tx.ticket.update({ where, data });
    }
    case "project": return tx.project.update({ where, data: fields("name status color summary description icon startDate dueDate") });
    case "cycle": return tx.cycle.update({ where, data: fields("name startDate endDate goal") });
    case "label": return tx.label.update({ where, data: fields("name color") });
    case "milestone": return tx.milestone.update({ where, data: fields("name description dueDate completedAt") });
    default: throw new ToolError(conflict);
  }
}

// Older editors could save a blank caret paragraph on the first focus
// after an agent edit. Require an exact match to both the complete receipt
// and the saved before-image of that one automatic write. Never ignore an
// edited block, a second paragraph, a new reference or a change to a control.
async function savedCaretOnly(tx:Tx, owner:Actor, patch:Patch, current:JournalRow|null) {
  if (!current || !patch.before || !patch.after || patch.kind!=="page") return false;
  const page=asObject(current);
  const doc=asObject(page.content), blocks=doc.content;
  if(!Array.isArray(blocks)||blocks.length<2||asObject(blocks.at(-2)).type==="paragraph")return false;
  const last=asObject(blocks.at(-1));
  const id=str(asObject(last.attrs).id);
  if(!/^blk_[0-9a-f-]{36}$/.test(id) ||
    fingerprint(last)!==fingerprint({type:"paragraph",attrs:{id,textAlign:null,blockColor:null}}))return false;
  const before={...doc,content:blocks.slice(0,-1)};
  const candidate={...current,content:before};
  if(hashRow(candidate)!==patch.after)return false;
  const version=await tx.pageVersion.findFirst({
    where:{pageId:patch.id},orderBy:[{createdAt:"desc"},{id:"desc"}],
    select:{content:true,createdById:true,createdAt:true,origin:true},
  });
  if(!version || version.origin || version.createdById!==owner.userId ||
    !(page.updatedAt instanceof Date) || +page.updatedAt!==+version.createdAt ||
    fingerprint(version.content)!==fingerprint(before))return false;
  const discussion=await tx.comment.findFirst({
    where:{pageId:patch.id,OR:[{blockId:id},{anchorRanges:{array_contains:[{blockId:id}]}}]},
    select:{id:true},
  });
  return !discussion;
}

async function reverse(tx: Tx, owner: Actor, patch: Patch, source: UndoSource, seed?: SeedStructure) {
  const current = await lookup(tx, owner, patch);
  check(hashRow(current) === patch.after || await savedCaretOnly(tx,owner,patch,current), conflict);
  if (patch.kind === "agentMemory") {
    check(!patch.before && current, conflict);
    const removed = await tx.agentMemory.deleteMany({
      where: { id: patch.id, workspaceId: owner.workspaceId, userId: owner.userId }
    });
    check(removed.count === 1, conflict);
    return;
  }
  if (patch.kind === "agentSkill") {
    check(!patch.before && current, conflict);
    const result = await tx.agentSkill.deleteMany({
      where: { workspaceId: owner.workspaceId, userId: owner.userId, pageId: patch.id }
    });
    check(result.count === 1, conflict);
    return;
  }
  if (patch.kind === "table") {
    // Both the schema and the complete row set match their creation state.
    // One timestamp makes this a restorable subtree, including all values.
    check(!patch.before && current && "rows" in current && Array.isArray(current.rows), conflict);
    const result = await tx.page.updateMany({
      where: { workspaceId: owner.workspaceId, OR: [{ id: patch.id }, { parentId: patch.id }], deletedAt: null, skillFor: { none: {} }, instructionFor: { none: {} } },
      data: { deletedAt: new Date(), isArchived: true },
    });
    check(result.count === current.rows.length + 1, conflict);
    return;
  }
  if (seed && (patch.kind === "property" || patch.kind === "databaseView")) {
    // Undoing a database creation moves it to Trash. Keep its original
    // structure so Restore can bring back a usable database, with views.
    check(current && !patch.before, conflict);
    return;
  }
  if (!patch.before) return reverseCreate(tx, patch, seed);
  if (!current) return reverseDelete(tx, owner, patch, patch.before);
  return reverseUpdate(tx, owner, patch, patch.before, current, source);
}

// Configurations outside the current change can reference a column through
// JSON keys or values. Check the final transaction state, so undoing several
// related edits together (including both sides of a relation) remains valid.
async function checkRemovedColumns(tx: Tx, owner:Actor, ids:Set<string>){
  if(!ids.size)return;
  const where={databasePage:{workspaceId:owner.workspaceId}};
  const select={config:true};
  const usesColumn=(value:unknown):boolean=>{
    if(typeof value==="string")return ids.has(value);
    if(!value || typeof value!=="object")return false;
    return Object.entries(value).some(([key,child])=>ids.has(key) || usesColumn(child));
  };
  const unchanged=(rows:{config:unknown}[])=>check(!rows.some(row=>usesColumn(row.config)),conflict);
  unchanged(await tx.databaseView.findMany({where,select}));
  unchanged(await tx.property.findMany({where,select}));
  unchanged(await tx.template.findMany({where,select}));
}

export async function undoChanges(owner: Actor, threadId: string, messageId: string, onlyId?: string) {
  return withFiles(owner, files => prisma.$transaction(async tx => {
    await ownedThread(tx, owner, threadId, false);
    const message = await tx.chatMessage.findFirst({
      where: { id: messageId, threadId, role: "assistant", userId: null },
      select: {
        meta: true,
        changes: { where: { undoneAt: null, ...(onlyId ? { id: onlyId } : {}) }, orderBy: { step: "desc" } },
      },
    });
    check(message && message.changes.length, "These changes are no longer available.");
    const ids = new Set<string>();
    const pages = new Set<string>();
    const removedColumns = new Set<string>();
    for (const change of message.changes) {
      check(Array.isArray(change.patches), conflict);
      const patches = [...change.patches].reverse() as (Patch | FilePatch | DownloadPatch | AttachmentPatch)[];
      const seed = change.tool === "database_manage" && patches.some(p =>
        p.kind === "page" && !p.before && p.id === change.pageId) && patches.some(p => p.kind === "databaseView")
        ? {
            properties: patches.flatMap(p => p.kind === "property" ? [p.id] : []),
            views: patches.flatMap(p => p.kind === "databaseView" ? [p.id] : []),
          } : undefined;
      for (const patch of patches) {
        if (patch.kind === "attachment") {
          check(change.tool === "insert_attachment" && patch.pageId === change.pageId &&
            patches.some(p => p.kind === "page" && p.id === patch.pageId && p.before), conflict);
          await files.assets.undo(tx,patch);
          continue;
        }
        if (patch.kind === "download") {
          check(change.tool === "create_download" && patches.length === 1, conflict);
          // Withdrawing a result cannot affect a copy already downloaded.
          await tx.agentChange.update({ where: { id: change.id }, data: { patches: [] } });
          continue;
        }
        if (patch.kind === "file") {
          check(["edit_local_file","edit_file_cells","edit_office_file"].includes(change.tool), conflict);
          await files.undo(patch);
          continue;
        }
        await reverse(tx, owner, patch, change.tool==="insert_attachment"?null:{messageId, step:change.step}, seed);
        if (!seed && patch.kind === "property" && !patch.before) removedColumns.add(patch.id);
        if (patch.kind === "page" || patch.kind === "table") pages.add(patch.id);
      }
      ids.add(change.id);
      if (change.pageId) pages.add(change.pageId);
    }
    await checkRemovedColumns(tx,owner,removedColumns);
    await markUndone(tx, messageId, ids, message.meta);
    await files.flush();
    return { ids: [...ids], pages: [...pages] };
  }, { isolationLevel: "Serializable", timeout: 20_000 }));
}

export async function markUndone(tx: Tx, messageId: string, ids: Set<string>, previous: unknown) {
  const changed = await tx.agentChange.updateMany({
    where: { messageId, id: { in: [...ids] }, undoneAt: null }, data: { undoneAt: new Date() },
  });
  check(changed.count === ids.size, conflict);
  await tx.commentAnchorMove.deleteMany({where:{changeId:{in:[...ids]}}});
  const meta = (previous ?? {}) as Args;
  const changes = (meta.changes as AgentChange[]).map(change =>
    ids.has(change.id) ? { ...change, undone: true } : change);
  await tx.chatMessage.update({ where: { id: messageId }, data: { meta: json({ ...meta, changes }) } });
}
