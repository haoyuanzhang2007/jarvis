import { writeReason } from "./reason";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { fileKeyFromUrl } from "@/lib/asset-key";
import { videoLabels } from "@/lib/x-post/parse";
import { assertScopedParent } from "@/lib/page-parent";
import { pageSearchText } from "@/lib/search";
import {
  batchSize,
  topicsOf,
  webLink,
  type Mode,
  type ShelfResult,
  type ShelfRow,
} from "@/lib/shelf";
import { parsePageContent } from "@/lib/validation";
import { AssetBatch } from "../agent/asset-batch";
import type { Actor, Tx } from "../agent/common";
import { createRowCellsInTransaction } from "../row-cells";
import { ShelfError } from "./parse";
import type { Capture } from "./capture";

const fields = {
  title: ["TEXT", "标题", "Title"],
  source: ["TEXT", "来源", "Source"],
  author: ["TEXT", "作者", "Author"],
  url: ["URL", "原文", "Original"],
  topics: ["TEXT", "专题", "Collections"],
  star: ["CHECKBOX", "精选", "Starred"],
  note: ["TEXT", "收藏理由", "Why I saved this"],
  capture: ["TEXT", "保存内容", "Saved content"],
} as const;
type Key = keyof typeof fields;
const keys = Object.keys(fields) as Key[];
const tree = {
  select: {
    id: true,
    title: true,
    parentId: true,
    position: true,
    type: true,
    teamspaceId: true,
    icon: true,
    isFavorite: true,
  },
} as const;
const active = { deletedAt: null, isArchived: false };
const schema = {
  ...tree.select,
  locked: true,
  properties: { select: { id: true, config: true, type: true } },
  views: { select: { id: true, name: true } },
} as const;

