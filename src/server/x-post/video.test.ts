import { afterEach, expect, it, vi } from "vitest";
import { MAX_INSERT_BYTES } from "@/lib/agent-files";
import { loadXPost } from "./load";
import { missingClip } from "../shelf/video";
const root = "https://video.twimg.com/amplify_video/123/vid/avc1/";
const url = root + "1080x1080/O_example-1.mp4?tag=29";
const alt = root + "720x720/video.mp4";
const make = (src: string) =>
  Response.json({
    status: {
      id: "567",
      author: { screen_name: "test" },
      text: "Original",
      media: { videos: [{ type: "video", url: src, formats: [{ url: alt }] }] },
    },
  });
const signal = new AbortController().signal;
const file = () =>
  new Response("0000ftypisom00000000moov0000mdat-example", {
    headers: { "Content-Type": "video/mp4" },
  });
afterEach(() => vi.unstubAllGlobals());
it("keeps the X card and attaches a local video candidate, retrying a smaller MP4", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(make(url))
    .mockResolvedValueOnce(
      new Response("", {
        headers: {
          "Content-Type": "video/mp4",
          "Content-Length": String(MAX_INSERT_BYTES + 1),
        },
      }),
    )
    .mockResolvedValueOnce(file());
  vi.stubGlobal("fetch", fetcher);
  const data = await loadXPost("567", true, false, signal);
  expect(fetcher.mock.calls.map((c) => c[0])).toEqual([
    "https://api.fxtwitter.com/2/status/567",
    url,
    alt,
  ]);
  expect(fetcher.mock.calls[1][1]).toMatchObject({
    credentials: "omit",
    redirect: "error",
  });
  expect(data.files[0]).toMatchObject({ kind: "video", mime: "video/mp4" });
  expect(data.block.content?.[1]).toBe(data.files[0].target);
  expect(data.block.content?.[1].attrs?.mediaType).toBe("video");
  expect(JSON.stringify(data.block)).not.toContain("twimg.com");
});
it("ignores third party media and preserves the link on invalid bytes or text-only import", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(make("https://example.com/video.mp4"))
    .mockResolvedValueOnce(
      new Response("not a movie", { headers: { "content-type": "video/mp4" } }),
    )
    .mockResolvedValueOnce(make(url));
  vi.stubGlobal("fetch", fetcher);
  const data = await loadXPost("567", true, false, signal);
  expect(fetcher.mock.calls[1][0]).toBe(alt);
  expect(data.files).toHaveLength(0);
  expect(missingClip({ content: [data.block] })?.postId).toBe("567");
  data.block.content![1].content![0].text = "hand edited";
  expect(missingClip({ content: [data.block] })).toBeUndefined();
  expect((await loadXPost("567", true, true, signal)).files).toEqual([]);
  expect(fetcher).toHaveBeenCalledTimes(3);
});
