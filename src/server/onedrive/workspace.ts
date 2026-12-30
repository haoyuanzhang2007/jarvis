import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { assertScopedParent } from "@/lib/page-parent";
import { pageSearchText } from "@/lib/search";
import { parsePageContent } from "@/lib/validation";
import { normalized, tables, recordKey, type Kind } from "@/lib/drive/records";
export { references, verifyRows } from "@/lib/drive/records";
import { ensure, digest, json, type Rows, type Row } from "./vault";

type Tx = Prisma.TransactionClient;
export type Scope = {
  workspaceId: string;
  userId: string;
  slug: string;
  name?: string;
};
const {
  page,
  property,
  view,
  value: cell,
  source,
  comment,
  asset,
  favorite,
} = tables;
const select = <T extends z.ZodObject>(s: T) =>
  Object.fromEntries(Object.keys(s.shape).map((k) => [k, true])) as {
    [K in keyof T["shape"]]: true;
  };
const convert = (
  row: Row,
  from: string,
  to: string,
  slugFrom: string,
  slugTo: string,
): Row =>
  JSON.parse(
    JSON.stringify(row)
      .replaceAll("/api/files/" + from + "/", "/api/files/" + to + "/")
      .replaceAll("/w/" + slugFrom + "/", "/w/" + slugTo + "/"),
  );
export const localize = (row: Row, s: Scope) =>
  convert(row, normalized, s.workspaceId, normalized, s.slug);

function relations(s: Scope) {
  const pages = { workspaceId: s.workspaceId, deletedAt: null };
  return {
    pages,
    db: { databasePage: pages },
    related: { page: pages },
    stars: { page: pages, userId: s.userId },
    links: { host: pages, source: pages },
  };
}

