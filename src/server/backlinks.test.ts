import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildBacklinkIndex,
  unlinkedMentions,
  backlinksFor,
} from "@/lib/backlinks";
import {
  docToBlocks,
  getLinkedReferences,
  getPageReferences,
} from "./backlinks";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: { page: { findMany: query } } }));

const para = (text: string) => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});
const source = (id: string, ...nodes: unknown[]) => ({
  id,
  title: id,
  icon: null as string | null,
  updatedAt: new Date(5000),
  content: { type: "doc", content: nodes },
});
type Source = ReturnType<typeof source>;
function mock(rows: Source[]) {
  query.mockImplementation(async ({ where, select }) =>
    rows
      .filter(
        (row) =>
          row.id !== where.NOT.id &&
          (!where.id || where.id.in.includes(row.id)),
      )
      .map((row) => (select.content ? row : { ...row, content: undefined })),
  );
}
beforeEach(() => {
  query.mockReset();
});

describe("Workspace backlink projection", () => {
  it("matches the original block engine and never serializes source text", async () => {
    const rows = [
      source("title", para("A new report")),
      source("line", para("A new report"), {
        type: "pageEmbed",
        attrs: { pageId: "target" },
      }),
      source("part", para("a new reporter")),
      source("formatted", {
        type: "heading",
        content: [
          { type: "text", text: "a" },
          { type: "text", text: "new report" },
        ],
      }),
      source("nest", {
        type: "blockquote",
        content: [para("Useful"), para("NEW REPORT")],
      }),
      source("url", {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "source",
            marks: [{ type: "link", attrs: { href: "/w/ws/target#abc" } }],
          },
        ],
      }),
      source("mark", {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "read",
            marks: [{ type: "link", attrs: { href: "/page/target" } }],
          },
        ],
      }),
      source("mention", {
        type: "paragraph",
        content: [
          {
            type: "mention",
            attrs: { type: "page", id: "target", label: "New report" },
          },
        ],
      }),
      source("empty"),
      source("target", para("new report")),
    ];
    mock(rows);
    const linkable = rows
      .filter((r) => r.id !== "target")
      .map((row) => ({ id: row.id, blocks: docToBlocks(row.content) }));
    const index = buildBacklinkIndex(linkable);
    for (const title of [
      "New report",
      "Useful new",
      "",
      "a new report",
      "source",
      "A [b]+?",
    ]) {
      const { linked, unlinked } = await getPageReferences(
        "ws-parity",
        "target",
        title,
      );
      const expected = unlinkedMentions(index, "target", linkable, {
        titleOf: () => title,
      }).map((x) => x.sourcePageId);
      expect(unlinked.map((x) => x.id)).toEqual(expected);
      expect(linked.map((x) => x.id)).toEqual(
        backlinksFor(index, "target").map((x) => x.sourcePageId),
      );
      expect(
        [...linked, ...unlinked].every((row) => Object.keys(row).length === 3),
      ).toBe(true);
    }
    expect(query.mock.calls.filter(([q]) => q.select.content)).toHaveLength(1);
  });
  it("checks visible ids again on every request and discards trashed, moved or revised sources", async () => {
    const rows = [source("a", para("Plot 6")), source("b", para("Plot 6"))];
    mock(rows);
    expect(
      (await getPageReferences("ws-scope", "t", "plot 6")).unlinked,
    ).toHaveLength(2);
    const refs = await getPageReferences(
      "ws-scope",
      "t",
      "plot 6",
      new Set(["b"]),
    );
    expect(refs.unlinked.map((x) => x.id)).toEqual(["b"]);
    expect(query.mock.calls.at(-1)?.[0].where).toMatchObject({
      workspaceId: "ws-scope",
      deletedAt: null,
      id: { in: ["b"] },
    });
    rows.shift();
    rows[0] = {
      ...source("b", { type: "pageEmbed", attrs: { pageId: "t" } }),
      updatedAt: new Date(6500),
    };
    expect(
      (await getLinkedReferences("ws-scope", "t")).map((x) => x.id),
    ).toEqual(["b"]);
    expect(query.mock.calls.at(-1)?.[0].where).toMatchObject({
      workspaceId: "ws-scope",
      deletedAt: null,
      id: { in: ["b"] },
    });
    mock([source("a", para("No link"))]);
    expect((await getPageReferences("second", "t", "plot 6")).unlinked).toEqual(
      [],
    );
    query.mockClear();
    expect(await getLinkedReferences("ws-scope", "t", new Set())).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });
  it("doesn't cache recent writes at the same revision and skips disappearing rows", async () => {
    const updatedAt = new Date();
    mock([{ ...source("p", para("Tree")), updatedAt }]);
    expect(
      (await getPageReferences("ws-fresh", "t", "Tree")).unlinked,
    ).toHaveLength(1);
    mock([{ ...source("p", para("Flower")), updatedAt }]);
    expect(
      (await getPageReferences("ws-fresh", "t", "Flower")).unlinked,
    ).toHaveLength(1);
    query.mockResolvedValueOnce([source("gone")]).mockResolvedValueOnce([]);
    expect((await getPageReferences("ws-fresh", "t", "Tree")).unlinked).toEqual(
      [],
    );
  });
  it("reuses matches after text eviction without caching permissions, names or icons", async () => {
    const rows = Array.from({ length: 2054 }, (_, index) =>
      source("p" + index, para(index === 0 ? "Visible river" : "Other")),
    );
    mock(rows);
    const refs = () => getPageReferences("ws-large", "t", "river");
    expect((await refs()).unlinked.map(item => item.id)).toEqual(["p0"]);
    rows[0] = { ...rows[0], title: "New name", icon: "🌊" };
    query.mockClear();
    expect(await refs()).toEqual({
      linked: [], unlinked: [{ id: "p0", title: "New name", icon: "🌊" }],
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0].select).not.toHaveProperty("content");
    expect(await getPageReferences("ws-large", "t", "river", new Set(["p4"])))
      .toEqual({ linked: [], unlinked: [] });
    expect((await refs()).unlinked.map(item => item.id)).toEqual(["p0"]);
    expect((await getPageReferences("ws-large", "t", "renamed")).unlinked).toEqual([]);
    rows[0] = { ...source("p0", { type: "pageEmbed", attrs: { pageId: "t" } }), updatedAt: new Date(6111) };
    expect((await refs()).linked.map(item => item.id)).toEqual(["p0"]);
  });
});

it("cancels a pending desktop scan before loading another batch of bodies", async () => {
  const controller = new AbortController();
  const rows = Array.from({ length: 65 }, (_, i) => source("cancel-" + i, para("Notes")));
  query.mockResolvedValueOnce(rows).mockImplementationOnce(async () => {
    controller.abort();
    return rows.slice(0, 64);
  });
  await expect(getPageReferences("cancel", "target", "Notes", null, controller.signal))
    .rejects.toMatchObject({ name: "AbortError" });
  expect(query).toHaveBeenCalledTimes(2);
});
