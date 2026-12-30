import { supportsDesktopServices } from "@/lib/desktop-host";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { runAsActor } from "@/lib/actor-context";
import { localGuidePage } from "@/lib/local-guide-page";
import { guidePolicy } from "@/lib/local-guide-codex";
import { CODEX_DEFAULT_MODEL } from "@/lib/codex-model";
import { saveLocalGuideAction } from "./local-guide";
import { setCodexAction } from "./codex";

const db = vi.hoisted(() => ({
  headers: vi.fn(),
  cache: vi.fn(),
  owner: vi.fn(),
  tx: vi.fn(),
  workspace: vi.fn(),
  user: vi.fn(),
  seed: vi.fn(),
  existing: vi.fn(),
  create: vi.fn(),
  upsert: vi.fn(),
  inspect: vi.fn(),
}));
vi.mock("next/headers", () => ({ headers: db.headers }));
vi.mock("next/cache", () => ({ revalidatePath: db.cache }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: db.owner }));
vi.mock("@/lib/db", () => ({
  prisma: {
    $transaction: db.tx,
    aiProviderConfig: { createMany: db.create, upsert: db.upsert },
  },
}));
vi.mock("@/server/codex/access", () => ({ codexOwner: async () => "me" }));
vi.mock("@/server/codex/session", () => ({ inspectCodex: db.inspect }));

const before = { name: "Local", workspace: "My Workspace", locale: "en" };
const after = { name: " 林同学 ", workspace: " 课程笔记 ", locale: "zh" };
const change = {
  workspaceId: "local",
  from: "profile",
  to: "editor",
  settings: { before, after },
} as const;

describe("setup server boundary", () => {
  beforeEach(() => {
    vi.stubEnv("LATENT_LOCAL", "1");
    vi.stubEnv("LATENT_RUNTIME", "");
    db.headers.mockResolvedValue(new Headers({ host: "127.0.0.1:3200", origin: "http://127.0.0.1:3200" }));
    db.owner.mockResolvedValue({ id: "me" });
    db.workspace.mockResolvedValue({ count: 1 });
    db.user.mockResolvedValue({ count: 1 });
    db.existing.mockResolvedValue({ createdAt: new Date(0) });
    db.tx.mockImplementation((run) =>
      run({
        workspace: { updateMany: db.workspace, findUniqueOrThrow: db.existing },
        user: { updateMany: db.user },
        page: { updateMany: db.seed },
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("rejects non-local, remote, delegated and unauthenticated requests", async () => {
    vi.stubEnv("LATENT_LOCAL", "0");
    expect(await saveLocalGuideAction(change)).toEqual({ error: "unavailable" });
    vi.stubEnv("LATENT_LOCAL", "1");
    expect(await runAsActor("me", () => saveLocalGuideAction(change))).toEqual({ error: "unavailable" });
    db.owner.mockResolvedValue(null);
    expect(await saveLocalGuideAction(change)).toEqual({ error: "unavailable" });
    db.owner.mockResolvedValue({ id: "me" });
    db.headers.mockResolvedValue(new Headers({ host: "localhost", origin: "https://remote.example" }));
    expect(await saveLocalGuideAction(change)).toEqual({ error: "unavailable" });
    expect(db.tx).not.toHaveBeenCalled();
  });

  it("never starts a new first launch or accepts malformed transitions", async () => {
    for (const bad of [
      { ...change, from: null },
      { ...change, to: "start" as const },
      { ...change, to: null },
      { ...change, settings: { before, after: { ...after, locale: "not-a-locale" } } },
      { ...change, settings: { before, after: { ...after, name: "\u0000" } } },
      { ...change, settings: { before, after: { ...after, workspace: "   " } } },
    ])
      expect(await saveLocalGuideAction(bad)).toEqual({ error: "invalid" });
    expect(db.tx).not.toHaveBeenCalled();
  });

  it("checks owner, membership, cursor and old values in a single transaction", async () => {
    expect(await saveLocalGuideAction(change)).toEqual({ ok: true });
    expect(db.tx).toHaveBeenCalledTimes(1);
    expect(db.workspace).toHaveBeenCalledWith({
      where: {
        id: "local",
        ownerId: "me",
        localGuideStep: "profile",
        name: "My Workspace",
        members: { some: { userId: "me", role: "OWNER" } },
      },
      data: { localGuideStep: "editor", name: "课程笔记" },
    });
    expect(db.user).toHaveBeenCalledWith({
      where: { id: "me", name: "Local", locale: "en" },
      data: { name: "林同学", locale: "zh" },
    });
    expect(db.seed).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: "local",
          createdById: "me",
          createdAt: new Date(0),
          title: "Getting started",
          deletedAt: null,
          locked: false,
          OR: [
            { content: { equals: localGuidePage("en").content } },
            { content: { equals: localGuidePage("en", true).content } },
            ...(supportsDesktopServices() ? [{ content: { equals: localGuidePage("en", "beforeSync").content } }] : []),
          ],
        }),
        data: expect.objectContaining({ title: "开始使用 Jarvis" }),
      }),
    );
    expect(db.cache).toHaveBeenCalledWith("/", "layout");
  });

  it("skips without changing names, preferences or pages", async () => {
    expect(await saveLocalGuideAction({ workspaceId: "local", from: "assistant", to: null })).toEqual({
      ok: true,
    });
    expect(db.workspace).toHaveBeenCalledWith(expect.objectContaining({ data: { localGuideStep: null } }));
    expect(db.user).not.toHaveBeenCalled();
    expect(db.seed).not.toHaveBeenCalled();
  });

  it("does not rewrite the note on replay and refuses stale edits", async () => {
    expect(await saveLocalGuideAction({ ...change, from: null, to: null })).toEqual({ ok: true });
    expect(db.seed).not.toHaveBeenCalled();
    db.workspace.mockResolvedValueOnce({ count: 0 });
    expect(await saveLocalGuideAction(change)).toEqual({ error: "stale" });
    db.user.mockResolvedValueOnce({ count: 0 });
    expect(await saveLocalGuideAction(change)).toEqual({ error: "stale" });
    expect(db.cache).toHaveBeenCalledTimes(1);
  });

  it("never replaces an existing AI configuration in first-run setup", async () => {
    const models = [{ id: CODEX_DEFAULT_MODEL, label: "Astra", efforts: ["low" as const] }];
    db.inspect.mockResolvedValue({ available: true, models });
    db.create.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    const connect = () => setCodexAction("local", CODEX_DEFAULT_MODEL, true, guidePolicy(models), true);
    expect(await connect()).toEqual({ ok: false, error: "configured" });
    expect(await connect()).toEqual({ ok: true });
    expect(db.create).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
    expect(db.upsert).not.toHaveBeenCalled();
  });
});
