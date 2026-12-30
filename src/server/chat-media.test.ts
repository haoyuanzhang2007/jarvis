import { describe, it, expect, vi } from "vitest";
import { publicMedia, downloadInfo, prepareShareMedia } from "./chat-media";
import { chatTable } from "@/lib/chat-import/media";
import { conversationCard } from "@/lib/chat-import/document";
import { canFileIn } from "./page-destination";
vi.mock("./page-destination", () => ({ canFileIn: vi.fn(async () => false) }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
const id = "abcde123-1234-5678-abcd-fedcba987654";
const url = "https://chatgpt.com/share/" + id;
const image = {
  kind: "image",
  sharedImage: { fileId: "file-abcdefghijk", publicShareId: id },
};
const wrap = (rows: unknown[]) =>
  '<script id="octane-conversation-transcript" type="application/json">' +
  JSON.stringify({ rows }) +
  "</script>";
const user = (...fileAttachments: unknown[]) => ({
  frame: { role: "user", text: "", fileAttachments },
});
describe("public share attachments", () => {
  it("limits files to the visible response and binds their original mixed attachment order", () => {
    const { chat, assets } = publicMedia(
      wrap([
        { ...user(image), isHidden: true },
        user(
          {
            ...image,
            sharedImage: { ...image.sharedImage, publicShareId: "other" },
          },
          image,
          { kind: "image" },
          { ...image, isHidden: true },
        ),
        {
          frame: {
            role: "assistant",
            publicPythonFiles: [
              {
                kind: "table",
                name: "Temperatures",
                fileId: "file_a1234567890",
                target: { publicShareId: id },
              },
            ],
          },
          source: { markdown: "Data" },
        },
        {
          frame: { role: "user", text: "Above", entityTarget: '"April" cell' },
        },
      ]),
      url,
    );
    expect(assets.map((a) => [a.turn, a.slot, a.kind])).toEqual([
      [0, 1, "image"],
      [1, 0, "table"],
    ]);
    const media = new Map([
      [
        0,
        new Map([
          [1, { type: "image", attrs: { src: "/api/files/work/sample.png" } }],
        ]),
      ],
    ]);
    const card = conversationCard(chat, true, media);
    expect(card.attrs?.missing).toBe(3);
    expect(card.content?.slice(1, 4).map((n) => n.type)).toEqual([
      "paragraph",
      "image",
      "paragraph",
    ]);
    expect(JSON.stringify(card)).not.toContain("file-abcdefghijk");
    expect(JSON.stringify(card)).toContain("Temperatures");
    expect(JSON.stringify(card)).toContain("April");
  });
  it("imports CSV and TSV as editable literal cells", () => {
    const t = chatTable('City,Reading,Note\r\n"York, UK",007,=2+2');
    expect(
      t.content?.[1].content?.map((c) => c.content?.[0].content?.[0].text),
    ).toEqual(["York, UK", "007", "=2+2"]);
    expect(chatTable("a\tb\n3\t4", true).content?.[1].content).toHaveLength(2);
    expect(() => chatTable("a,b\n1")).toThrow();
    expect(() => chatTable('"x')).toThrow();
  });
  it("rejects expired, oversized, non-HTTPS and off-site downloads", () => {
    const ok = {
      status: "success",
      download_url: "https://files09.oaiusercontent.com/test",
      file_size_bytes: 30,
    };
    expect(downloadInfo(ok)?.size).toBe(30);
    expect(
      downloadInfo({
        ...ok,
        download_url: "https://sdmntprnorthcentralus.oaiusercontent.com/image",
      })?.size,
    ).toBe(30);
    for (const patch of [
      { status: "error" },
      { file_size_bytes: 1e11 },
      { file_size_bytes: -1 },
      ...[
        "http://files.oaiusercontent.com/",
        "https://files.oaiusercontent.com.evil.test",
        "https://sdmntprwest.oaiusercontent.com.evil.test",
        "https://user@files.oaiusercontent.com",
        "https://files.oaiusercontent.com:4433/x",
        "file:///tmp/x",
      ].map((download_url) => ({ download_url })),
    ])
      expect(downloadInfo({ ...ok, ...patch })).toBeUndefined();
  });
  it("checks the page destination before starting a reader", async () => {
    await expect(
      prepareShareMedia(
        { workspaceId: "w", userId: "u", role: "OWNER" },
        "page",
        url,
        true,
        new AbortController().signal,
      ),
    ).rejects.toThrow("denied");
    expect(canFileIn).toHaveBeenCalledOnce();
  });
});
