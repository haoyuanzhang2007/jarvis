import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { rateLimit } from "@/lib/api-guard";
import { readJsonBody, bodyReadError } from "@/lib/body-limit";
import { localMode, localRequest } from "@/lib/local-mode";
import { getWorkspaceAccess } from "@/lib/permissions";
import { shelfModels, reasonLimit } from "@/lib/shelf";
import { XPostError } from "@/lib/x-post";
import { canonical, ShelfError, sourceOf } from "@/server/shelf/parse";
import { capture } from "@/server/shelf/capture";
import {
  listShelf,
  organize,
  saveCapture,
  createShelf,
} from "@/server/shelf/pages";
export const runtime = "nodejs";
const field = (limit: number) =>
  z
    .string()
    .trim()
    .max(limit)
    .refine((s) => !s.includes("\0"));
const details = z.object({
  note: field(reasonLimit),
  topics: field(500),
  star: z.boolean(),
});
const id = z.string().min(1).max(128);
const command = z.object({
  workspaceId: id,
  action: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("list"),
      mode: z.enum(["recent", "revisit", "shuffle", "star"]),
      q: field(180),
      source: field(20),
      topic: field(500),
      offset: z.number().int().min(0).max(10000000),
      seed: field(64),
      recent: z.array(id).max(20),
      groups: z.boolean(),
    }),
    z.object({
      kind: z.literal("edit"),
      id,
      changes: details.partial(),
      previousNote: field(reasonLimit).optional(),
    }),
    z.object({ kind: z.literal("create") }),
    z.object({ kind: z.literal("video"), id, version: z.string().datetime() }),
    z.object({
      kind: z.literal("ask"),
      question: field(500).refine((q) => q.length > 0),
      model: z.enum(shelfModels),
    }),
    z.object({
      kind: z.literal("classify"),
      id,
      version: z.string().datetime(),
      keepTitle: z.boolean(),
    }),
    z.object({
      kind: z.literal("save"),
      via: z.enum(["X", "YouTube", "WeChat", "web", "text", "blank"]),
      url: field(4096),
      text: field(300000),
      title: field(500),
      details,
    }),
  ]),
});
const reply = (value: unknown, status = 200) =>
  Response.json(value, {
    status,
    headers: { "cache-control": "private, no-store" },
  });
export async function POST(req: Request) {
  const h = req.headers;
  if (
    !localMode() ||
    !localRequest(h) ||
    h.get("x-jarvis-shelf") !== "1" ||
    h.get("content-type")?.split(";")[0] !== "application/json"
  )
    return reply({ error: "access" }, 403);
  const user = await getCurrentUser();
  if (!user) return reply({ error: "access" }, 401);
  let data;
  try {
    data = command.safeParse(await readJsonBody(req, 1300000));
  } catch (e) {
    return bodyReadError(e);
  }
  if (!data.success) return reply({ error: "invalid" }, 400);
  const { action, workspaceId } = data.data;
  if (
    (await getWorkspaceAccess(user.id, workspaceId))?.role !== "OWNER" ||
    !(await prisma.workspace.findFirst({
      where: { id: workspaceId, ownerId: user.id },
      select: { id: true },
    }))
  )
    return reply({ error: "access" }, 403);
  const actor = { workspaceId, userId: user.id },
    zh = user.locale.startsWith("zh");
  try {
    if (action.kind === "list")
      return reply(await listShelf(workspaceId, action));
    if (action.kind === "create") return reply(await createShelf(actor, zh));
    if (action.kind === "video") {
      const limit = rateLimit(req, "shelf-video", 8, 60000, {
        userId: user.id,
      });
      if (limit) return limit;
      const { saveMissingVideo } = await import("@/server/shelf/video");
      await saveMissingVideo(
        actor,
        action.id,
        action.version,
        AbortSignal.any([req.signal, AbortSignal.timeout(40000)]),
      );
      return reply({ ok: true });
    }
    if (action.kind === "ask") {
      const limit = rateLimit(req, "shelf-ask", 10, 60000, { userId: user.id });
      if (limit) return limit;
      const { askShelf } = await import("@/server/shelf/ask");
      return reply(
        await askShelf(
          actor,
          action.question,
          action.model,
          zh,
          AbortSignal.any([req.signal, AbortSignal.timeout(90000)]),
        ).catch((e) => {
          if (e instanceof ShelfError) throw e;
          throw new ShelfError("ai");
        }),
      );
    }
    if (action.kind === "classify") {
      const limit = rateLimit(req, "shelf-classify", 18, 60000, {
        userId: user.id,
      });
      if (limit) return limit;
      const { classify } = await import("@/server/shelf/classify");
      return reply(
        await classify(
          actor,
          action.id,
          action.version,
          action.keepTitle,
          zh,
          AbortSignal.any([req.signal, AbortSignal.timeout(45000)]),
        ).catch((e) => {
          if (e instanceof ShelfError) throw e;
          throw new ShelfError("ai");
        }),
      );
    }
    if (action.kind === "edit") {
      await organize(actor, action.id, action.changes, action.previousNote);
      return reply({ ok: true });
    }
    const limited = rateLimit(req, "shelf-save", 30, 60000, {
      userId: user.id,
    });
    if (limited) return limited;
    const raw = action.url;
    const url = canonical(
      raw &&
        /^(?:(?:www|mobile|m)\.)?(?:twitter\.com|x\.com|youtu\.be|youtube\.com|mp\.weixin\.qq\.com)\//i.test(
          raw,
        )
        ? "https://" + raw
        : raw,
    );
    const blank = action.via === "blank";
    if (
      (blank && (url || action.text)) ||
      (!blank &&
        action.via !== "text" &&
        (!url ||
          action.text ||
          (action.via !== "web" && sourceOf(url) !== action.via))) ||
      (action.via === "text" && !action.text)
    )
      throw new ShelfError("url");
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(50000)]);
    const draft = blank
      ? {
          title: zh ? "无标题" : "Untitled",
          author: "",
          source: "text",
          blocks: [{ type: "paragraph" }],
          images: [],
          files: [],
          capture: "blank",
        }
      : await capture(url, action.text, zh, signal).catch((e) => {
          if (e instanceof ShelfError) throw e;
          throw new ShelfError(
            e instanceof XPostError && e.issue === "large" ? "large" : "fetch",
          );
        });
    if (action.title) draft.title = action.title;
    signal.throwIfAborted();
    return reply(
      await saveCapture(actor, url, action.details, draft, zh, signal),
    );
  } catch (e) {
    return e instanceof ShelfError
      ? reply({ error: e.message }, 422)
      : reply({ error: "save" }, 500);
  }
}
