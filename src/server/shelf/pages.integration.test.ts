import { reasonId, shelfDiscussion } from "@/lib/shelf";
import { mirrorReason } from "./reason";
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { embeddedDatabase } from "../testing/embedded";
import {
  createShelf,
  saveCapture,
  listShelf,
  organize,
  type Query,
} from "./pages";
import { pasted, article, canonical } from "./parse";
import { playerData } from "./capture";
import { askShelf } from "./ask";
import { classify, suggestion } from "./classify";
const complete = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai-provider", () => ({
  resolveAiConfig: async () => ({ provider: "codex", model: "other" }),
  chatComplete: complete,
}));
const ctx = vi.hoisted(() => ({ db: null as PrismaClient | null }));
vi.mock("@/lib/db", () => ({
  get prisma() {
    if (!ctx.db) throw Error("No test database");
    return ctx.db;
  },
}));
let instance: Awaited<ReturnType<typeof embeddedDatabase>>;
const actor = { workspaceId: "work", userId: "owner" };
const query: Query = {
  mode: "revisit",
  q: "",
  topic: "",
  source: "",
  offset: 0,
  seed: "today",
  recent: ["other"],
  groups: false,
};
beforeAll(async () => {
  instance = await embeddedDatabase();
  const db = (ctx.db = instance.client);
  await db.user.create({
    data: {
      id: "owner",
      name: "test",
      email: "owner@example.invalid",
      passwordHash: "!",
    },
  });
  await db.workspace.create({
    data: { id: "work", name: "work", slug: "work", ownerId: "owner" },
  });
}, 60000);
afterAll(async () => {
  await instance?.close();
});
it("saves one native page, updates its database cells and respects trash", async () => {
  const url = "https://example.org/article";
  const save = () =>
    saveCapture(
      actor,
      url,
      { topics: "市场，经济, 市场", star: true, note: "reason" },
      { ...pasted("测试标题\n正文内容 unique", url), files: [] },
      true,
      new AbortController().signal,
    );
  expect((await listShelf("work", query)).root).toBeNull();
  const first = await save();
  const id = first.entry.id;
  expect((await save()).duplicate).toBe(true);
  expect(await ctx.db!.page.count()).toBe(2);
  const page = await ctx.db!.page.findUniqueOrThrow({ where: { id } });
  expect(page.type).toBe("PAGE");
  expect(JSON.stringify(page.content)).toContain("正文内容");
  expect(
    (await listShelf("work", { ...query, groups: true })).groups,
  ).toHaveLength(2);
  expect(
    (
      await listShelf("work", {
        ...query,
        topic: "市场",
        source: "web",
        q: "UNIQUE",
      })
    ).rows[0],
  ).toMatchObject({ id, star: true, note: "reason" });
  expect((await listShelf("work", query)).rows[0].id).toBe(id);
  expect((await listShelf("other", query)).rows).toHaveLength(0);
  const db = ctx.db!;
  await organize(actor, id, { note: "reason" }, "reason");
  expect(
    (await db.page.findUniqueOrThrow({ where: { id } })).updatedAt,
  ).toEqual(page.updatedAt);
  const original = await db.comment.findUniqueOrThrow({
    where: { id: reasonId(id) },
  });
  expect(original).toMatchObject({
    pageId: id,
    authorId: "owner",
    body: "reason",
    parentId: null,
  });
  const reply = await db.comment.create({
    data: {
      authorId: "owner",
      pageId: id,
      body: "reply",
      parentId: original.id,
    },
  });
  await organize(actor, id, { star: false, note: "changed" }, "reason");
  await expect(
    organize(actor, id, { note: "stale draft" }, "reason"),
  ).rejects.toThrow("stale");
  await expect(organize(actor, id, { note: "" })).rejects.toThrow("locked");
  expect(await db.comment.count({ where: { pageId: id } })).toBe(2);
  expect(
    await db.comment.findUniqueOrThrow({
      where: { id: original.id },
      include: { replies: true },
    }),
  ).toMatchObject({
    body: "changed",
    replies: [{ id: reply.id, body: "reply" }],
  });
  await db.$transaction(async (tx) => {
    await tx.comment.update({
      where: { id: original.id },
      data: { body: "changed via native comment" },
    });
    await mirrorReason(tx, id, "changed via native comment");
  });
  expect(
    (await listShelf("work", { ...query, q: "native comment" })).rows[0].note,
  ).toBe("changed via native comment");
  expect(
    (await listShelf("work", { ...query, mode: "star" })).rows,
  ).toHaveLength(0);
  expect(
    (await listShelf("work", { ...query, mode: "recent", q: "changed" })).rows,
  ).toHaveLength(1);
  await ctx.db!.page.update({ where: { id }, data: { deletedAt: new Date() } });
  expect((await listShelf("work", query)).rows).toHaveLength(0);
  await expect(organize(actor, id, { star: true })).rejects.toThrow("locked");
  await expect(
    organize({ ...actor, userId: "other" }, id, { star: true }),
  ).rejects.toThrow("access");
});
it("extracts WeChat content without scripts, navigation, active URLs or empty previews", () => {
  const url = "https://mp.weixin.qq.com/s/abc";
  const d = article(
    '<title>文章</title><div id="js_name">作者</div><div id="js_content"><p>一篇非常有意思的公众号文章，包含很多重要信息<a href="javascript:bad()">文字</a></p><script>danger</script><img data-src="/image.jpeg"></div><aside>ads</aside>',
    url,
  );
  expect(d.images[0].url).toBe("https://mp.weixin.qq.com/image.jpeg");
  expect(d.author).toBe("作者");
  expect(JSON.stringify(d.blocks)).not.toMatch(/danger|ads|javascript/);
  expect(() => article("<title>标题</title><body>验证</body>", url)).toThrow();
  expect(() => pasted(url, url)).toThrow();
  expect(canonical("https://x.com/test/status/123?s=1")).toBe(
    "https://x.com/test/status/123",
  );
  expect(canonical("https://youtu.be/12345678901?si=abc")).toBe(
    "https://www.youtube.com/watch?v=12345678901",
  );
  expect(
    playerData(
      'var ytInitialPlayerResponse = {"videoDetails":{"title":"a}b"}};',
    ),
  ).toMatchObject({ videoDetails: { title: "a}b" } });
});
it("pins Sol Light, preserves the page body and rejects late results", async () => {
  const signal = new AbortController().signal;
  const save = async () =>
    saveCapture(
      actor,
      "",
      { topics: "", star: false, note: "private note" },
      { ...pasted("标题测试\n\n保留原文", ""), files: [] },
      true,
      signal,
    );
  const r = await save();
  const id = r.entry.id;
  const reply = {
    ok: true,
    text: JSON.stringify({
      title: "新标题",
      summary: "内部检索用的简介",
      topics: ["阅读", "阅读", "写作"],
    }),
  };
  complete.mockResolvedValue(reply);
  await classify(actor, id, r.version!, false, true, signal);
  const [prompt, model, options] = complete.mock.calls[0];
  expect(prompt.user).not.toContain("private note");
  expect(model).toMatchObject({
    model: "gpt-6.2-sol",
    decision: { effort: "low" },
  });
  expect(options.tools).toBeUndefined();
  const page = await ctx.db!.page.findUniqueOrThrow({ where: { id } });
  expect(page.title).toBe("新标题");
  expect(JSON.stringify(page.content)).toContain("保留原文");
  expect((await listShelf("work", query)).rows[0].topics).toBe("阅读, 写作");
  const other = await save();
  await classify(actor, other.entry.id, other.version!, true, true, signal);
  expect(
    (await ctx.db!.page.findUniqueOrThrow({ where: { id: other.entry.id } }))
      .title,
  ).toBe("标题测试");
  const late = await save();
  complete.mockImplementationOnce(async () => {
    await organize(actor, late.entry.id, { topics: "手动" });
    return reply;
  });
  await expect(
    classify(actor, late.entry.id, late.version!, false, true, signal),
  ).rejects.toThrow("stale");
  expect(() => suggestion('{"title":"Bad","topics":["a,b"]}')).toThrow();
  await ctx.db!.page.deleteMany({
    where: { id: { in: [id, other.entry.id, late.entry.id] } },
  });
});
it("keeps summaries private, retrieves original evidence and invalidates edited pages", async () => {
  const db = ctx.db!;
  const signal = new AbortController().signal;
  const saved = await saveCapture(
    actor,
    "",
    { topics: "学习", star: false, note: "不要发给模型" },
    { ...pasted("复习方法\n回想上周的课堂内容", ""), files: [] },
    true,
    signal,
  );
  const id = saved.entry.id;
  const summary = "独立检索专用内容";
  const answer = "可以回想课堂内容。[1]";
  complete.mockReset().mockResolvedValueOnce({
    ok: true,
    text: JSON.stringify({ title: "覆盖", topics: ["新分类"], summary }),
  });
  const result = await classify(actor, id, saved.version!, true, true, signal);
  expect(result.changed).toBe(false);
  expect(JSON.stringify(result)).not.toContain(summary);
  const listed = await listShelf("work", query);
  expect(listed.rows[0]).toMatchObject({ title: "复习方法", topics: "学习" });
  expect(JSON.stringify(listed)).not.toContain(summary);
  expect((await listShelf("work", { ...query, q: summary })).rows).toHaveLength(
    0,
  );
  await organize(actor, id, { star: true });
  const ask = () =>
    askShelf(actor, "怎样帮助记忆？", "gpt-6.3-astra", true, signal);
  const json = (value: unknown) => ({ ok: true, text: JSON.stringify(value) });
  complete
    .mockResolvedValueOnce(json({ matches: [{ n: 55 }, { n: 1 }, { n: 1 }] }))
    .mockResolvedValueOnce(json({ answer }));
  const found = await ask();
  expect(found.sources).toHaveLength(1);
  expect(found.sources[0]).toMatchObject({
    id,
    excerpt: expect.stringContaining("课堂内容"),
  });
  expect(found.answer).toBe(answer);
  expect(JSON.stringify(found)).not.toContain(summary);
  expect(complete.mock.calls[1][0].user).toContain(summary);
  expect(complete.mock.calls[1][0].user).not.toContain("不要发给模型");
  expect(complete.mock.calls[2][0].user).not.toContain(summary);
  expect(complete.mock.calls[2][0].user).toContain("课堂内容");
  expect(complete.mock.calls[1][1]).toMatchObject({
    model: "gpt-6.3-astra",
    decision: { effort: "low" },
  });
  expect(complete.mock.calls[1][2].tools).toBeUndefined();
  await db.page.update({ where: { id }, data: { searchText: "更新后的正文" } });
  expect(await db.shelfSearchIndex.count({ where: { pageId: id } })).toBe(0);
  complete
    .mockResolvedValueOnce(json({ matches: [{ n: 1 }] }))
    .mockResolvedValueOnce(json({ answer: "虚构 [3]" }));
  expect((await ask()).answer).toBe("");
  expect(complete.mock.calls[3][0].user).toContain("更新后的正文");
  complete.mockImplementationOnce(async () => {
    await db.page.update({ where: { id }, data: { isArchived: true } });
    return json({ matches: [{ n: 1 }] });
  });
  await expect(ask()).rejects.toThrow("stale");
  expect((await ask()).total).toBe(0);
  expect(
    (
      await askShelf(
        { ...actor, workspaceId: "unknown" },
        "test",
        "gpt-6.2-sol",
        true,
        signal,
      )
    ).total,
  ).toBe(0);
  await db.page.delete({ where: { id } });
});
it.runIf(process.env.SHELF_BENCH === "1")(
  "bounds page payloads and keeps a stable order across 10,000 native pages",
  async () => {
    const db = ctx.db!;
    const s = await createShelf(actor, true);
    const root = s.database.id;
    await db.$executeRaw`INSERT INTO "Page" (id,"workspaceId","parentId","createdById", title,"searchText",content,"updatedAt")
 SELECT 'perf-'||n,'work',${root},'owner','Entry '||n,'Entry '||n||' '||repeat('研究文章示例 ',60)||n,
 jsonb_build_object('type','doc','content',jsonb_build_array(jsonb_build_object('type','paragraph','content',jsonb_build_array(jsonb_build_object('type','text','text',repeat('研究文章示例 ',60)||n))))),now()
 FROM generate_series(1,10000) n`;
    await db.$executeRaw`INSERT INTO "PropertyValue"(id,"propertyId","pageId",value,"updatedAt")
 SELECT 'pv-'||n||'-'||p.id,p.id,'perf-'||n,case p.config->>'jarvisShelf' when 'star' then jsonb_build_object('checked',n%5=0) else jsonb_build_object('text','topic') end,now()
 FROM generate_series(1,10000) n CROSS JOIN "Property" p WHERE p."databasePageId"=${root}`;
    await db.$executeRawUnsafe('ANALYZE "Page"');
    await db.$executeRawUnsafe('ANALYZE "PropertyValue"');
    for (const mode of ["recent", "revisit", "shuffle", "star"] as const) {
      const t = performance.now();
      const first = await listShelf("work", { ...query, mode });
      const ms = performance.now() - t;
      const second = await listShelf("work", { ...query, mode, offset: 24 });
      expect(first.rows.length).toBe(24);
      expect(first.more).toBe(true);
      expect(
        new Set([...first.rows, ...second.rows].map((r) => r.id)).size,
      ).toBe(48);
      expect(JSON.stringify(first)).not.toContain('"content":');
      console.info(
        mode,
        Math.round(ms),
        "ms",
        Buffer.byteLength(JSON.stringify(first)),
        "bytes",
      );
    }
    const t = performance.now();
    expect(
      (await listShelf("work", { ...query, q: "10000" })).rows,
    ).toHaveLength(1);
    console.info("search", Math.round(performance.now() - t), "ms");
    await db.shelfSearchIndex.create({
      data: { pageId: "perf-9988", summary: "主动回忆与 spaced repetition" },
    });
    complete
      .mockReset()
      .mockResolvedValueOnce({
        ok: true,
        text: '{"terms":["spaced repetition"]}',
      })
      .mockImplementationOnce(async ({ user }) => {
        const catalog = JSON.parse(user).catalog;
        expect(catalog).toHaveLength(64);
        expect(catalog[0].title).toBe("Entry 9988");
        return { ok: true, text: '{"matches":[{"n":1}]}' };
      })
      .mockResolvedValueOnce({ ok: true, text: '{"answer":""}' });
    const start = performance.now();
    const hit = await askShelf(
      actor,
      "如何提升长期记忆？",
      "gpt-6.2-sol",
      true,
      new AbortController().signal,
    );
    expect(hit.sources[0].id).toBe("perf-9988");
    expect(complete.mock.calls[1][1].model).toBe("gpt-6.2-sol");
    console.info(
      "AI retrieval with mocked model",
      Math.round(performance.now() - start),
      "ms",
    );
  },
  90000,
);

it("recognizes shelf records by protected field markers, never names", () => {
  const read = () => ({ text: "existing" });
  expect(
    shelfDiscussion(
      [{ id: "title" }, { id: "note" }],
      read,
      "收藏的资料",
      true,
    ),
  ).toBeUndefined();
  const properties = ["title", "note"].map((id) => ({
    id,
    config: { jarvisShelf: id },
  }));
  expect(shelfDiscussion(properties, read, "renamed", false)).toEqual({
    title: "renamed",
    initial: "existing",
    editable: false,
  });
});
