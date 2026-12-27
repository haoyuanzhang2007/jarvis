import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "./route";

const db = vi.hoisted(() => ({
  getUser: vi.fn(),
  access: vi.fn(),
  guard: vi.fn(),
  fetch: vi.fn(),
  find: vi.fn(),
  create: vi.fn(),
  thread: vi.fn(),
  messages: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  prisma: {
    page: { findFirst: db.find, create: db.create },
    chatThread: { findFirst: db.thread },
    chatMessage: { findMany: db.messages },
    $transaction: (read: (tx: unknown) => unknown) =>
      read({
        chatThread: { findFirst: db.thread },
        chatMessage: { findMany: db.messages },
      }),
  },
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: db.getUser }));
vi.mock("@/lib/permissions", () => ({
  getWorkspaceAccess: db.access,
  canEditContent: (role: string) => role === "OWNER",
}));
vi.mock("@/lib/feed-guard", () => ({ safeFetchGuarded: db.fetch }));
vi.mock("@/lib/api-guard", () => ({ rateLimit: db.guard }));
vi.mock("next/cache", () => ({ revalidatePath: db.revalidate }));
vi.mock("@/server/queries/chat-history", () => ({
  threadScope: ({
    workspaceId,
    userId,
  }: {
    workspaceId: string;
    userId: string;
  }) => ({ workspaceId, createdById: userId }),
}));

const url = "https://chatgpt.com/share/00000000-0000-0000-0000-000000000000";
const payload = { action: "share", url: url + "?tracking=ignored" };
const save = {
  action: "save",
  conversation: {
    title: "Planting",
    turns: [
      { role: "user", body: "Choose a bulb." },
      { role: "assistant", body: "**Silver Orchid**\n\nOne more line." },
    ],
  },
};
function post(
  body: Record<string, unknown> = payload,
  extra: Record<string, string> = {},
) {
  return POST(
    new Request("http://127.0.0.1:3200/api/chat/import", {
      method: "POST",
      body: JSON.stringify({ workspaceId: "home", ...body }),
      headers: {
        "x-latent-import": "chat",
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
        ...extra,
      },
    }),
  );
}
const web = (html: string, status = 200) => ({
  ok: true,
  response: new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=UTF-8" },
  }),
});
beforeEach(() => {
  vi.resetAllMocks();
  db.getUser.mockResolvedValue({ id: "me" });
  db.access.mockResolvedValue({ role: "OWNER" });
  db.create.mockResolvedValue({ id: "new", workspace: { slug: "local" } });
});

it("refuses cross-site and unauthenticated imports before reading any content", async () => {
  const headers: Record<string, string>[] = [
    { "x-latent-import": "" },
    { "sec-fetch-site": "cross-site" },
    { "content-type": "text/plain" },
  ];
  for (const extra of headers) {
    expect((await post(payload, extra)).status).toBe(403);
  }
  db.getUser.mockResolvedValue(null);
  expect((await post()).status).toBe(401);
  db.getUser.mockResolvedValue({ id: "reader" });
  db.access.mockResolvedValue({ role: "GUEST" });
  expect((await post(save)).status).toBe(403);
  expect(db.create).not.toHaveBeenCalled();
  expect(db.fetch).not.toHaveBeenCalled();
});
it("limits the Mac reader to a public share ID and checks edit access without fetching or writing", async () => {
  const mac = { ...payload, reader: "mac" };
  const response = await post(mac);
  expect(await response.json()).toEqual({ id: url.slice(-36) });
  expect(response.headers.get("cache-control")).toContain("no-store");
  for (const link of [url.replace("/share/", "/c/"), url.replace("chatgpt.com", "chatgpt.com.example.org")]) {
    expect(await (await post({ ...mac, url: link })).json()).toEqual({ issue: "private" });
  }
  expect((await post(mac, { "sec-fetch-site": "cross-site" })).status).toBe(403);
  db.access.mockResolvedValueOnce({ role: "VIEWER" });
  expect((await post(mac)).status).toBe(403);
  db.getUser.mockResolvedValueOnce(null);
  expect((await post(mac)).status).toBe(401);
  expect(db.fetch).not.toHaveBeenCalled();
  expect(db.create).not.toHaveBeenCalled();
});

