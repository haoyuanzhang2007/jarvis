import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const { list, user, limit } = vi.hoisted(() => ({
  list: vi.fn(), user: vi.fn(), limit: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: user }));
vi.mock("@/lib/api-guard", () => ({ rateLimit: limit }));
vi.mock("@/server/actions/home-templates", () => ({ listWorkspaceTemplatesAction: list }));

function read(headers: Record<string, string> = {}) {
  return GET(new Request("http://127.0.0.1:3210/api/desktop/templates", {
    headers: {
      host: "127.0.0.1:3210",
      "sec-fetch-site": "same-origin",
      "x-latent-workspace": "workspace-A",
      ...headers,
    },
  }));
}

describe("Home gallery read", () => {
  beforeEach(() => {
    vi.stubEnv("LATENT_LOCAL", "1");
    vi.stubEnv("LATENT_RUNTIME", "test");
    user.mockResolvedValue({ id: "alice" });
    limit.mockReturnValue(null);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("checks the origin and actor before reading templates", async () => {
    expect((await read({ origin: "http://example.org" })).status).toBe(403);
    expect((await read({ "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect(user).not.toHaveBeenCalled();
    user.mockResolvedValueOnce(null);
    expect((await read()).status).toBe(401);
    expect(list).not.toHaveBeenCalled();
  });

  it("honors workspace access denial", async () => {
    list.mockResolvedValueOnce({ error: "denied" });
    const response = await read();
    expect(list).toHaveBeenCalledWith({ workspaceId: "workspace-A", sort: "name" });
    expect(response.status).toBe(403);
    expect(await response.text()).toBe("");
  });

  it("returns only visible card metadata without caching the template contents", async () => {
    const card = { id: "id", name: "Name", blockCount: 1, tags: [], scope: "workspace" };
    const template = { ...card, blocks: [{ type: "paragraph", text: "hidden" }], properties: "hidden" };
    list.mockResolvedValueOnce({ ok: true, templates: [template], groups: { workspace: [template] } });
    const response = await read();
    expect(await response.json()).toEqual({ ok: true, templates: [card] });
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin");
  });
});
