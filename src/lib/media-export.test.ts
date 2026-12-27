import { describe, it, expect } from "vitest";
import { docToHtml, markdownToDoc } from "@/lib/serialize";
import { docToMarkdown, prosemirrorToText } from "@/lib/blocks";
import { docToMarkdownFidelity } from "@/lib/markdown-fidelity";
import { blocksToHtml } from "@/lib/html-export";
import { blocksToMarkdown, markdownToTipTap } from "@/lib/markdown";
import { parseMediaLine } from "./media-export";

describe("media round trips", () => {
  const content = [
    {
      type: "pdfPreview",
      attrs: { url: "/api/files/ws/brief.pdf", title: "Notes" },
    },
    {
      type: "image",
      attrs: {
        src: "/api/files/ws/first.mp4",
        mediaType: "video",
        alt: "Session",
        caption: "Session one",
      },
    },
    {
      type: "image",
      attrs: {
        src: "/api/files/ws/sample.mp3",
        mediaType: "audio",
        alt: "Clip",
        caption: "",
      },
    },
    {
      type: "image",
      attrs: {
        src: "/api/files/ws/list.tsv",
        mediaType: "file",
        alt: "Items",
        caption: "",
      },
    },
  ];
  const body = { type: "doc", content };
  it("does not turn local file, PDF, audio or video into broken images", () => {
    const simple = docToMarkdown(body);
    for (const md of [
      simple,
      blocksToMarkdown(content),
      docToMarkdownFidelity(body),
    ]) {
      expect(md).not.toContain("![");
      expect(md).toContain("[Notes](/api/files/ws/brief.pdf)");
      expect(md).toContain('[Session](/api/files/ws/first.mp4 "Session one")');
      expect(md).toContain("[Clip](/api/files/ws/sample.mp3)");
      expect(md).toContain("[Items](/api/files/ws/list.tsv)");
    }
    expect(markdownToDoc(simple)).toEqual(body);
    for (const html of [docToHtml(body), blocksToHtml(content)]) {
      expect(html).not.toMatch(/<(img|iframe|audio|video)\b/);
      expect(html).toContain('href="/api/files/ws/brief.pdf"');
      expect(html).toContain("<figcaption>Session one</figcaption>");
    }
    const text = prosemirrorToText(body);
    expect(text).toContain("Session one");
    expect(text).toContain("Notes");
    expect(text).not.toContain("/api/");
  });
  it("round trips bracket and quote escapes in captions and alt text", () => {
    const image = {
      type: "image",
      attrs: {
        alt: "Line [A] \\ line B",
        src: "/api/files/ws/test.jpg",
        caption: 'Said "hello" \\ again',
      },
    };
    const md = docToMarkdown({ type: "doc", content: [image] });
    expect(markdownToDoc(md).content).toEqual([image]);
    expect(markdownToTipTap(md)).toEqual([image]);
    const line = docToMarkdownFidelity({
      type: "doc",
      content: [{ type: "image", attrs: { ...image.attrs, width: 65 } }],
    });
    expect(markdownToDoc(line).content[0].attrs?.width).toBe(65);
  });
  it("renders the crop in HTML while Markdown references the original", () => {
    const crop = {
      x: 0,
      y: 0.25,
      w: 1,
      h: 0.5,
      mask: "round",
      ratio: 1,
      natural: 640,
    };
    const block = {
      type: "image",
      attrs: {
        src: "/api/files/ws/photo.jpg",
        crop,
        width: 60,
        align: "center",
        alt: "Photo",
      },
    };
    const html = blocksToHtml([block]);
    expect(html).toContain("aspect-ratio:2");
    expect(html).toContain("border-radius:9%");
    expect(html).toContain("margin-inline:auto");
    expect(html).toContain("width:60%");
    expect(docToMarkdown({ type: "doc", content: [block] })).toBe(
      "![Photo](/api/files/ws/photo.jpg)",
    );
  });
  it("retains the original animated asset and skips empty media slots", () => {
    const doc = {
      type: "doc",
      content: [
        { type: "mediaSlot" },
        {
          type: "animatedImage",
          attrs: { alt: "Loop", src: "/api/files/ws/loop.gif" },
        },
      ],
    };
    expect(docToMarkdown(doc)).toBe("![Loop](/api/files/ws/loop.gif)");
    expect(docToHtml(doc)).toContain('src="/api/files/ws/loop.gif"');
  });
  it("keeps unsafe and ordinary links out of media blocks and handles list checkboxes in text", () => {
    expect(
      parseMediaLine("[Preview](https://example.org/image.jpg)"),
    ).toBeUndefined();
    expect(parseMediaLine("![bad](javascript:bad)")).toBeUndefined();
    expect(
      parseMediaLine("[Preview](/api/files/ws/../secret.pdf)"),
    ).toBeUndefined();
    expect(markdownToDoc("- A note [x] item").content[0].type).toBe(
      "bulletList",
    );
    const html = docToHtml({
      type: "doc",
      content: [
        { type: "image", attrs: { src: "javascript:alert(1)", alt: "<bad>" } },
      ],
    });
    expect(html).toBe("&lt;bad&gt;");
  });
});