it("fetches a public share at its canonical URL with no cookies, login, redirects or writes", async () => {
  db.fetch.mockResolvedValue(
    web(
      '<article data-turn="user"><p>Sample</p></article><article data-turn="assistant"><p>Visible reply</p></article>',
    ),
  );
  const result = await post();
  expect(result.status).toBe(200);
  expect(result.headers.get("cache-control")).toMatch(/no-store/);
  expect(await result.json()).toMatchObject({
    conversation: {
      source: url,
      turns: [{ body: "Sample" }, { body: "Visible reply" }],
    },
  });
  expect(db.fetch).toHaveBeenCalledWith(
    url,
    expect.objectContaining({ credentials: "omit", cache: "no-store" }),
    { maxRedirects: 0, allowDevLoopback: false },
  );
  expect(db.create).not.toHaveBeenCalled();
});
it("does not turn a shell or failed response into an empty page", async () => {
  for (const response of [
    web("<title>ChatGPT</title>"),
    web("login", 403),
    { ok: false },
  ]) {
    db.fetch.mockResolvedValueOnce(response);
    expect(await (await post()).json()).toEqual({ issue: "unavailable" });
  }
  expect(db.create).not.toHaveBeenCalled();
});
it("keeps private and external URLs off the public loader", async () => {
  for (const link of [
    url.replace("share", "c"),
    url.replace("chatgpt.com", "example.invalid"),
    "file:///a.txt",
  ]) {
    expect(await (await post({ action: "share", url: link })).json()).toEqual({
      issue: "private",
    });
  }
  expect(db.fetch).not.toHaveBeenCalled();
});
it("loads the full visible conversation in owner-scoped batches", async () => {
  db.thread.mockResolvedValue({ title: "Many", _count: { messages: 59 } });
  db.messages.mockImplementation(({ skip, take }) =>
    Array.from({ length: take }, (_, i) => ({
      role: i + skip === 5 ? "tool" : "assistant",
      id: String(i + skip),
      body: "Answer " + (i + skip),
    })),
  );
  const res = await post({ action: "thread", threadId: "A" });
  const data = await res.json();
  expect(data.conversation.turns).toHaveLength(58);
  expect(data.conversation.turns.at(-1).body).toEqual("Answer 58");
  expect(db.messages).toHaveBeenCalledTimes(2);
  expect(db.messages.mock.calls[1][0]).toMatchObject({
    where: { thread: { createdById: "me", workspaceId: "home", id: "A" } },
    select: { role: true, body: true, id: true },
    skip: 50,
    take: 9,
  });
  db.thread.mockResolvedValue(null);
  expect((await post({ action: "thread", threadId: "Not mine" })).status).toBe(
    403,
  );
  expect(db.messages).toHaveBeenCalledTimes(2);
});
it("saves searchable blocks, stable identifiers and no client-supplied ownership", async () => {
  db.find.mockResolvedValue({ position: 77 });
  const result = await post({
    ...save,
    createdById: "someone-else",
    pageId: "not-the-target",
  });
  expect(await result.json()).toEqual({ id: "new", slug: "local" });
  const write = db.create.mock.calls[0][0].data;
  expect(write).toMatchObject({
    title: "Planting",
    workspaceId: "home",
    createdById: "me",
    position: 1077,
  });
  expect(write.searchText).toContain("Silver Orchid");
  const ids = write.content.content.map(
    (n: { attrs: { id: string } }) => n.attrs.id,
  );
  expect(ids.every((id: string) => id.startsWith("blk_"))).toBe(true);
  expect(new Set(ids).size).toBe(ids.length);
  expect(db.revalidate).toHaveBeenCalledTimes(1);
});
it("rejects non-message roles before creating a page", async () => {
  expect(
    await (
      await post({
        action: "save",
        conversation: { turns: [{ role: "tool", body: "hidden" }] },
      })
    ).json(),
  ).toEqual({ issue: "format" });
  expect(db.create).not.toHaveBeenCalled();
});
