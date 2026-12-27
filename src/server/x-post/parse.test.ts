import { describe, expect, it } from "vitest";
import { docToMarkdown, prosemirrorToText } from "@/lib/blocks";
import { xPostLink } from "@/lib/x-post";
import { blocksToHtml } from "@/lib/html-export";
import { buildMarkdownExport } from "@/lib/page-export";
import { parseXPost, picturePath } from "./parse";

const author = {
  screen_name: "author_1",
  name: "Name",
  avatar_url: "https://pbs.twimg.com/profile_images/12/avatar.jpg",
};
const photo = {
  url: "https://pbs.twimg.com/media/a-b_c?format=png&name=small",
  alt_text: "A diagram",
};
const post = {
  id: "123",
  created_at: "2026-06-01T12:00:00.000Z",
  author,
  text: "Start 💬\nSee https://example.org/detail.\n\nEnd",
};
const parse = (extra: Record<string, unknown>, only = false) =>
  parseXPost({ status: { ...post, ...extra } }, "123", false, only);

describe("X post links", () => {
  it.each([
    ["https://x.com/a/status/123?s=20&t=tracking#x", "a"],
    ["https://twitter.com/a/status/123/photo/2", "a"],
    ["www.twitter.com/a/statuses/123/", "a"],
    ["mobile.twitter.com/a/status/123/video/1", "a"],
    ["x.com/i/web/status/123", "i/web"],
    ["http://mobile.x.com/i/status/123", "i"],
  ])("normalizes %s without sharing tracking parameters", (url, handle) => {
    expect(xPostLink(url)).toEqual({
      id: "123",
      handle,
      url: "https://x.com/" + handle + "/status/123",
    });
  });
  it.each([
    "x.com/author",
    "x.com/a/status/0",
    "https://x.com.bad.org/a/status/1",
    "https://user@x.com/a/status/10",
    "x.com/a/status/1/edit",
    "https://x.com/a/status/1\nhttps://x.com/a/status/2",
    "https://x.com:8123/a/status/123",
    "javascript:alert(1)",
    "file:///x.com/a/status/1",
  ])("rejects %s", (url) => expect(xPostLink(url)).toBeNull());
});

