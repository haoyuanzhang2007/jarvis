import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { streetIndex } from "./street-map";

const api = vi.hoisted(() => ({
  user: vi.fn(),
  local: vi.fn(),
  limit: vi.fn(),
}));
vi.mock("@/lib/local-mode", async (original) => ({
  ...(await original<typeof import("@/lib/local-mode")>()),
  localMode: api.local,
}));
vi.mock("@/lib/api-guard", () => ({ rateLimit: api.limit }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: api.user }));
const fetchMock = vi.fn();
const params = { params: Promise.resolve({ z: "12", x: "1101", y: "1332" }) };
const headers = {
  host: "127.0.0.1:3200",
  "sec-fetch-site": "same-origin",
  "x-latent-map": "streets",
};
const request = (extra = {}) =>
  new Request("http://127.0.0.1:3200/api/maps/12/1101/1332", {
    headers: { ...headers, ...extra },
  });
const route = async () =>
  (await import("@/app/api/maps/[z]/[x]/[y]/route")).GET;
const manifest = "https://tiles.openfreemap.org/planet/20261218_070000_pt/";

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  api.local.mockReturnValue(true);
  api.user.mockResolvedValue({ id: "user" });
});
afterEach(() => vi.unstubAllGlobals());

it.each([
  ["5", "0", "0"],
  ["15", "0", "0"],
  ["8", "255", "256"],
  ["14", "16384", "0"],
  ["7", "-1", "1"],
  ["7", "01", "0"],
  ["7", "3", "../4"],
])("rejects non-visible or malformed tile %s/%s/%s", (z, x, y) => {
  expect(streetIndex(z, x, y)).toBeUndefined();
});

it("requires explicit authenticated same-origin desktop mode", async () => {
  const get = await route();
  for (const extra of [
    { "sec-fetch-site": "cross-site" },
    { "x-latent-map": "" },
    { host: "example.com" },
  ]) {
    expect((await get(request(extra), params)).status).toBe(403);
  }
  api.local.mockReturnValueOnce(false);
  expect((await get(request(), params)).status).toBe(403);
  api.user.mockResolvedValueOnce(null);
  expect((await get(request(), params)).status).toBe(401);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("rejects non-provider addresses and never sends a second request", async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({ tiles: ["https://example.net/{z}/{x}/{y}.pbf"] }),
  );
  expect((await (await route())(request(), params)).status).toBe(502);
  expect(fetchMock).toHaveBeenCalledOnce();
});

it("sends just the visible tile coordinates with a fixed application header and limits binary data", async () => {
  const pbf = (length: number) =>
    new Response(new Uint8Array(length), {
      headers: { "Content-Type": "application/vnd.mapbox-vector-tile" },
    });
  fetchMock
    .mockResolvedValueOnce(
      Response.json({ tiles: [manifest + "{z}/{x}/{y}.pbf"] }),
    )
    .mockResolvedValueOnce(pbf(52))
    .mockResolvedValueOnce(pbf(2_200_000))
    .mockResolvedValueOnce(new Response("<script>fake</script>"));
  const get = await route();
  const res = await get(
    request({
      cookie: "fixture=local",
      referer: "http://127.0.0.1:3200/w/page",
    }),
    params,
  );
  expect(res.status).toBe(200);
  expect((await res.arrayBuffer()).byteLength).toBe(52);
  expect(fetchMock.mock.calls[1][0]).toBe(manifest + "12/1101/1332.pbf");
  expect(fetchMock.mock.calls[1][1]).toMatchObject({
    redirect: "error",
    cache: "no-store",
  });
  for (const [, init] of fetchMock.mock.calls)
    expect(Object.keys(init.headers)).toEqual(["User-Agent"]);
  expect((await get(request(), params)).status).toBe(502);
  expect((await get(request(), params)).status).toBe(502);
  expect(fetchMock).toHaveBeenCalledTimes(4);
});
