import { describe, expect, it } from "vitest";
import type { AgentRun } from "./common";
import { recordRead } from "./read-log";
const run = () =>
  ({
    files: [
      { name: "Report.zip", handle: "ticket", path: "/private/Report.zip" },
    ],
  }) as unknown as AgentRun;

describe("user-visible source log", () => {
  it("merges pagination and repeats without copying private details or unverified tool arguments", () => {
    const chat = run();
    recordRead(
      chat,
      "read_page",
      { pageId: "unverified" },
      { id: "actual", title: "Notes", content: "secret" },
    );
    recordRead(
      chat,
      "get_page",
      {},
      { id: "actual", title: "Notes", content: "secret" },
    );
    recordRead(
      chat,
      "read_local_file",
      { fileId: "1" },
      { name: "private/a.txt", text: "secret" },
    );
    recordRead(
      chat,
      "read_local_file",
      { fileId: "1", offset: 999 },
      { name: "b.txt", text: "secret" },
    );
    recordRead(
      chat,
      "get_database_schema",
      {},
      {
        database: { id: "db", title: "Plan" },
        properties: [{ title: "secret" }],
      },
    );
    recordRead(
      chat,
      "query_database_view",
      {},
      {
        viewId: "vv",
        databaseId: "db",
        title: "Map",
        pins: [{ title: "secret" }],
      },
    );
    recordRead(
      chat,
      "search_pages",
      { query: "secret" },
      { pages: [{ title: "secret" }] },
    );
    expect(chat.reads).toEqual([
      { name: "read_page", pageId: "actual", title: "Notes" },
      { name: "read_local_file", title: "Report.zip" },
      { name: "get_database_schema", pageId: "db", title: "Plan" },
      { name: "query_database_view", pageId: "db", viewId: "vv", title: "Map" },
      { name: "search_pages" },
    ]);
  });
  it("retains distinct pages, not raw skill files or invalid links", () => {
    const chat = run();
    recordRead(
      chat,
      "read_skill",
      { reference: "private.md" },
      { pageId: "a", title: "Style", text: "secret" },
    );
    recordRead(
      chat,
      "read_skill",
      {},
      { pageId: "b", title: "Style", instructions: "secret" },
    );
    recordRead(chat, "read_page", {}, { id: "../trash", title: "ignored" });
    expect(chat.reads).toEqual([
      { name: "read_skill", pageId: "a", title: "Style" },
      { name: "read_skill", pageId: "b", title: "Style" },
      { name: "read_page" },
    ]);
  });
});
