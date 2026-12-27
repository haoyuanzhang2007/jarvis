import { expect, it, vi } from "vitest";
const db = vi.hoisted(() => ({ findMany: vi.fn(), findFirst: vi.fn() }));
vi.mock("@/lib/db", () => ({
  prisma: {
    pageVersion: { findMany: db.findMany },
    agentChange: { findFirst: db.findFirst },
  },
}));
import {
  agentCreation,
  agentEditor,
  isBookmark,
  latestEdit,
} from "./page-attribution";

const source = {
  id: "edit",
  createdById: "lin",
  summary: null,
  origin: { kind: "agent", name: "Lecture coach", messageId: "msg" },
};
const marker = { ...source, id: "snapshot", origin: { kind: "bookmark" } };

it("ignores a named snapshot and uses the preceding operation, without reading the page body", async () => {
  db.findMany.mockResolvedValueOnce([source]);
  expect(agentEditor(await latestEdit("page", [marker]))).toBe("Lecture coach");
  const query = db.findMany.mock.calls[0][0];
  expect(query.where.pageId).toBe("page");
  expect(query.cursor.id).toBe("snapshot");
  expect(query.select).not.toHaveProperty("content");
  expect(isBookmark({ origin: null, summary: "Named snapshot “today”" })).toBe(
    true,
  );
  expect(await latestEdit("page", [marker, source])).toEqual(source);
  expect(db.findMany).toHaveBeenCalledTimes(1);
});
it("uses the AI author's recorded name and does not credit agents for undo or personal edits", () => {
  expect(agentEditor({ origin: null, summary: "Before Latent AI edit" })).toBe("Jarvis");
  expect(agentEditor({ origin: { kind: "agent", name: "Latent AI" }, summary: null })).toBe("Jarvis");
  expect(agentEditor({ origin: null, summary: "Before Jarvis edit" })).toBe(
    "Jarvis",
  );
  expect(
    agentEditor({ origin: { kind: "undo" }, summary: "Before Jarvis edit" }),
  ).toBeUndefined();
  expect(
    agentEditor({ origin: { kind: "person", name: "test" }, summary: null }),
  ).toBeUndefined();
});
it("requires a workspace-scoped creation receipt in the owner's thread", async () => {
  db.findFirst.mockResolvedValueOnce({
    message: { threadId: "t", thread: { agent: { name: "Course helper" } } },
  });
  expect(await agentCreation("p", "w", "u")).toEqual({
    name: "Course helper",
    threadId: "t",
  });
  expect(db.findFirst.mock.calls[0][0].where).toEqual({
    pageId: "p",
    tool: "create_page",
    message: {
      role: "assistant",
      userId: null,
      thread: { workspaceId: "w", createdById: "u" },
    },
  });
  db.findFirst.mockResolvedValueOnce(null);
  expect(await agentCreation("missing", "w", "u")).toBeNull();
});
