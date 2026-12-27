import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { setLocalDisplayName, setLocalPortrait } from "./preferences";

const { write, request, change } = vi.hoisted(() => ({
  write: vi.fn(), request: vi.fn(), change: vi.fn(),
}));
vi.mock("next/headers", () => ({ headers: request }));
vi.mock("next/cache", () => ({ revalidatePath: change }));
vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ id: "me", name: "Lin", avatarUrl: "before" }),
}));
vi.mock("@/lib/db", () => ({ prisma: { user: { updateMany: write } } }));

function upload(data: Uint8Array) {
  const form = new FormData();
  form.set("portrait", new Blob([new Uint8Array(data)]), "sample.png");
  return form;
}

describe("local profile", () => {
  beforeEach(() => {
    vi.stubEnv("LATENT_LOCAL", "1");
    vi.stubEnv("LATENT_RUNTIME", "");
    write.mockResolvedValue({ count: 1 });
    request.mockResolvedValue(new Headers({ host: "localhost:3333", origin: "http://localhost:3333" }));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });
  it("requires local access for both changes", async () => {
    vi.stubEnv("LATENT_LOCAL", "0");
    expect(await setLocalPortrait(null)).toEqual({ error: "unavailable" });
    vi.stubEnv("LATENT_LOCAL", "1");
    request.mockResolvedValue(new Headers({ host: "localhost:3333", origin: "https://example.org" }));
    expect(await setLocalDisplayName("Changed")).toEqual({ error: "unavailable" });
    expect(await setLocalPortrait(null)).toEqual({ error: "unavailable" });
    expect(write).not.toHaveBeenCalled();
  });
  it("updates only the current user and guards stale edits", async () => {
    for (const input of [" ", "x".repeat(81), "ab\u0000cd"])
      expect(await setLocalDisplayName(input)).toEqual({ error: "invalid" });
    expect(await setLocalDisplayName("A", {} as string)).toEqual({ error: "invalid" });
    expect(write).not.toHaveBeenCalled();
    expect(await setLocalDisplayName("  新名字 ")).toEqual({ ok: true });
    expect(write).toHaveBeenCalledWith({ where: { id: "me", name: "Lin" }, data: { name: "新名字" } });
    write.mockResolvedValue({ count: 0 });
    expect(await setLocalDisplayName("Later", "stale")).toEqual({ error: "stale" });
    expect(await setLocalPortrait(null)).toEqual({ error: "stale" });
    expect(change).toHaveBeenCalledTimes(1);
  });
  it("rejects malformed and oversized files without removing an existing photo", async () => {
    for (const data of [new Uint8Array(0), new Uint8Array(512 * 1024 + 1), new TextEncoder().encode("<svg />")])
      expect(await setLocalPortrait(upload(data))).toEqual({ error: "invalid" });
    expect(write).not.toHaveBeenCalled();
  });
  it("keeps a compact square with no original image metadata and supports removal", async () => {
    const file = await sharp({ create: { width: 160, height: 220, channels: 3, background: "#ff7240" } })
      .withMetadata().png().toBuffer();
    const result = await setLocalPortrait(upload(file));
    expect(result).toEqual({ ok: true, avatarUrl: expect.stringMatching(/^data:image\/webp;base64,/) });
    if (!("avatarUrl" in result) || !result.avatarUrl) throw Error("missing portrait");
    const meta = await sharp(Buffer.from(result.avatarUrl.split(",")[1], "base64")).metadata();
    expect(meta).toMatchObject({ width: 128, height: 128, format: "webp" });
    expect(meta.exif).toBeUndefined();
    expect(await setLocalPortrait(null)).toEqual({ ok: true, avatarUrl: null });
    expect(write).toHaveBeenLastCalledWith({ where: { id: "me", avatarUrl: "before" }, data: { avatarUrl: null } });
  });
});
