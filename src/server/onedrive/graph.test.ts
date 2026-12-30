import { afterEach, expect, it, vi } from "vitest";
import { deviceLogin, graphStore, pollLogin, type GraphLogin } from "./graph";
import { recovery, Vault } from "./vault";
import { mergeRows } from "./merge";

afterEach(() => {
  vi.unstubAllGlobals();
});
const client = "736d28ce-1111-2222-3333-996fa960f307";
const login = (): GraphLogin => ({
  client,
  access: "token",
  refresh: "refresh",
  expires: Date.now() + 360000,
});
const space = new Vault(recovery()).name;
const head = "head-" + "a".repeat(32) + ".jv";
const base = "https://graph.microsoft.com/v1.0/me/drive";
const oauth = "https://login.microsoftonline.com/common/oauth2/v2.0/";
const j = Response.json.bind(Response);
function fake() {
  const fn = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fn);
  return fn;
}
function folder(name: string) {
  return j({ id: name, name, folder: {} });
}
it("requests only offline access and the application folder and respects polling intervals", async () => {
  const http = fake()
    .mockResolvedValueOnce(
      j({
        device_code: "private",
        user_code: "public",
        expires_in: 900,
        interval: 5,
      }),
    )
    .mockResolvedValueOnce(
      j({ error: "authorization_pending" }, { status: 400 }),
    )
    .mockResolvedValueOnce(j({ error: "slow_down" }, { status: 400 }))
    .mockResolvedValueOnce(
      j({ access_token: "access", refresh_token: "refresh", expires_in: 3600 }),
    );
  await expect(deviceLogin("bad")).rejects.toThrow("client");
  const pending = await deviceLogin(client);
  expect(http.mock.calls[0][0]).toBe(oauth + "devicecode");
  expect((http.mock.calls[0][1]?.body as URLSearchParams).get("scope")).toBe(
    "offline_access Files.ReadWrite.AppFolder",
  );
  expect(await pollLogin(pending)).toBeUndefined();
  expect(http).toHaveBeenCalledTimes(1);
  pending.next = 0;
  expect(await pollLogin(pending)).toBeUndefined();
  pending.next = 0;
  await pollLogin(pending);
  expect(pending.interval).toBe(10000);
  pending.next = 0;
  expect(await pollLogin(pending)).toMatchObject({
    access: "access",
    refresh: "refresh",
  });
  pending.end = 0;
  await expect(pollLogin(pending)).rejects.toThrow("expired");
});
it("refreshes expired tokens, creates folders, writes and reads without sending the bearer to the download host", async () => {
  const saved = vi.fn(async () => {});
  const http = fake()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(
      j({ access_token: "new", refresh_token: "next", expires_in: 3600 }),
    )
    .mockResolvedValueOnce(j({ id: "root" }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(folder(space))
    .mockResolvedValueOnce(folder("heads"))
    .mockResolvedValueOnce(folder("objects"))
    .mockResolvedValueOnce(j({ value: [{ name: head }] }))
    .mockResolvedValueOnce(j({ id: "object" }))
    .mockResolvedValueOnce(
      Response.redirect("https://storage.1drv.com/file", 302),
    )
    .mockResolvedValueOnce(new Response("bytes"))
    .mockResolvedValueOnce(
      Response.redirect("https://example.com/unsafe", 302),
    );
  const account = login();
  const store = await graphStore(account, space, true, saved);
  expect(saved).toHaveBeenCalledTimes(1);
  expect(account).toMatchObject({
    access: "new",
    refresh: "next",
    root: "root",
  });
  expect(http.mock.calls[4][0]).toBe(base + "/items/root/children");
  expect(await store.heads()).toEqual([head]);
  await store.put(head, Buffer.from("bytes"));
  expect(http.mock.calls[8][0]).toBe(
    base + "/items/heads:/" + head + ":/content",
  );
  expect(http.mock.calls[8][1]).toMatchObject({
    method: "PUT",
    headers: { Authorization: "Bearer new" },
  });
  expect(await store.get(head)).toEqual(Buffer.from("bytes"));
  expect(http.mock.calls[10][1]?.headers).toBeUndefined();
  await expect(store.get(head)).rejects.toThrow("damaged");
  expect(http).toHaveBeenCalledTimes(12);
});
it("stops when a different account signs in and backs off on throttling", async () => {
  const http = fake()
    .mockResolvedValueOnce(j({ id: "other" }))
    .mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { "retry-after": "89" } }),
    );
  const account = { ...login(), root: "root" };
  await expect(
    graphStore(account, space, false, async () => {}),
  ).rejects.toThrow("account");
  await expect(
    graphStore(account, space, false, async () => {}),
  ).rejects.toMatchObject({ code: "limit", seconds: 89 });
  expect(http).toHaveBeenCalledTimes(2);
});
it("rejects renamed, corrupted or wrong-key ciphertext", () => {
  const vault = new Vault(recovery());
  const bytes = vault.seal(head, Buffer.from("note"));
  expect(vault.open(head, bytes).toString()).toBe("note");
  expect(() => new Vault(recovery()).open(head, bytes)).toThrow("damaged");
  expect(() => vault.open(head.replaceAll("aa", "bb"), bytes)).toThrow(
    "damaged",
  );
  bytes[13] ^= 1;
  expect(() => vault.open(head, bytes)).toThrow("damaged");
});
it("requires an updated conflict choice if a deleted subtree changed again", () => {
  const rows = (title: string) =>
    new Map([
      ["page:p", { title: "Parent" }],
      ["page:c", { title, parentId: "p" }],
    ]);
  const start = rows("Original");
  const first = mergeRows(start, new Map(), rows("Edited"), {});
  expect(first.conflicts).toHaveLength(1);
  const choice = { [first.conflicts[0].token]: "local" as const };
  expect(mergeRows(start, new Map(), rows("Edited"), choice).rows.size).toBe(0);
  expect(
    mergeRows(start, new Map(), rows("Edited again"), choice).conflicts,
  ).toHaveLength(1);
});
