import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";
const { read, user } = vi.hoisted(() => ({ read: vi.fn(), user: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: user }));
vi.mock("@/lib/api-guard", () => ({ rateLimit: () => null }));
vi.mock("@/server/queries/local-document", () => ({
  localDocumentParts: read,
}));
function get(query: string, site = "same-origin") {
  return GET(
    new Request("http://127.0.0.1:3210/api/desktop/document/parts?" + query, {
      headers: {
        host: "127.0.0.1:3210",
        origin: "http://127.0.0.1:3210",
        "sec-fetch-site": site,
        "x-latent-workspace": "test",
        "x-latent-page": "note",
      },
    }),
  );
}
beforeEach(() => {
  vi.stubEnv("LATENT_LOCAL", "1");
  vi.stubEnv("LATENT_RUNTIME", "test");
  user.mockResolvedValue({ id: "alice" });
});
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});
it("requires a same-origin desktop session, fixed revision and bounded interval", async () => {
  const q = "revision=41&start=1&count=2";
  expect((await get(q, "cross-site")).status).toBe(403);
  user.mockResolvedValueOnce(null);
  expect((await get(q)).status).toBe(401);
  for (const params of [
    "start=1&count=1",
    "revision=z&start=1&count=1",
    "revision=1&start=1&count=5",
    "revision=1&start=-1&count=1",
    "revision=1&start=1.5&count=1",
  ])
    expect((await get(params)).status).toBe(400);
  expect(read).not.toHaveBeenCalled();
  read.mockResolvedValueOnce([]);
  expect((await get(q)).status).toBe(404);
  read.mockResolvedValueOnce([{ part: 1 }, { part: 2 }]);
  const response = await get(q);
  expect(read).toHaveBeenCalledWith("test", "note", "alice", "41", 1, 2);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({
    revision: "41",
    parts: [{ part: 1 }, { part: 2 }],
  });
});