describe("X post document", () => {
  it("exports attribution, complete text and local images, regardless of folding", () => {
    const { block, pictures } = parse({
      author: { ...author, name: "<Author> [A]" },
      media: { photos: [photo] },
    });
    const image = pictures.find((item) => item.kind === "photo")!.target;
    image.attrs = { ...image.attrs, src: "/api/files/local/diagram.png" };
    const html = blocksToHtml([block]);
    const md = buildMarkdownExport("Notes", {
      type: "doc",
      content: [block],
    }).body;
    for (const value of [md, html]) {
      expect(value).toContain("https://x.com/author_1/status/123");
      expect(value).toContain("/api/files/local/diagram.png");
      expect(value).toContain("End");
    }
    expect(html).toContain("&lt;Author&gt;");
    expect(html).not.toContain("<Author>");
  });
  it("keeps a native block with inline links, photos, a quote and a source for each post", () => {
    const { block, pictures, photos } = parse({
      media: { photos: [photo] },
      quote: {
        id: "456",
        author: { screen_name: "other" },
        text: "Quoted text",
        media: { all: [{ ...photo, type: "photo" }] },
      },
    });
    expect(block.type).toBe("xPost");
    expect(block.attrs).toMatchObject({
      url: "https://x.com/author_1/status/123",
      author: "Name",
      quoted: false,
    });
    expect(block.content?.map((n) => n.type)).toEqual([
      "paragraph",
      "paragraph",
      "image",
      "xPost",
    ]);
    expect(block.content?.[0].content).toContainEqual({ type: "hardBreak" });
    expect(
      block.content?.[0].content?.find((n) => n.marks)?.marks?.[0].attrs?.href,
    ).toBe("https://example.org/detail");
    expect(block.content?.[3].attrs).toMatchObject({
      url: "https://x.com/other/status/456",
      quoted: true,
    });
    expect(photos).toBe(2);
    expect(pictures.map((p) => p.path)).toEqual([
      "/profile_images/12/avatar.jpg",
      "/media/a-b_c.png",
      "/media/a-b_c.png",
    ]);
    expect(pictures[1].target).toBe(block.content?.[2]);
    expect(pictures[2].target).toBe(block.content?.[3].content?.[1]);
    expect(JSON.stringify(block)).not.toContain("pbs.twimg.com");
    const doc = { type: "doc" as const, content: [block] };
    for (const term of ["@author_1", "Start 💬", "A diagram", "Quoted text"])
      expect(prosemirrorToText(doc)).toContain(term);
    expect(docToMarkdown(doc)).toContain("https://x.com/author_1/status/123");
    expect(docToMarkdown(doc)).toContain("https://x.com/other/status/456");
  });
  it("preserves article sections, deduplicates the cover and places photos by media id", () => {
    const item = {
      media_id: "200",
      media_info: { __typename: "ApiImage", original_img_url: photo.url },
    };
    const cover = {
      media_id: "100",
      media_info: { original_img_url: "https://pbs.twimg.com/media/cover.jpg" },
    };
    const { block, pictures } = parse({
      article: {
        title: "An article",
        cover_media: cover,
        media_entities: [cover, item],
        content: {
          blocks: [
            { type: "header-two", text: "Chapter" },
            { type: "atomic", entityRanges: [{ key: 0 }] },
            {
              type: "unstyled",
              text: "See docs",
              entityRanges: [{ key: 1, offset: 4, length: 4 }],
            },
            { type: "atomic", entityRanges: [{ key: 2 }] },
          ],
          entityMap: [
            {
              key: "0",
              value: {
                type: "MEDIA",
                data: { mediaItems: [{ mediaId: "200" }] },
              },
            },
            {
              key: "1",
              value: {
                type: "LINK",
                data: { url: "https://example.org/docs" },
              },
            },
            {
              key: "2",
              value: {
                type: "MARKDOWN",
                data: { markdown: "```ts\nconst n = 1\n```" },
              },
            },
          ],
        },
      },
    });
    expect(pictures.map((m) => m.path)).toEqual([
      "/profile_images/12/avatar.jpg",
      "/media/cover.jpg",
      "/media/a-b_c.png",
    ]);
    expect(block.content?.map((n) => n.type)).toEqual([
      "image",
      "heading",
      "heading",
      "image",
      "paragraph",
      "codeBlock",
    ]);
    expect(block.content?.[4].content?.[1].marks?.[0].attrs?.href).toBe(
      "https://example.org/docs",
    );
    expect(block.content?.[5].content?.[0].text).toBe("const n = 1");
  });
  it("does not turn missing, private, empty or oversized data into a successful import", () => {
    expect(() => parse({ id: "124" })).toThrow("unavailable");
    expect(() => parse({ author: { ...author, protected: true } })).toThrow(
      "unavailable",
    );
    expect(() => parse({ article: { preview_text: "preview" } })).toThrow(
      "unavailable",
    );
    expect(() => parse({ text: "" })).toThrow("empty");
    expect(() => parse({ media: { photos: Array(33).fill(photo) } })).toThrow(
      "large",
    );
  });
  it("never follows an untrusted photo host or copies a broken image into a text-only import", () => {
    for (const url of [
      "http://pbs.twimg.com/media/r.jpg",
      "https://pbs.twimg.com:9443/media/x.jpg",
      "https://pbs.twimg.com/media/a.svg",
      "https://pbs.twimg.com/other/a.png",
      "https://pbs.twimg.com.attacker.tld/media/x.png",
      "https://localhost/media/a.jpg",
    ])
      expect(picturePath(url, "photo")).toBe("");
    const data = { media: { photos: [{ url: "https://other.test/a.jpg" }] } };
    expect(() => parse(data)).toThrow("picture");
    const { pictures, block } = parse(data, true);
    expect(pictures).toEqual([]);
    expect(block.content?.every((n) => n.type === "paragraph")).toBe(true);
  });
});
