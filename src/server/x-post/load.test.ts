import { afterEach, describe, expect, it, vi } from "vitest";
import { loadXPost } from "./load";

const status = {
  id: "432",
  text: "A link to https://example.org and a photo",
  author: {
    screen_name: "writer",
    avatar_url: "https://pbs.twimg.com/profile_images/1234/name.jpg?s=1",
  },
  media: {
    photos: [
      { url: "https://pbs.twimg.com/media/img.png?name=small&tracking=123" },
    ],
  },
};
const api = "https://api.fxtwitter.com/2/status/432";
const signal = () => new AbortController().signal;
afterEach(() => vi.unstubAllGlobals());

describe("Public X post retrieval", () => {
  it("only fetches the numeric id and validated CDN paths, tolerating missing avatars", async () => {
    const png = await (
      await import("sharp")
    )
      .default({
        create: { width: 8, height: 8, channels: 3, background: "#204062" },
      })
      .png()
      .toBuffer();
    const request = vi.fn(async (url: string, init: RequestInit) => {
      expect(init).toMatchObject({
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
      });
      if (url === api) return Response.json({ status });
      if (url === "https://pbs.twimg.com/media/img.png?name=orig")
        return new Response(new Uint8Array(png), {
          headers: { "content-type": "image/png" },
        });
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", request);
    const result = await loadXPost("432", true, false, signal());
    expect(request.mock.calls.map((c) => c[0])).toEqual([
      api,
      "https://pbs.twimg.com/profile_images/1234/name.jpg",
      "https://pbs.twimg.com/media/img.png?name=orig",
    ]);
    expect(result.files).toHaveLength(1);
    expect(result.files[0]).toMatchObject({
      ext: "png",
      mime: "image/png",
      kind: "photo",
      bytes: png,
    });
    expect(result.files[0].target).toBe(result.block.content?.[1]);
  });
  it("never requests arbitrary hosts or accepts invalid ids or redirects", async () => {
    const request = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://other.example" },
        }),
    );
    vi.stubGlobal("fetch", request);
    await expect(
      loadXPost("43/2", false, false, signal()),
    ).rejects.toMatchObject({ issue: "link" });
    expect(request).not.toHaveBeenCalled();
    await expect(
      loadXPost("432", false, false, signal()),
    ).rejects.toMatchObject({ issue: "unavailable" });
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("does not accept damaged files, and text-only explicitly skips every CDN request", async () => {
    const request = vi.fn(async (url: string) =>
      url === api
        ? Response.json({ status })
        : new Response("invalid", { headers: { "content-type": "image/png" } }),
    );
    vi.stubGlobal("fetch", request);
    await expect(
      loadXPost("432", false, false, signal()),
    ).rejects.toMatchObject({ issue: "picture" });
    request.mockClear();
    const text = await loadXPost("432", false, true, signal());
    expect(text.files).toEqual([]);
    expect(text.block.content?.map((n) => n.type)).toEqual(["paragraph"]);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("bounds the response body before parsing it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(" ".repeat(2097153), {
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    await expect(
      loadXPost("432", false, false, signal()),
    ).rejects.toMatchObject({ issue: "large" });
  });
  it("respects a cancelled request", async () => {
    const abort = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        abort.abort();
        throw abort.signal.reason;
      }),
    );
    await expect(
      loadXPost("432", false, false, abort.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
