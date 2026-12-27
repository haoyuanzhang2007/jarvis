import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import {
  versionTimelineAction,
  previewRevisionAction,
  bookmarkRevisionAction,
  pageAgentLogAction,
} from "../actions/revisions";
import { restorePageVersionAction } from "../actions/page-versions";
import { embeddedDatabase } from "../testing/embedded";
import { claim, finish, recoverDiscussion } from "./jobs";
import { discussionQuery, pageDiscussions } from "../page-discussions";
import {
  readAnswer,
  readAssignment,
  type Assignment,
} from "@/lib/discussion-agent";
import { CODEX_DEFAULT_MODEL as model } from "@/lib/codex-model";
import { ALL_SOURCES } from "@/lib/agent-sources";
import { docToMarkdown, type BlockDoc } from "@/lib/blocks";
import { undoChanges } from "../agent/journal";
import { prepareAgent } from "../agent/runtime";
import { finishReceipt } from "../agent/response";
import { json } from "../agent/common";
import { fromMarkdown } from "../agent/documents";

const context = vi.hoisted(() => ({ db: null as PrismaClient | null }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: userId }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/webhooks", () => ({ dispatchWebhooks: vi.fn() }));
vi.mock("@/lib/db", () => ({
  get prisma() {
    if (!context.db) throw new Error("No temporary database");
    return context.db;
  },
}));
let db: PrismaClient, database: Awaited<ReturnType<typeof embeddedDatabase>>;
let userId: string, workspaceId: string, foreign: string;
const actor = () => ({ workspaceId, userId });
beforeAll(async () => {
  database = await embeddedDatabase();
  db = database.client;
  context.db = db;
  const user = await db.user.create({
    data: {
      email: "discussion@example.invalid",
      name: "Local QA",
      passwordHash: "!",
    },
  });
  userId = user.id;
  const workspace = await db.workspace.create({
    data: {
      name: "Pages",
      slug: "threads",
      ownerId: userId,
      members: { create: { userId, role: "OWNER" } },
      aiProvider: { create: { provider: "codex", model, enabled: true } },
    },
  });
  workspaceId = workspace.id;
  const outside = await db.workspace.create({
    data: {
      name: "Outside",
      slug: "foreign",
      ownerId: userId,
      pages: { create: { createdById: userId, title: "Different workspace" } },
    },
    include: { pages: true },
  });
  foreign = outside.pages[0].id;
}, 45_000);
afterAll(async () => {
  context.db = null;
  await database?.close();
}, 30_000);
const newPage = (title: string, body: string) =>
  db.page.create({
    data: {
      workspaceId,
      createdById: userId,
      title,
      content: json(fromMarkdown(body)),
    },
  });
async function sample() {
  const index = await newPage(
    "Bloom ledger " + randomUUID(),
    "Iris blooms in June.\n\nReview pending.",
  );
  const page = await newPage(
    "Study",
    "Purple iris in May.\n\nThe garden opens in April.",
  );
  const blockId = (page.content as unknown as BlockDoc).content[0].attrs!
    .id as string;
  const assignment: Assignment = {
    kind: "request",
    status: "queued",
    id: randomUUID(),
    name: "Jarvis",
  };
  const root = await db.comment.create({
    data: {
      pageId: page.id,
      authorId: userId,
      body: "@AI Use the ledger to revise the article.",
      quote: "iris",
      blockId,
      anchorFrom: 7,
      anchorTo: 11,
      agent: json(assignment),
    },
  });
  const ticket = { id: assignment.id, commentId: root.id, retry: false };
  return { root, index, page, ticket };
}
const run = (ticket: Parameters<typeof claim>[2]) =>
  db.$transaction((tx) => claim(tx, actor(), ticket));
async function load(id: string, viewer = userId) {
  const page = await db.page.findFirstOrThrow({
    where: { id },
    include: { comments: discussionQuery },
  });
  return {
    ...pageDiscussions(page, viewer),
    body: docToMarkdown(page.content as unknown as BlockDoc),
  };
}
async function tools(job: Awaited<ReturnType<typeof claim>>) {
  const agent = await prepareAgent(
    {
      ...actor(),
      ...job,
      model,
      activePageId: job.pageId,
      history: 0,
      sources: ALL_SOURCES,
    },
    () => {},
  );
  const call = async (name: string, args: Record<string, unknown>) => {
    const out = await agent.tools.call(
      name,
      args,
      new AbortController().signal,
    );
    expect(out.success, out.text).toBe(true);
    return JSON.parse(out.text);
  };
  return { ...agent, call };
}

describe("Discussion workspace MCP", () => {
  it("allows one comment to read the workspace, edit beyond the quote, and undo across pages", async () => {
    const { root, page, index, ticket } = await sample();
    const job = await run(ticket);
    expect(job.question).toBe("Use the ledger to revise the article.");
    expect(job.selection?.range.kind).toBe("text");
    expect(job.readOnly).toBe(false);
    const agent = await tools(job);
    const names = agent.tools.definitions.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "search_pages",
        "edit_selection",
        "read_page",
        "read_page_attachment",
        "edit_page",
        "create_page",
        "database_manage",
      ]),
    );
    expect(agent.system).toMatch(/read the whole current article/);
    expect(agent.system).not.toMatch(
      /only change the annotated range|workspace search is off/i,
    );
    expect(agent.context).toContain("iris");
    expect(agent.context).not.toContain("Different workspace");
    expect(
      (
        await agent.tools.call(
          "read_page",
          { pageId: foreign },
          new AbortController().signal,
        )
      ).success,
    ).toBe(false);
    await agent.call("search_pages", { query: index.title });
    expect(agent.references).toHaveLength(0);
    await agent.call("read_page", { pageId: index.id });
    await agent.call("read_page", { pageId: page.id });
    expect(agent.references.map((r) => r.id)).toEqual([index.id, page.id]);
    for (const [id, find, text] of [
      [page.id, "May", "June"],
      [page.id, "April", "March"],
      [index.id, "pending", "done"],
    ]) {
      await agent.call("edit_page", {
        pageId: id,
        action: "replace_text",
        find,
        text,
      });
    }
    expect(agent.run.changes).toHaveLength(3);
    expect(
      await finishReceipt(agent.run, "Revised.", { steps: [], elapsedMs: 28 }),
    ).toBe(true);
    expect(await db.$transaction((tx) => finish(tx, job, true, false))).toBe(
      true,
    );
    expect(await db.$transaction((tx) => finish(tx, job, true, false))).toBe(
      false,
    );
    const view = await load(page.id);
    expect(view.body).toContain("June");
    expect(view.body).toContain("March");
    expect((await load(index.id)).body).toContain("Review done");
    expect(view.comments[0]).toMatchObject({
      id: root.id,
      quote: "iris",
      agent: { kind: "request", status: "done" },
    });
    expect(view.comments[0].replies).toHaveLength(1);
    const answer = view.comments[0].replies[0];
    expect(answer.agent).toMatchObject({
      kind: "reply",
      requestId: root.id,
      threadId: job.threadId,
      messageId: job.messageId,
      log: {
        changes: expect.arrayContaining([
          expect.objectContaining({ pageId: index.id }),
        ]),
      },
    });
    expect(
      (await load(page.id, "foreign-reader")).comments[0].replies[0].agent,
    ).toBeUndefined();
    await expect(run(ticket)).rejects.toThrow("already");
    await undoChanges(actor(), job.threadId, job.messageId);
    expect((await load(page.id)).body).toContain("May.");
    expect((await load(page.id)).body).toContain("April.");
    expect((await load(index.id)).body).toContain("pending");
    expect((await load(page.id)).comments[0].replies[0].agent).toMatchObject({
      log: {
        changes: [
          expect.objectContaining({ undone: true }),
          expect.objectContaining({ undone: true }),
          expect.objectContaining({ undone: true }),
        ],
      },
    });
  }, 20_000);

  it("keeps the exact editing location for a follow-up, including a shorter prefix replacement and undo", async () => {
    const { page, root, ticket } = await sample();
    const job = await run(ticket);
    const agent = await tools(job);
    await agent.call("edit_selection", { text: "ir" });
    expect(await finishReceipt(agent.run, "Done @AI.", { steps: [] })).toBe(
      true,
    );
    expect(await db.$transaction((tx) => finish(tx, job, true, false))).toBe(
      true,
    );
    const first = await load(page.id);
    expect(first.comments[0]).toMatchObject({
      quote: "ir",
      originalQuote: "iris",
      anchorFrom: 7,
      anchorTo: 9,
    });
    expect(first.comments[0].replies).toHaveLength(1);
    const follow: Assignment = {
      id: randomUUID(),
      kind: "request",
      name: "Jarvis",
      status: "queued",
      follow: true,
    };
    const reply = await db.comment.create({
      data: {
        pageId: page.id,
        parentId: root.id,
        authorId: userId,
        agent: json(follow),
        body: "What changed?",
      },
    });
    const next = await run({
      id: follow.id,
      commentId: reply.id,
      retry: false,
    });
    expect(next.threadId).toBe(job.threadId);
    expect(next.discussion.entries.map((e) => e.author)).toEqual([
      "owner",
      "assistant",
    ]);
    expect(next.discussion.originalQuote).toBe("iris");
    expect(next.spans[0].quote).toBe("ir");
    expect(readAnswer(first.comments[0].replies[0].agent)?.threadId).toBe(
      job.threadId,
    );
    await db.$transaction((tx) => finish(tx, next, false, true));
    await undoChanges(actor(), job.threadId, job.messageId);
    expect((await load(page.id)).comments[0].quote).toBe("iris");
    const restarted = await run({
      id: follow.id,
      commentId: reply.id,
      retry: true,
    });
    expect(restarted.spans[0].quote).toBe("iris");
  }, 12_000);

  it("does not escalate quoted or pasted text, a foreign task, or a replay", async () => {
    const { ticket, page } = await sample();
    const plain = await db.comment.create({
      data: { pageId: page.id, authorId: userId, body: "@AI alter my article" },
    });
    await expect(run({ ...ticket, commentId: plain.id })).rejects.toThrow(
      "unavailable",
    );
    await expect(run({ ...ticket, id: randomUUID() })).rejects.toThrow(
      "unavailable",
    );
    await expect(
      db.$transaction((tx) =>
        claim(tx, { ...actor(), userId: "other" }, ticket),
      ),
    ).rejects.toThrow("unavailable");
    const job = await run(ticket);
    await expect(run(ticket)).rejects.toThrow("already");
    await expect(run({ ...ticket, retry: true })).rejects.toThrow("already");
    const agent = await tools(job);
    expect(await db.$transaction((tx) => finish(tx, job, false, true))).toBe(
      false,
    );
    const task = await db.comment.findFirstOrThrow({
      where: { id: ticket.commentId },
    });
    expect(readAssignment(task.agent)?.status).toBe("stopped");
    expect(
      (
        await agent.tools.call(
          "edit_selection",
          { text: "denied" },
          new AbortController().signal,
        )
      ).success,
    ).toBe(false);
    const retry = await run({ ...ticket, retry: true });
    expect(retry.threadId).toBe(job.threadId);
    expect(retry.messageId).not.toBe(job.messageId);
    expect(await db.$transaction((tx) => finish(tx, job, false, true))).toBe(
      false,
    );
    expect(
      readAssignment(
        (await db.comment.findFirstOrThrow({ where: { id: task.id } })).agent,
      )?.status,
    ).toBe("running");
  });

  it("keeps the receipt when the agent stops after a write", async () => {
    const { ticket, page } = await sample();
    const job = await run(ticket);
    const agent = await tools(job);
    await agent.call("edit_selection", { text: "rose" });
    const saved = await db.$transaction((tx) => finish(tx, job, false, true));
    expect(saved).toBe(true);
    const result = await load(page.id);
    expect(result.comments[0].replies[0].agent).toMatchObject({
      interrupted: true,
      log: { changes: [expect.objectContaining({ tool: "edit_selection" })] },
    });
    await expect(run({ ...ticket, retry: true })).rejects.toThrow("already");
    await undoChanges(actor(), job.threadId, job.messageId);
    expect((await load(page.id)).body).toContain("Purple iris");
  });

  it("treats a missing source range as context, and respects a lock on exactly that page", async () => {
    const { ticket, page, index } = await sample();
    await db.page.update({
      where: { id: page.id },
      data: {
        locked: true,
        content: json(fromMarkdown("An updated article.")),
      },
    });
    const job = await run(ticket);
    expect(job.discussion.anchorMissing).toBe(true);
    const agent = await tools(job);
    expect(agent.tools.definitions.map((d) => d.name)).not.toContain(
      "edit_selection",
    );
    await agent.call("read_page", { pageId: page.id });
    const direct = await agent.tools.call(
      "edit_page",
      { pageId: page.id, action: "append", markdown: "Test" },
      new AbortController().signal,
    );
    expect(direct.success).toBe(false);
    await agent.call("read_page", { pageId: index.id });
    await agent.call("edit_page", {
      pageId: index.id,
      action: "replace_text",
      find: "pending",
      text: "reviewed",
    });
    expect((await load(index.id)).body).toContain("reviewed");
  });
});