// Local commits are the durable outbox. Poll narrow revision columns when
// idle, including purges and rows changed outside the mounted editor.
export async function fingerprint(db: Tx, s: Scope) {
  const w = relations(s);
  const byId = { id: "asc" } as const,
    rev = { id: true, updatedAt: true };
  const ids = { id: true };
  return digest(
    json(
      await Promise.all([
        db.page.findMany({ where: w.pages, orderBy: byId, select: rev }),
        db.comment.findMany({ where: w.related, orderBy: byId, select: rev }),
        db.property.findMany({ where: w.db, orderBy: byId, select: rev }),
        db.databaseView.findMany({ where: w.db, orderBy: byId, select: rev }),
        db.propertyValue.findMany({
          where: w.related,
          orderBy: byId,
          select: rev,
        }),
        db.favorite.findMany({ where: w.stars, orderBy: byId, select: ids }),
        db.asset.findMany({
          where: w.related,
          orderBy: byId,
          select: { id: true, pageId: true, url: true, size: true },
        }),
        db.databaseSource.findMany({
          where: w.links,
          orderBy: [{ hostId: "asc" }, { sourceId: "asc" }],
          select: select(source),
        }),
      ]),
    ),
  );
}
export async function capture(db: Tx, s: Scope): Promise<Rows> {
  const w = relations(s);
  const result: Rows = new Map();
  function add(kind: Kind, values: Row[]) {
    for (const raw of values) {
      const data = convert(raw, s.workspaceId, normalized, s.slug, normalized);
      const k = recordKey(kind, data);
      ensure(!result.has(k));
      result.set(k, data);
    }
  }
  // Explicit column lists deliberately omit credentials, local author IDs,
  // agent dispatch/suggestion state, version logs, schedules and permissions.
  add("page", await db.page.findMany({ where: w.pages, select: select(page) }));
  add(
    "property",
    await db.property.findMany({ where: w.db, select: select(property) }),
  );
  add(
    "value",
    await db.propertyValue.findMany({
      where: { ...w.related, property: w.db },
      select: select(cell),
    }),
  );
  add(
    "view",
    await db.databaseView.findMany({ where: w.db, select: select(view) }),
  );
  add(
    "source",
    await db.databaseSource.findMany({
      where: w.links,
      select: select(source),
    }),
  );
  add(
    "comment",
    await db.comment.findMany({ where: w.related, select: select(comment) }),
  );
  add(
    "favorite",
    await db.favorite.findMany({ where: w.stars, select: select(favorite) }),
  );
  add(
    "asset",
    await db.asset.findMany({
      where: {
        ...w.related,
        url: { startsWith: "/api/files/" + s.workspaceId + "/" },
      },
      select: select(asset),
    }),
  );
  return result;
}
export function changes(before: Rows, after: Rows) {
  return [...new Set([...before.keys(), ...after.keys()])].filter(
    (k) => json(before.get(k)) !== json(after.get(k)),
  );
}
function input(x: unknown) {
  return x === null ? Prisma.DbNull : (x as Prisma.InputJsonValue);
}
const txOptions = {
  isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
  timeout: 120000,
  maxWait: 10000,
};
export async function applyRows(
  client: PrismaClient,
  s: Scope,
  before: Rows,
  after: Rows,
  stamp: string,
) {
  const delta = changes(before, after);
  const pages = new Set<string>();
  const workspaceId = s.workspaceId,
    userId = s.userId;
  if (!delta.length) return [];
  await client.$transaction(async (db) => {
    ensure((await fingerprint(db, s)) === stamp, "busy");
    const w = relations(s);
    const deleted = delta.filter((k) => !after.has(k));
    const updated = delta.filter((k) => after.has(k));
    const changed = (k: string) => localize(after.get(k)!, s);
    const restoring = updated
      .filter((k) => k.startsWith("page:") && !before.has(k))
      .map((k) => k.slice(5));
    const restored = new Map(
      (
        await db.page.findMany({
          where: {
            id: { in: restoring },
            workspaceId,
            deletedAt: { not: null },
          },
          select: { id: true, title: true, content: true },
        })
      ).map((p) => [p.id, p] as const),
    );
    // Intentionally never hard-delete a page. Local history and attachments
    // remain restorable in Trash, including during a remote purge.
    for (const k of deleted) {
      const r = before.get(k)!;
      if (k.startsWith("page:")) {
        const id = String(r.id);
        await db.page.update({
          where: { id, workspaceId },
          data: { deletedAt: new Date() },
        });
        pages.add(id);
        continue;
      }
      const owner = String(r.pageId || r.databasePageId || r.hostId);
      if (!after.has("page:" + owner)) continue;
      pages.add(owner);
      const id = String(r.id);
      switch (k.split(":")[0]) {
        case "comment":
          await db.comment.deleteMany({ where: { id, ...w.related } });
          break;
        case "value":
          await db.propertyValue.deleteMany({
            where: {
              pageId: owner,
              propertyId: String(r.propertyId),
              ...w.related,
            },
          });
          break;
        case "view":
          await db.databaseView.deleteMany({ where: { id, ...w.db } });
          break;
        case "favorite":
          await db.favorite.deleteMany({ where: { pageId: owner, userId } });
          break;
        case "source":
          await db.databaseSource.deleteMany({
            where: { hostId: owner, sourceId: String(r.sourceId) },
          });
          break;
        case "asset":
          await db.asset.deleteMany({ where: { id, pageId: owner } });
          break;
        case "property":
          await db.property.deleteMany({ where: { id, ...w.db } });
          break;
      }
    }
    for (const k of updated.filter((k) => k.startsWith("page:"))) {
      const r = page.parse(changed(k));
      const { id, content, ...fields } = r;
      pages.add(id);
      const parsed =
        content === null ? null : parsePageContent(JSON.stringify(content));
      if (parsed) ensure(parsed.ok, "invalid");
      const document = parsed?.ok ? parsed.doc : null;
      const data = {
        ...fields,
        parentId: null,
        subOfId: null,
        content: input(document),
        searchText: pageSearchText(r.title, document),
        deletedAt: null,
      };
      if (before.has(k) || restored.has(id)) {
        const old = before.has(k)
          ? localize(before.get(k)!, s)
          : restored.get(id);
        if (
          old &&
          (old.title !== r.title || json(old.content) !== json(document))
        ) {
          await db.pageVersion.create({
            data: {
              pageId: id,
              title: String(old.title),
              content: input(old.content),
              createdById: userId,
              summary: "OneDrive",
            },
          });
        }
        await db.page.update({ where: { id, workspaceId }, data });
      } else
        await db.page.create({
          data: { id, ...data, workspaceId, createdById: userId },
        });
    }
    // Connect foreign keys only after all incoming pages exist.
    for (const k of updated.filter((k) => k.startsWith("page:"))) {
      const { id, parentId, subOfId } = page.parse(after.get(k));
      if (
        parentId ||
        subOfId ||
        before.get(k)?.parentId ||
        before.get(k)?.subOfId ||
        restored.has(id)
      ) {
        const parent = await assertScopedParent(
          { workspaceId, pageId: id, parentId },
          db,
        );
        ensure("ok" in parent, "relation");
        const subOf = await assertScopedParent(
          { workspaceId, pageId: id, parentId: subOfId },
          db,
        );
        ensure("ok" in subOf, "relation");
        await db.page.update({
          where: { id, workspaceId },
          data: { parentId: parent.parentId, subOfId: subOf.parentId },
        });
      }
    }
    for (const kind of [
      "property",
      "view",
      "value",
      "source",
      "favorite",
      "asset",
      "comment",
    ]) {
      for (const k of updated.filter((k) => k.startsWith(kind + ":"))) {
        const r = changed(k);
        const owner = String(r.pageId || r.databasePageId || r.hostId);
        const exists = before.has(k);
        pages.add(owner);
        if (kind === "property") {
          const data = property.parse(r);
          const payload = { ...data, config: input(data.config) };
          if (
            exists ||
            (restored.has(owner) &&
              (await db.property.count({ where: { id: data.id, ...w.db } })))
          )
            await db.property.update({
              where: { id: data.id, ...w.db },
              data: payload,
            });
          else await db.property.create({ data: payload });
        } else if (kind === "view") {
          const data = view.parse(r);
          const payload = { ...data, config: input(data.config) };
          if (
            exists ||
            (restored.has(owner) &&
              (await db.databaseView.count({
                where: { id: data.id, ...w.db },
              })))
          )
            await db.databaseView.update({
              where: { id: data.id, ...w.db },
              data: payload,
            });
          else await db.databaseView.create({ data: payload });
        } else if (kind === "value") {
          const { propertyId, pageId, value } = cell.parse(r);
          await db.propertyValue.upsert({
            where: { propertyId_pageId: { propertyId, pageId } },
            create: { propertyId, pageId, value: input(value) },
            update: { value: input(value) },
          });
        } else if (kind === "source") {
          await db.databaseSource.createMany({
            data: [source.parse(r)],
            skipDuplicates: true,
          });
        } else if (kind === "favorite") {
          await db.favorite.createMany({
            data: [{ userId, pageId: owner }],
            skipDuplicates: true,
          });
        } else if (kind === "asset") {
          const data = asset.parse(r);
          if (
            exists ||
            (restored.has(owner) &&
              (await db.asset.count({ where: { id: data.id, ...w.related } })))
          )
            await db.asset.update({
              where: { id: data.id, ...w.related },
              data,
            });
          else await db.asset.create({ data });
        } else if (kind === "comment") {
          const data = comment.parse(r);
          const payload = {
            ...data,
            parentId: null,
            anchorRanges: input(data.anchorRanges),
          };
          if (
            exists ||
            (restored.has(owner) &&
              (await db.comment.count({
                where: { id: data.id, ...w.related },
              })))
          )
            await db.comment.update({
              where: { id: data.id, ...w.related },
              data: payload,
            });
          else
            await db.comment.create({ data: { ...payload, authorId: userId } });
        }
      }
    }
    for (const k of updated.filter((k) => k.startsWith("comment:"))) {
      const { id, parentId } = comment.parse(after.get(k));
      if (parentId)
        await db.comment.update({
          where: { id, ...w.related },
          data: { parentId },
        });
    }
  }, txOptions);
  return [...pages];
}
