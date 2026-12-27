import { z } from "zod";
import { prisma } from "@/lib/db";
import { docToMarkdown } from "@/lib/blocks";
import { pageSearchText } from "@/lib/search";
import {
  ACCESSORIES,
  DEFAULT_PROFILE,
  assistantDisplayName,
  INSTRUCTION_KINDS,
  instructionExample,
  type AgentProfile,
} from "@/lib/agent-profile";
import { check, json, type Actor, type Tx } from "./common";
import { fromMarkdown } from "./documents";

const name = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .refine((s) => !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(s));
const input = z
  .object({
    name,
    accessory: z.enum(ACCESSORIES),
    version: z.string().datetime().nullable(),
    meetingInstructions: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("keep") }).strict(),
      z.object({ kind: z.literal("link"), pageId: z.string().min(1).max(128) }).strict(),
      z.object({ kind: z.literal("remove") }).strict(),
    ]).optional(),
    instructions: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("keep") }).strict(),
      z
        .object({ kind: z.literal("link"), pageId: z.string().min(1).max(128) })
        .strict(),
      z
        .object({
          kind: z.literal("create"),
          template: z.enum(INSTRUCTION_KINDS),
        })
        .strict(),
      z.object({ kind: z.literal("remove") }).strict(),
    ]),
  })
  .strict();
export type ProfileInput = z.input<typeof input>;
const key = ({ workspaceId, userId }: Actor) => ({ workspaceId, userId });
const available = ({ workspaceId }: Actor) => ({
  workspaceId,
  type: "PAGE" as const,
  deletedAt: null,
  isArchived: false,
});
const select = { id: true, title: true, icon: true };

async function read(tx: Tx, actor: Actor) {
  return tx.agentProfile.findUnique({
    where: { workspaceId_userId: key(actor) },
    select: {
      instructionPageId: true,
      meetingPageId: true,
      name: true,
      accessory: true,
      updatedAt: true,
    },
  });
}

export async function profileFor(
  actor: Actor,
  tx: Tx = prisma,
): Promise<AgentProfile> {
  const preferences = await read(tx, actor);
  if (!preferences) return DEFAULT_PROFILE;
  const ids = [preferences.instructionPageId, preferences.meetingPageId].filter((id): id is string => !!id);
  const documents = ids.length ? await tx.page.findMany({
    where: { ...available(actor), id: { in: ids } }, select,
  }) : [];
  return {
    instructions: documents.find(page => page.id === preferences.instructionPageId) ?? null,
    meetingInstructions: documents.find(page => page.id === preferences.meetingPageId) ?? null,
    version: preferences.updatedAt.toISOString(),
    name: assistantDisplayName(name.safeParse(preferences.name).data),
    accessory:
      z.enum(ACCESSORIES).safeParse(preferences.accessory).data ?? "none",
  };
}

/** Load the live document, not a copy. Archived pages and pages in another
 * workspace never become preferences, even when a stale id is still stored. */
export async function profileContext(actor: Actor) {
  const saved = await read(prisma, actor);
  if (!saved) return;
  const assistantName = assistantDisplayName(name.safeParse(saved.name).data);
  const page =
    saved.instructionPageId &&
    (await prisma.page.findFirst({
      where: { ...available(actor), id: saved.instructionPageId },
      select: { id: true, title: true, content: true },
    }));
  if (!page) return { assistantName };
  const body = docToMarkdown(page.content).trim();
  const limit = 8000;
  const text = body.slice(0, limit).replace(/[\ud800-\udbff]$/, "");
  return {
    assistantName,
    preferences: {
      id: page.id,
      title: page.title,
      text,
      truncated: body.length > limit,
    },
  };
}

/** A summary may read only the current owner's explicitly linked document.
 * If the preference changed in another window, never silently substitute it. */
export async function meetingPreferences(actor: Actor, pageId: string): Promise<string | null> {
  const saved = await prisma.agentProfile.findFirst({
    where: {
      ...key(actor), meetingPageId: pageId,
      member: { role: "OWNER", workspace: { ownerId: actor.userId } },
      meetingPage: { is: { ...available(actor), id: pageId } },
    },
    select: { meetingPage: { select: { content: true } } },
  });
  if (!saved?.meetingPage) return null;
  return docToMarkdown(saved.meetingPage.content).trim().slice(0, 8000).replace(/[\ud800-\udbff]$/, "");
}

export async function saveProfile(actor: Actor, value: unknown) {
  const parsed = input.safeParse(value);
  check(parsed.success, "Check the assistant name and instruction page.");
  const { name, accessory, instructions, meetingInstructions, version } = parsed.data;
  const stale =
    "Agent settings changed in another window. Reopen personalization to review them.";
  return prisma.$transaction(
    async (tx) => {
      const member = await tx.workspaceMember.findFirst({
        where: {
          ...key(actor),
          role: "OWNER",
          workspace: {
            ownerId: actor.userId,
            aiProvider: { is: { provider: "codex", enabled: true } },
          },
        },
        select: { user: { select: { locale: true } } },
      });
      check(
        member,
        "Connect local Codex in this workspace to personalize your agent.",
      );
      const before = await read(tx, actor);
      check((before?.updatedAt.toISOString() ?? null) === version, stale);
      let instructionPageId = before?.instructionPageId ?? null;
      if (instructions.kind === "link") {
        const existing = await tx.page.findFirst({
          where: { ...available(actor), id: instructions.pageId },
          select,
        });
        check(existing, "Choose an available page in this workspace.");
        instructionPageId = existing.id;
      } else if (instructions.kind === "create") {
        const example = instructionExample(
          instructions.template,
          member.user.locale.startsWith("zh"),
        );
        const last = await tx.page.findFirst({
          where: { workspaceId: actor.workspaceId, parentId: null },
          select: { position: true },
          orderBy: { position: "desc" },
        });
        const content = fromMarkdown(example.markdown);
        const page = await tx.page.create({
          data: {
            workspaceId: actor.workspaceId,
            createdById: actor.userId,
            title: example.title,
            content: json(content),
            position: (last?.position ?? 0) + 1000,
            searchText: pageSearchText(example.title, content),
          },
          select,
        });
        instructionPageId = page.id;
      } else if (instructions.kind === "remove") instructionPageId = null;

      let meetingPageId = before?.meetingPageId ?? null;
      if (meetingInstructions?.kind === "link") {
        const page = await tx.page.findFirst({
          where: { ...available(actor), id: meetingInstructions.pageId },
          select: { id: true },
        });
        check(page, "Choose an available meeting instruction page.");
        meetingPageId = page.id;
      } else if (meetingInstructions?.kind === "remove") meetingPageId = null;
      const data = { name, accessory, instructionPageId, meetingPageId };
      const reset =
        !instructionPageId && !meetingPageId &&
        name === DEFAULT_PROFILE.name &&
        accessory === "none";
      if (before) {
        const where = { ...key(actor), updatedAt: before.updatedAt };
        const result = reset
          ? await tx.agentProfile.deleteMany({ where })
          : await tx.agentProfile.updateMany({ where, data });
        check(result.count === 1, stale);
      } else if (!reset) {
        await tx.agentProfile.create({ data: { ...key(actor), ...data } });
      }
      return profileFor(actor, tx);
    },
    { isolationLevel: "Serializable" },
  );
}
