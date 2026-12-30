import { beforeAll, afterAll, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { embeddedDatabase } from "../testing/embedded";
import { getWorkspaceShellDatasets } from "../workspace-shell";
import { getUnreadNotificationCount } from "./notifications";
import { localOwnerShell } from "./local-shell";

const ctx = vi.hoisted(() => ({ db: null as PrismaClient | null }));
vi.mock("@/lib/db", () => ({
  get prisma() {
    if (!ctx.db) throw Error("No test database");
    return ctx.db;
  },
}));
vi.mock("@/lib/local-mode", () => ({ localMode: () => true }));
const actor = { workspaceId: "ws", userId: "owner" };
let instance: Awaited<ReturnType<typeof embeddedDatabase>>;
beforeAll(async () => {
  instance = await embeddedDatabase();
  const db = (ctx.db = instance.client);
  await db.user.createMany({
    data: ["owner", "other"].map((id) => ({
      id,
      name: id,
      email: id + "@example.invalid",
      passwordHash: "!",
    })),
  });
  await db.workspace.createMany({
    data: ["ws", "foreign", "empty", "demoted"].map((id) => ({
      id,
      name: id,
      slug: id,
      ownerId: id === "foreign" ? "other" : "owner",
    })),
  });
  await db.workspaceMember.create({
    data: { workspaceId: "demoted", userId: "owner", role: "GUEST" },
  });
  await db.teamspace.create({
    data: { workspaceId: "ws", name: "Team", icon: "✨" },
  });
  await db.project.create({
    data: {
      workspaceId: "ws",
      name: "Project 1",
      description: "private body",
      milestones: {
        create: {
          name: "private milestone",
          description: "not for the sidebar",
        },
      },
    },
  });
  await db.project.create({
    data: { workspaceId: "ws", name: "Project 2", position: 1 },
  });
  await db.project.create({
    data: { workspaceId: "foreign", name: "private project" },
  });
  await db.ticket.createMany({
    data: ["todo", "started", "done", "cancelled", "todo"].map((status, i) => ({
      workspaceId: "ws",
      number: i + 1,
      key: "T" + i,
      title: "Test",
      reporterId: "owner",
      status,
      archived: i === 4,
    })),
  });
  await db.notification.createMany({
    data: ["ws", "ws", "foreign", "ws", "ws"].map((workspaceId, i) => ({
      type: "mention",
      userId: i === 1 ? "other" : "owner",
      payload: { workspaceId },
      read: i === 3,
      archivedAt: i === 4 ? new Date() : null,
    })),
  });
  await db.calendarFeed.create({
    data: {
      id: "feed",
      workspaceId: "ws",
      name: "Calendar",
      icsUrl: "https://example.invalid/private-feed",
    },
  });
  const now = Date.now();
  await db.calendarEvent.createMany({
    data: Array.from({ length: 32 }, (_, i) => ({
      workspaceId: "ws",
      feedId: i % 2 ? "feed" : null,
      uid: "u" + i,
      title: "event" + i,
      allDay: i % 2 === 0,
      start: new Date(now + (i - 1) * 86400000),
      end: i % 2 ? new Date(now + (i - 1) * 86400000 + 7300000) : null,
    })),
  });
  await db.chatThread.createMany({
    data: Array.from({ length: 144 }, (_, i) => ({
      id: "t" + i,
      workspaceId: "ws",
      createdById: i === 143 ? "other" : "owner",
      title: "Title " + i,
      updatedAt: new Date(now + i * 1063),
    })),
  });
  await db.chatPin.createMany({
    data: ["t1", "t10", "t141", "t142"].map((threadId, i) => ({
      threadId,
      userId: "owner",
      createdAt: new Date(now + 100 - i),
    })),
  });
  await db.chatMarker.createMany({
    data: [
      { threadId: "t142", userId: "owner", archivedAt: new Date() },
      { threadId: "t141", userId: "owner", unread: true },
      { threadId: "t1", userId: "other", archivedAt: new Date() },
    ],
  });
}, 45000);
afterAll(async () => {
  await instance?.close();
});
it.each(["empty", "ws"])(
  "matches the previous scoped queries for %s",
  async (workspaceId) => {
    const before = await getWorkspaceShellDatasets({
      workspaceId,
      role: "OWNER",
      visibleTeamspaceIds: null,
      viewerId: actor.userId,
    });
    const unreadCount = await getUnreadNotificationCount(
      actor.userId,
      workspaceId,
    );
    const result = await localOwnerShell({ ...actor, workspaceId });
    expect(result).toEqual({ shell: before, unreadCount });
    expect(JSON.stringify(result)).not.toContain("private");
    if (workspaceId === "ws") {
      expect(result?.unreadCount).toBe(1);
      expect(result?.shell.chatThreads.length).toBe(103);
      expect(result?.shell.meetingEvents.length).toBe(25);
      expect(result?.shell.openTickets).toBe(2);
    }
  },
  20000,
);
it.each(["demoted", "foreign", "missing"])(
  "does not expose the owner shell for %s",
  async (workspaceId) => {
    expect(await localOwnerShell({ ...actor, workspaceId })).toBeNull();
  },
);