// The collection is one ordinary database page. Column identities survive
// renaming and reordering. Never adopt an unrelated page by its title.
export async function shelf(tx: Tx, workspaceId: string) {
  const root = await tx.page.findFirst({
    where: {
      workspaceId,
      type: "DATABASE",
      ...active,
      properties: {
        some: { config: { path: ["jarvisShelf"], equals: "title" } },
      },
    },
    select: schema,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  if (!root) return null;
  const columns = {} as Record<Key, string>;
  for (const k of keys) {
    const property = root.properties.find(
      (p) =>
        p.type === fields[k][0] &&
        (p.config as { jarvisShelf?: string } | null)?.jarvisShelf === k,
    );
    if (!property) throw new ShelfError("schema");
    columns[k] = property.id;
  }
  return { root, columns };
}
async function initialize(tx: Tx, actor: Actor, zh: boolean) {
  const { workspaceId, userId } = actor;
  const title = zh ? "收藏的资料" : "Saved pages";
  const last = await tx.page.aggregate({
    where: { workspaceId, parentId: null },
    _max: { position: true },
  });
  await tx.page.create({
    data: {
      workspaceId,
      createdById: userId,
      title,
      type: "DATABASE",
      searchText: title,
      position: (last._max.position || 0) + 1000,
      properties: {
        create: keys.map((k, i) => ({
          type: fields[k][0],
          name: fields[k][zh ? 1 : 2],
          position: (i + 1) * 1000,
          config: {
            jarvisShelf: k,
            ...(k === "title" ? { primary: true } : {}),
          },
        })),
      },
      views: {
        create: { type: "TABLE", name: zh ? "表格" : "Table", position: 1000 },
      },
    },
    select: { id: true },
  });
  const result = await shelf(tx, workspaceId);
  if (!result) throw new ShelfError("schema");
  return result;
}
export async function lock(tx: Tx, { workspaceId, userId }: Actor) {
  const rows =
    await tx.$queryRaw`SELECT id FROM "Workspace" w WHERE w.id=${workspaceId} AND w."ownerId"=${userId}
    AND NOT EXISTS(SELECT 1 FROM "WorkspaceMember" m WHERE m."workspaceId"=w.id AND m."userId"=${userId} AND m.role<>'OWNER') FOR UPDATE`;
  if (!Array.isArray(rows) || !rows.length) throw new ShelfError("access");
}
export type Details = { note: string; topics: string; star: boolean };
export async function saveCapture(
  actor: Actor,
  url: string,
  details: Details,
  draft: Capture,
  zh: boolean,
  signal: AbortSignal,
) {
  const { workspaceId, userId } = actor;
  const batch = new AssetBatch(actor);
  let committed = false;
  try {
    const result = await prisma.$transaction(
      async (tx) => {
        await lock(tx, actor);
        const existing = await shelf(tx, workspaceId);
        const { root, columns: c } =
          existing || (await initialize(tx, actor, zh));
        if (root.locked) throw new ShelfError("locked");
        const parent = await assertScopedParent(
          { workspaceId, parentId: root.id },
          tx,
        );
        if ("error" in parent || !parent.parentId)
          throw new ShelfError("schema");
        const parentId = parent.parentId;
        const scope = { workspaceId, parentId, ...active };
        if (url) {
          const duplicate = await tx.page.findFirst({
            where: {
              ...scope,
              propertyValues: {
                some: {
                  propertyId: c.url,
                  value: { path: ["text"], equals: url },
                },
              },
            },
            ...tree,
          });
          if (duplicate) return { entry: duplicate, duplicate: true };
        }
        const title = draft.title.trim().slice(0, 500);
        const last = await tx.page.aggregate({
          where: scope,
          _max: { position: true },
        });
        const entry = await tx.page.create({
          data: {
            workspaceId,
            parentId,
            createdById: userId,
            title,
            position: (last._max.position || 0) + 1000,
          },
          ...tree,
        });
        for (const file of draft.files) {
          signal.throwIfAborted();
          const copy = await batch.copy(
            tx,
            entry.id,
            file.name,
            file.bytes,
            file.ext,
            file.mime,
          );
          file.target.attrs = {
            ...file.target.attrs,
            [file.kind === "avatar" ? "avatar" : "src"]: copy.url,
            id: "blk_" + randomUUID(),
          };
        }
        const content = draft.blocks.map((block) => ({
          ...block,
          attrs: { ...block.attrs, id: "blk_" + randomUUID() },
        }));
        const parsed = parsePageContent(
          JSON.stringify({ type: "doc", content }),
        );
        if (!parsed.ok || !content.length) throw new ShelfError("large");
        const stored = await tx.page.update({
          where: { id: entry.id },
          data: {
            content: parsed.doc as Prisma.InputJsonValue,
            searchText: pageSearchText(title, parsed.doc),
          },
          select: { updatedAt: true },
        });
        const cells = new Map<string, Prisma.InputJsonValue>([
          [c.source, { text: draft.source }],
          [c.author, { text: draft.author.slice(0, 200) }],
          [c.url, { text: url }],
          [c.capture, { text: draft.capture }],
          [c.note, { text: details.note }],
          [c.star, { checked: details.star }],
          [c.topics, { text: topicsOf(details.topics).join(", ") }],
        ]);
        await createRowCellsInTransaction(tx, parentId, entry.id, title, cells);
        if (
          details.note &&
          !(await writeReason(tx, entry.id, actor.userId, details.note))
        )
          throw new ShelfError("large");
        signal.throwIfAborted();
        const database = {
          ...root,
          properties: undefined,
          isShelf: true as const,
        };
        return {
          entry,
          database: existing ? undefined : database,
          duplicate: false,
          version: stored.updatedAt.toISOString(),
        };
      },
      { timeout: 20000 },
    );
    committed = true;
    return result;
  } finally {
    await batch.finish(committed);
  }
}
export async function organize(
  actor: Actor,
  id: string,
  update: Partial<Details>,
  previousNote?: string,
) {
  return prisma.$transaction(async (tx) => {
    await lock(tx, actor);
    const s = await shelf(tx, actor.workspaceId);
    if (!s || s.root.locked) throw new ShelfError("locked");
    // A discussion edit must not invalidate an in-flight title, summary
    // or body save. Lock the row without advancing the document version.
    const writable = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Page"
      WHERE "workspaceId"=${actor.workspaceId} AND "parentId"=${s.root.id} AND id=${id}
      AND type='PAGE' AND NOT locked AND "deletedAt" IS NULL AND NOT "isArchived" FOR UPDATE`;
    if (!writable.length) throw new ShelfError("locked");
    if (update.topics !== undefined || update.star !== undefined)
      await tx.page.update({ where: { id }, data: { updatedAt: new Date() } });
    if (update.note !== undefined) {
      if (previousNote !== undefined) {
        const current = await tx.propertyValue.findUnique({
          where: {
            propertyId_pageId: { pageId: id, propertyId: s.columns.note },
          },
          select: { value: true },
        });
        if (
          ((current?.value as { text?: string } | null)?.text ?? "").trim() !==
          previousNote.trim()
        )
          throw new ShelfError("stale");
      }
      if (!(await writeReason(tx, id, actor.userId, update.note)))
        throw new ShelfError("locked");
    }
    for (const k of ["topics", "note", "star"] as const) {
      if (update[k] === undefined) continue;
      const value =
        k === "star"
          ? { checked: update.star! }
          : {
              text:
                k === "topics"
                  ? topicsOf(update.topics!).join(", ")
                  : update.note!,
            };
      const key = { propertyId: s.columns[k], pageId: id };
      await tx.propertyValue.upsert({
        where: { propertyId_pageId: key },
        create: { ...key, value },
        update: { value },
      });
    }
  });
}
export type Query = {
  mode: Mode;
  q: string;
  topic: string;
  source: string;
  offset: number;
  seed: string;
  recent: string[];
  groups: boolean;
};
export async function listShelf(
  workspaceId: string,
  input: Query,
): Promise<ShelfResult> {
  const s = await shelf(prisma, workspaceId);
  if (!s) return { root: null, rows: [], more: false, groups: [] };
  const {
    columns: c,
    root: { id: root },
  } = s;
  const scope = Prisma.sql`p."workspaceId"=${workspaceId} AND p."parentId"=${root} AND p.type='PAGE'
    AND p."deletedAt" IS NULL AND NOT p."isArchived"`;
  const split = Prisma.sql`regexp_split_to_table(t.value->>'text','[,，、\n]')`;
  if (input.groups) {
    const groups = await prisma.$queryRaw<{ name: string; count: number }[]>`
      SELECT trim(tag) name,count(distinct p.id)::int AS count FROM "Page" p
      JOIN "PropertyValue" t ON t."pageId"=p.id AND t."propertyId"=${c.topics}
      CROSS JOIN LATERAL ${split} tag WHERE ${scope} AND trim(tag)<>'' GROUP BY trim(tag) ORDER BY count DESC,name`;
    return { root, groups, rows: [], more: false };
  }
  const { q, topic, mode, source, recent, seed, offset } = input;
  const clauses = [scope];
  if (q)
    clauses.push(Prisma.sql`(strpos(lower(p."searchText"),lower(${q}))>0 OR strpos(lower(p.title),lower(${q}))>0
    OR EXISTS(SELECT 1 FROM "PropertyValue" v WHERE v."pageId"=p.id
      AND v."propertyId" IN (${Prisma.join([c.author, c.note, c.topics, c.url])}) AND strpos(lower(v.value->>'text'),lower(${q}))>0))`);
  if (source)
    clauses.push(
      Prisma.sql`EXISTS(SELECT 1 FROM "PropertyValue" v WHERE v."pageId"=p.id AND v."propertyId"=${c.source} AND v.value->>'text'=${source})`,
    );
  if (topic)
    clauses.push(Prisma.sql`EXISTS(SELECT 1 FROM "PropertyValue" t CROSS JOIN LATERAL ${split} tag
    WHERE t."pageId"=p.id AND t."propertyId"=${c.topics} AND trim(tag)=${topic})`);
  const starred = Prisma.sql`EXISTS(SELECT 1 FROM "PropertyValue" v WHERE v."pageId"=p.id AND v."propertyId"=${c.star} AND v.value->>'checked'='true')`;
  if (mode === "star") clauses.push(starred);
  const order =
    mode === "shuffle"
      ? Prisma.sql`md5(p.id || ${seed})`
      : mode === "revisit"
        ? Prisma.sql`
    ${recent.length ? Prisma.sql`p.id IN (${Prisma.join(recent)}) ASC,` : Prisma.empty}
    (p."createdAt"<now()-interval '7 days') DESC, ${starred} DESC, md5(p.id || ${seed})`
        : Prisma.sql`p."createdAt" DESC`;
  // Limit IDs before projecting snippets and fetching any cells or assets.
  const rows = await prisma.$queryRaw<
    (Omit<ShelfRow, "created"> & { created: Date })[]
  >`
    WITH hits AS MATERIALIZED (SELECT p.id,row_number() OVER (ORDER BY ${order},p.id) AS pos
      FROM "Page" p WHERE ${Prisma.join(clauses, " AND ")} ORDER BY pos LIMIT ${batchSize + 1} OFFSET ${offset})
    SELECT p.id,p.title,p."updatedAt" AS version,p."createdAt" AS created,left(coalesce(p."searchText",''),620) AS excerpt,
      coalesce(v.cells->${c.author}->>'text','') author,coalesce(v.cells->${c.source}->>'text','') source,
      coalesce(v.cells->${c.topics}->>'text','') topics,coalesce(v.cells->${c.url}->>'text','') url,
      coalesce(v.cells->${c.note}->>'text','') note,coalesce(v.cells->${c.capture}->>'text','') capture,
      coalesce(v.cells->${c.star}->>'checked'='true',false) star,
      CASE WHEN v.cells->${c.source}->>'text'='X' THEN
        strpos(p."searchText",${videoLabels[0]})>0 OR strpos(p."searchText",${videoLabels[1]})>0
        ELSE false END AS "videoPending",
      (SELECT a.url FROM "Asset" a WHERE a."pageId"=p.id AND a."mimeType" LIKE 'image/%' AND a.name NOT LIKE '%avatar%' ORDER BY a.id LIMIT 1) image
    FROM hits h JOIN "Page" p ON p.id=h.id
    LEFT JOIN LATERAL (SELECT jsonb_object_agg("propertyId",value) cells FROM "PropertyValue" WHERE "pageId"=p.id
      AND "propertyId" IN (${Prisma.join(Object.values(c))})) v ON true ORDER BY h.pos`;
  return {
    root,
    more: rows.length > batchSize,
    rows: rows.slice(0, batchSize).map((r) => ({
      ...r,
      created: r.created.toISOString(),
      excerpt: excerpt(r),
      url: webLink(r.url),
      image: r.image && fileKeyFromUrl(r.image, workspaceId) ? r.image : null,
    })),
  };
}
export async function createShelf(actor: Actor, zh: boolean) {
  return prisma.$transaction(async (tx) => {
    await lock(tx, actor);
    const { root } =
      (await shelf(tx, actor.workspaceId)) || (await initialize(tx, actor, zh));
    return {
      database: { ...root, properties: undefined, isShelf: true as const },
    };
  });
}
// Used only for a local owner's database route. Explicit table/view links
// always go to the regular database surface, even if the columns change.
export async function shelfRoot(workspaceId: string) {
  const root = await prisma.page.findFirst({
    where: {
      workspaceId,
      type: "DATABASE",
      ...active,
      properties: {
        some: { config: { path: ["jarvisShelf"], equals: "title" } },
      },
    },
    select: { id: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return root?.id;
}

function excerpt(r: Pick<ShelfRow, "title" | "author" | "excerpt" | "source">) {
  let text = r.excerpt.startsWith(r.title + " ")
    ? r.excerpt.slice(r.title.length + 1)
    : r.excerpt;
  if (r.source === "X" && text.startsWith(r.author + " "))
    text = text.slice(r.author.length + 1);
  return text === r.title ? "" : text;
}