describe("Discussion sources", () => {
  it("only reads a still-linked, local, owner-uploaded file from the thread", async () => {
    const dir = await mkdtemp(join(tmpdir(), "latent-disc-"));
    vi.stubEnv("STORAGE_DIR", dir);
    vi.stubEnv("S3_BUCKET", "");
    try {
      const { root, page, ticket } = await sample();
      const data = Buffer.from("Iris blooms in June. 开花时间为六月。");
      await mkdir(join(dir, workspaceId));
      await writeFile(join(dir, workspaceId, "slide.txt"), data);
      const url = "/api/files/" + workspaceId + "/slide.txt";
      const linked = await db.asset.create({
        data: { url, size: data.length, name: "Slide.txt" },
      });
      const body = [
        "@AI Revise using this slide.",
        "📎 Slide.txt",
        url,
        "https://example.invalid/slide.pdf",
        "/api/files/other/file.md",
        "/api/files/" + workspaceId + "/unlinked.txt",
      ].join("\n");
      await db.comment.update({ where: { id: root.id }, data: { body } });
      const job = await run(ticket);
      expect(job.discussion.attachments).toHaveLength(1);
      const agent = await tools(job);
      const args = { attachmentId: job.discussion.attachments![0].id };
      expect(
        await agent.call("read_discussion_attachment", args),
      ).toMatchObject({
        name: "Slide.txt",
        pageId: page.id,
        text: data.toString(),
      });
      const denied = async (attachmentId: string) =>
        expect(
          (
            await agent.tools.call(
              "read_discussion_attachment",
              { attachmentId },
              new AbortController().signal,
            )
          ).success,
        ).toBe(false);
      await denied("doc999");
      await db.comment.update({
        where: { id: root.id },
        data: { body: "@AI Revise." },
      });
      await denied(args.attachmentId);
      await db.comment.update({ where: { id: root.id }, data: { body } });
      await db.asset.delete({ where: { id: linked.id } });
      await denied(args.attachmentId);
      await db.asset.create({
        data: { url, size: data.length, name: "Slide.txt" },
      });
      await denied(args.attachmentId);
    } finally {
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("uses the row and property as context without overwriting a newer manual cell edit", async () => {
    const dbPage = await db.page.create({
      data: {
        workspaceId,
        createdById: userId,
        title: "Notebook",
        type: "DATABASE",
      },
    });
    const record = await db.page.create({
      data: {
        workspaceId,
        createdById: userId,
        parentId: dbPage.id,
        title: "Iris",
      },
    });
    await db.property.create({
      data: {
        databasePageId: dbPage.id,
        type: "TEXT",
        name: "Name",
        position: 0,
      },
    });
    const column = await db.property.create({
      data: {
        databasePageId: dbPage.id,
        type: "TEXT",
        name: "Notes",
        position: 1,
      },
    });
    const value = await db.propertyValue.create({
      data: {
        propertyId: column.id,
        pageId: record.id,
        value: { text: "May" },
      },
    });
    const assignment: Assignment = {
      kind: "request",
      status: "queued",
      id: randomUUID(),
      name: "Jarvis",
    };
    const ask = await db.comment.create({
      data: {
        pageId: record.id,
        authorId: userId,
        body: "@Agent Change Notes to June",
        propertyId: column.id,
        agent: json(assignment),
      },
    });
    const job = await run({
      id: assignment.id,
      commentId: ask.id,
      retry: false,
    });
    expect(job.discussion.property).toMatchObject({
      id: column.id,
      name: "Notes",
      type: "TEXT",
      recordId: record.id,
      databaseId: dbPage.id,
      value: { text: "May" },
    });
    const agent = await tools(job);
    const args = { pageId: record.id, property: "Notes", value: "June" };
    await db.propertyValue.update({
      where: { id: value.id },
      data: { value: { text: "April" } },
    });
    const conflict = await agent.tools.call(
      "update_property_value",
      args,
      new AbortController().signal,
    );
    expect(conflict.success).toBe(false);
    expect(conflict.text).toContain("changed this cell");
    expect(agent.run.changes).toHaveLength(0);
    const latest = async () =>
      (await db.propertyValue.findFirstOrThrow({ where: { id: value.id } }))
        .value;
    expect(await latest()).toEqual({ text: "April" });
    await agent.call("query_database_rows", { databaseId: dbPage.id });
    await agent.call("update_property_value", args);
    expect(await latest()).toEqual({ text: "June" });
    await finishReceipt(agent.run, "June.", { steps: [] });
    expect(await db.$transaction((tx) => finish(tx, job, true, false))).toBe(
      true,
    );
    await undoChanges(actor(), job.threadId, job.messageId);
    expect(await latest()).toEqual({ text: "April" });
  });
});

describe("On-demand discussion history", () => {
  it("finds the first instructions, an old upload and long replies outside the recent window", async () => {
    const { root, page } = await sample();
    const other = await db.comment.create({
      data: { authorId: userId, pageId: foreign, body: "other workspace" },
    });
    const url = "/api/files/" + workspaceId + "/lesson.pptx";
    await db.asset.create({ data: { url, size: 1234, name: "Lesson.pptx" } });
    const long = "Example with escaped text 👋.\n".repeat(1000);
    const archived = [
      "📎 Slide\n" + url,
      long,
      ...Array.from({ length: 78 }, (_, i) => "Note " + i),
    ];
    const time = Date.now() - 90000;
    await db.comment.createMany({
      data: archived.map((body, i) => ({
        parentId: root.id,
        pageId: page.id,
        authorId: userId,
        body,
        createdAt: new Date(time + i * 500),
      })),
    });
    const ask: Assignment = {
      id: randomUUID(),
      kind: "request",
      name: "Jarvis",
      status: "queued",
    };
    const request = await db.comment.create({
      data: {
        pageId: page.id,
        parentId: root.id,
        authorId: userId,
        agent: json(ask),
        body: "@AI Look up the first question.",
      },
    });
    const job = await run({ id: ask.id, commentId: request.id, retry: false });
    expect(job.discussion.historyTruncated).toBe(true);
    expect(job.discussion.entries).toHaveLength(12);
    expect(job.discussion.attachments).toBeUndefined();
    const agent = await tools(job);
    expect(agent.context).not.toContain("Lesson.pptx");
    const messages = new Map<string, string>();
    const uploads = [];
    let args: Record<string, unknown> = {};
    for (let n = 0; n < 20; n++) {
      const history = await agent.call("read_discussion", args);
      expect(history.discussionId).toBe(root.id);
      for (const entry of history.entries)
        messages.set(entry.id, (messages.get(entry.id) ?? "") + entry.text);
      uploads.push(...(history.attachments ?? []));
      if (history.nextOffset === null) break;
      args = {
        offset: history.nextOffset,
        charOffset: history.nextCharOffset ?? 0,
      };
    }
    expect([...messages.values()]).toEqual([
      root.body,
      ...archived,
      request.body,
    ]);
    expect(uploads.map((i) => i.name)).toContain("Lesson.pptx");
    expect(uploads[0]).not.toHaveProperty("url");
    expect(agent.run.discussionFiles?.get(uploads[0].id)).toMatchObject({
      url,
    });
    const closed = await agent.tools.call(
      "read_discussion",
      { discussionId: other.id },
      new AbortController().signal,
    );
    expect(closed.success).toBe(false);
  });

  it("allows retrieval of the complete original selection even when the live block was removed", async () => {
    const { ticket, root } = await sample();
    const quote = "A".repeat(11999) + "🌿" + "original".repeat(1400);
    await db.comment.update({
      where: { id: root.id },
      data: {
        anchorRanges: [
          { blockId: root.blockId, from: 0, to: quote.length, quote },
        ],
      },
    });
    const job = await run(ticket);
    expect(job.discussion.anchorMissing).toBe(true);
    const agent = await tools(job);
    const head = await agent.call("read_discussion", { part: "quote" });
    const tail = await agent.call("read_discussion", {
      part: "quote",
      charOffset: head.nextCharOffset,
    });
    expect(head.originalQuote).toEqual("A".repeat(11999));
    expect(head.originalQuote + tail.originalQuote).toBe(quote);
    expect(tail.nextCharOffset).toBeNull();
  });
});

describe("Recovering a discussion after a stopped process", () => {
  const recover = (ticket: Parameters<typeof claim>[2]) =>
    db.$transaction((tx) => recoverDiscussion(tx, actor(), ticket));
  const expire = async (job: Awaited<ReturnType<typeof claim>>) => {
    await db.comment.update({
      where: { id: job.discussion.questionId },
      data: { agent: json({ ...job.active, started: Date.now() - 600000 }) },
    });
  };
  it("attaches one saved receipt without calling Codex again, preserving undo", async () => {
    const { ticket, page } = await sample();
    const job = await run(ticket);
    const agent = await tools(job);
    await agent.call("edit_selection", { text: "rose" });
    await expect(recover(ticket)).rejects.toThrow("still running");
    await expire(job);
    await expect(run({ ...ticket, retry: true })).rejects.toThrow(
      "already saved",
    );
    expect((await recover(ticket)).status).toBe("done");
    expect((await recover(ticket)).status).toBe("done");
    expect(await db.$transaction((tx) => finish(tx, job, true, false))).toBe(
      false,
    );
    const replies = (await load(page.id)).comments[0].replies;
    expect(replies).toHaveLength(1);
    expect(replies[0].agent).toMatchObject({
      interrupted: true,
      log: { changes: [expect.objectContaining({ pageId: page.id })] },
    });
    await undoChanges(actor(), job.threadId, job.messageId);
    expect((await load(page.id)).body).toContain("Purple iris");
  });
  it("recovers a completed answer or permits an explicit retry when nothing was saved", async () => {
    const { ticket, page } = await sample();
    const job = await run(ticket);
    await expire(job);
    expect(await recover(ticket)).toEqual({ status: "failed" });
    const again = await run({ ...ticket, retry: true });
    await db.chatMessage.create({
      data: {
        id: again.messageId,
        threadId: again.threadId,
        role: "assistant",
        body: "June",
        meta: { discussionComplete: true },
      },
    });
    await expire(again);
    expect(await recover(ticket)).toEqual({ status: "done" });
    const reply = (await load(page.id)).comments[0].replies[0];
    expect(reply.body).toBe("June");
    expect(reply.agent).not.toHaveProperty("interrupted");
  });
});

it("keeps the originating thread accessible from the work log without replaying the comment", async () => {
  const { ticket, page, root } = await sample();
  const job = await run(ticket);
  await db.chatMessage.create({
    data: {
      threadId: job.threadId,
      userId,
      role: "user",
      body: job.question,
      meta: {
        discussion: { pageId: page.id, rootId: root.id, commentId: root.id },
      },
    },
  });
  const sidebar = await prepareAgent(
    {
      ...actor(),
      threadId: job.threadId,
      model,
      pageId: page.id,
      activePageId: page.id,
      sourcePageIds: [],
      history: 1024,
      sources: ALL_SOURCES,
    },
    () => {},
  );
  expect(sidebar.run.discussion).toBeUndefined();
  expect(sidebar.run.linkedDiscussionId).toBe(root.id);
  const direct = await sidebar.tools.call(
    "read_discussion",
    {},
    new AbortController().signal,
  );
  expect(JSON.parse(direct.text)).toMatchObject({
    discussionId: root.id,
    originalQuote: "iris",
  });
  const limited = await prepareAgent(
    {
      ...actor(),
      threadId: job.threadId,
      model,
      pageId: page.id,
      activePageId: page.id,
      sourcePageIds: [],
      history: 1024,
      sources: { ...ALL_SOURCES, workspace: false },
    },
    () => {},
  );
  expect(limited.run.linkedDiscussionId).toBeUndefined();
  expect(limited.tools.definitions.map((t) => t.name)).not.toContain(
    "read_discussion",
  );
});

it("keeps workspace access after an edit between assignment and execution", async () => {
  const { ticket, page, index } = await sample();
  const job = await run(ticket);
  await db.page.update({
    where: { id: page.id },
    data: { content: json(fromMarkdown("A manual edit.")) },
  });
  const agent = await tools(job);
  expect(agent.tools.definitions.map((t) => t.name)).not.toContain(
    "edit_selection",
  );
  expect(agent.context).toContain("anchorMissing");
  await agent.call("read_page", { pageId: index.id });
  await agent.call("edit_page", {
    pageId: index.id,
    action: "replace_text",
    find: "pending",
    text: "done",
  });
  expect((await load(index.id)).body).toContain("Review done");
  expect((await load(page.id)).body).toContain("A manual edit.");
});

it("connects version attribution to the original task, preserves reversals and restores the chosen snapshot", async () => {
  const { page, ticket, index } = await sample();
  const job = await run(ticket);
  const agent = await tools(job);
  await agent.call("read_page", { pageId: page.id });
  for (const [find, text] of [
    ["May", "June"],
    ["April", "March"],
  ]) {
    await agent.call("edit_page", {
      pageId: page.id,
      action: "replace_text",
      find,
      text,
    });
  }
  expect(
    await finishReceipt(agent.run, "Done", { steps: [], elapsedMs: 50 }),
  ).toBe(true);
  await db.$transaction((tx) => finish(tx, job, true, false));
  async function timeline() {
    const result = await versionTimelineAction(page.id);
    if ("error" in result) throw new Error(result.error);
    return result.history;
  }
  const changed = await timeline();
  expect(changed.entries.map((e) => e.kind)).toEqual([
    "agent",
    "agent",
    "original",
  ]);
  expect(changed.entries[0]).toMatchObject({
    id: null,
    threadId: job.threadId,
    author: "Jarvis",
  });
  const snapshot = await bookmarkRevisionAction(
    page.id,
    changed.currentStamp,
    null,
    "Final draft",
  );
  if ("error" in snapshot) throw new Error(snapshot.error);
  const log = await pageAgentLogAction(page.id);
  if ("error" in log) throw new Error(log.error);
  expect(log.tasks).toHaveLength(2);
  expect(log.tasks[0].messageId).toBe(job.messageId);
  expect(JSON.stringify(log)).not.toMatch(/"patches"|"passwordHash"/);
  expect((await timeline()).entries.slice(0, 2).map((v) => v.kind)).toEqual([
    "agent",
    "agent",
  ]);
  await undoChanges(actor(), job.threadId, job.messageId);
  const undone = await timeline();
  expect(undone.entries[0]).toMatchObject({
    kind: "undo",
    threadId: job.threadId,
  });
  expect(undone.entries[1].kind).toBe("undo");
  const preUndo = undone.entries[2];
  expect(preUndo.kind).toBe("agent");
  expect((await load(page.id)).body).toContain("April.");
  const preview = await previewRevisionAction(
    page.id,
    undone.currentStamp,
    snapshot.id,
    "current",
  );
  expect(preview).toMatchObject({ preview: { modified: 2 } });
  expect(
    await bookmarkRevisionAction(
      index.id,
      index.updatedAt.toISOString(),
      snapshot.id,
      "Overwrite",
    ),
  ).toHaveProperty("error");
  expect(
    await previewRevisionAction(
      index.id,
      index.updatedAt.toISOString(),
      snapshot.id,
      null,
    ),
  ).toHaveProperty("error");
  expect(
    await restorePageVersionAction(snapshot.id, {
      pageId: page.id,
      updatedAt: changed.currentStamp,
    }),
  ).toHaveProperty("error");
  expect((await timeline()).entries).toHaveLength(undone.entries.length);
  expect(
    await restorePageVersionAction(snapshot.id, {
      pageId: page.id,
      updatedAt: undone.currentStamp,
    }),
  ).toEqual({ ok: true });
  expect((await timeline()).entries[0].kind).toBe("restore");
  expect((await load(page.id)).body).toContain("March.");
  expect((await load(page.id)).comments[0].replies).toHaveLength(1);
});

it("uses the matching comment position when restoring a revision before or between two edits", async () => {
  const { page, ticket } = await sample();
  const job = await run(ticket);
  const agent = await tools(job);
  await agent.call("read_page", { pageId: page.id });
  for (const [find, text] of [
    ["iris", "rose"],
    ["rose", "tulip"],
  ]) {
    await agent.call("edit_page", {
      pageId: page.id,
      action: "replace_text",
      find,
      text,
    });
  }
  await finishReceipt(agent.run, "Revised.", { steps: [], elapsedMs: 100 });
  await db.$transaction((tx) => finish(tx, job, true, false));
  const [first, second] = await db.pageVersion.findMany({
    where: { pageId: page.id },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const location = async () => (await load(page.id)).comments[0];
  expect(await location()).toMatchObject({
    anchorFrom: 7,
    quote: "tulip",
    originalQuote: "iris",
  });
  const restore = async (id: string, quote: string) => {
    const current = await db.page.findUniqueOrThrow({ where: { id: page.id } });
    expect(
      await restorePageVersionAction(id, {
        pageId: page.id,
        updatedAt: current.updatedAt.toISOString(),
      }),
    ).toEqual({ ok: true });
    expect(await location()).toMatchObject({
      anchorFrom: 7,
      quote,
      anchorState: "valid",
    });
    expect((await location()).replies).toHaveLength(1);
  };
  await restore(first.id, "iris");
  const third = await db.pageVersion.findFirstOrThrow({
    where: { pageId: page.id, origin: { path: ["kind"], equals: "restore" } },
  });
  await restore(second.id, "rose");
  await restore(third.id, "tulip");
});

it("pages through equal-time before-images without duplicates and rejects an unrelated cursor", async () => {
  const { page, index } = await sample();
  const batch = Array.from({ length: 99 }, (_, i) => ({
    pageId: page.id,
    title: String(i),
    createdById: userId,
    summary: "Edited content",
  }));
  await db.pageVersion.createMany({ data: batch });
  const mismatch = await db.pageVersion.create({
    data: { pageId: index.id, title: "Secret", createdById: userId },
  });
  const seen = new Set<string | null>();
  let cursor: string | undefined;
  do {
    const res = await versionTimelineAction(page.id, cursor);
    if ("error" in res) throw new Error(res.error);
    for (const entry of res.history.entries) {
      expect(seen.has(entry.id)).toBe(false);
      expect(entry.title).not.toBe("Secret");
      seen.add(entry.id);
    }
    cursor = res.history.next ?? undefined;
  } while (cursor);
  expect(seen.size).toBe(100);
  expect(await versionTimelineAction(page.id, mismatch.id)).toHaveProperty(
    "error",
  );
});

it("keeps article reads consistent, does not partially write a failed revision, and reverses all passages with one receipt", async () => {
  const { page, ticket } = await sample();
  const job = await run(ticket);
  const agent = await tools(job),
    signal = new AbortController().signal;
  const pageId = page.id;
  const passages = [
    { find: "May", text: "June" },
    { find: "April", text: "March" },
  ];
  const revise = (entries: typeof passages) =>
    agent.tools.call(
      "edit_page",
      { pageId, action: "revise_passages", passages: entries },
      signal,
    );
  expect((await revise(passages)).success).toBe(false);
  expect(
    (await agent.call("read_page", { pageId, mode: "article" })).blocks[0].text,
  ).toContain("May");
  await db.page.update({
    where: { id: page.id },
    data: { title: "Manually edited", updatedAt: new Date(Date.now() + 500) },
  });
  expect(
    (
      await agent.tools.call(
        "read_page",
        { pageId, mode: "article", offset: 1 },
        signal,
      )
    ).success,
  ).toBe(false);
  expect((await revise(passages)).success).toBe(false);
  await agent.call("read_page", { pageId, mode: "article" });
  expect(
    (await revise([passages[0], { find: "Absent", text: "Test" }])).success,
  ).toBe(false);
  expect((await load(pageId)).body).toContain("May");
  expect(await db.pageVersion.count({ where: { pageId } })).toBe(0);
  expect((await revise(passages)).success).toBe(true);
  expect(agent.run.changes).toHaveLength(1);
  expect((await load(pageId)).body).toContain("March");
  expect((await load(pageId)).body).toContain("June");
  await undoChanges(actor(), job.threadId, job.messageId);
  expect((await load(pageId)).body).toContain("April");
  expect((await load(pageId)).body).toContain("May");
});
