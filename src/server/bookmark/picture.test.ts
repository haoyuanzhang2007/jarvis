import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bookmarkPicture } from "./picture";

const http = vi.fn();
const resolve = async (host: string) => [host === "private.org" ? "127.0.0.1" : "93.184.216.34"];
const load = (kind: "image" | "icon" = "image", url = "https://example.org/preview") =>
  bookmarkPicture(url, kind, resolve, new AbortController().signal);
const reply = (data: string | Buffer, type = "image/png") =>
  new Response(typeof data === "string" ? data : new Uint8Array(data), {
    headers: { "content-type": type },
  });

beforeEach(() => vi.stubGlobal("fetch", http.mockReset()));
afterEach(() => vi.unstubAllGlobals());

describe("local bookmark pictures", () => {
  it("stores just a bounded, static WebP even for a large source", async () => {
    const bytes = await sharp({
      create: { width: 1600, height: 800, channels: 3, background: "#f99" },
    })
      .withExif({ IFD0: { Artist: "Not in the thumbnail" } })
      .png()
      .toBuffer();
    http.mockResolvedValueOnce(reply(bytes));
    const data = await load();
    expect(data).toBeInstanceOf(Buffer);
    const info = await sharp(data!).metadata();
    expect(info).toMatchObject({ width: 540, height: 270, format: "webp" });
    expect(info.exif).toBeUndefined();
  });
  it("loads safe SVG icons, never serves their original markup", async () => {
    http.mockResolvedValueOnce(
      reply(
        '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64"/></svg>',
        "image/svg+xml",
      ),
    );
    expect(await sharp((await load("icon"))!).metadata()).toMatchObject({ format: "webp", width: 40 });
  });
  it("extracts a bottom-up 32-bit icon out of a bounded ICO directory", async () => {
    const ico = Buffer.alloc(22 + 40 + 16);
    ico.writeUInt32LE(0x10000);
    ico.writeUInt16LE(1, 4);
    ico[6] = ico[7] = 2;
    ico.writeUInt32LE(56, 14);
    ico.writeUInt32LE(22, 18);
    ico.writeUInt32LE(40, 22);
    ico.writeUInt32LE(2, 26);
    ico.writeUInt32LE(4, 30);
    ico.writeUInt16LE(32, 36);
    ico.fill(255, 62);
    http.mockResolvedValueOnce(reply(ico, "image/x-icon"));
    expect(await sharp((await load("icon"))!).metadata()).toMatchObject({ format: "webp", width: 2 });
    ico.writeUInt32LE(999, 18);
    http.mockResolvedValueOnce(reply(ico, "image/x-icon"));
    expect(await load("icon")).toBeNull();
  });
  it("refuses private and credentialed links before fetching, including a redirect", async () => {
    for (const url of [
      "https://private.org/a",
      "http://127.0.0.1/a",
      "https://a:b@example.org/icon",
      "data:image/png,photo",
    ]) {
      expect(await load("icon", url)).toBeNull();
    }
    expect(http).not.toHaveBeenCalled();
    http.mockResolvedValueOnce(Response.redirect("https://private.org/blocked"));
    expect(await load()).toBeNull();
    expect(http).toHaveBeenCalledOnce();
  });
  it("drops tracking pixels, unsafe SVG, HTML in disguise and files over budget", async () => {
    const pixel = await sharp({
      create: { width: 1, height: 1, channels: 3, background: "green" },
    })
      .png()
      .toBuffer();
    for (const response of [
      reply(pixel),
      reply(
        '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100" onload="alert()"/>',
        "image/svg+xml",
      ),
      reply("<html>not a picture</html>"),
      reply("not an image", "text/html"),
      reply(Buffer.alloc(4 * 1024 * 1024 + 1)),
    ]) {
      http.mockResolvedValueOnce(response);
      expect(await load()).toBeNull();
    }
  });
});
