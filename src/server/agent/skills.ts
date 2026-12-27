import { z } from "zod";
import { prisma } from "@/lib/db";
import { docToMarkdown } from "@/lib/blocks";
import { pageSearchText } from "@/lib/search";
import {
  SKILL_DESCRIPTION_LIMIT,
  SKILL_INSTRUCTION_LIMIT,
  type AgentSkill,
} from "@/lib/agent-skills";
import {
  type Actor,
  type Tx,
  type AgentRun,
  type Args,
  check,
  editable,
  json,
  str,
} from "./common";
import { tool } from "./catalog";
import { checkPage } from "./pages";
import type { Writer } from "./journal";
import { checkedFiles, type SkillFile } from "./skill-files";
import { documentOf, fromMarkdown } from "./documents";

const id = z.string().min(1).max(128);
const description = z.string().trim().max(SKILL_DESCRIPTION_LIMIT);
const key = { pageId: id, version: z.string().datetime() };
const patch = z
  .object({
    description,
    enabled: z.boolean(),
    automatic: z.boolean(),
    inEditor: z.boolean(),
  })
  .partial()
  .strict()
  .refine((p) => Object.keys(p).length > 0);
const change = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("create"),
      title: z
        .string()
        .trim()
        .min(1)
        .max(160)
        .refine((s) => !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(s))
        .optional(),
      description: description.optional(),
      markdown: z.string().max(SKILL_INSTRUCTION_LIMIT).optional(),
    })
    .strict(),
  z.object({ kind: z.literal("link"), pageId: id }).strict(),
  z.object({ kind: z.literal("unlink"), ...key }).strict(),
  z.object({ kind: z.literal("update"), ...key, patch }).strict(),
  z.object({ kind: z.literal("addFile"), ...key }).strict(),
  z
    .object({
      kind: z.literal("removeFile"),
      ...key,
      name: z.string().max(200),
    })
    .strict(),
]);
const stale =
  "This skill has changed. Reopen the page to see the latest version.";
const unavailable = "Choose an enabled skill in this workspace.";
const scope = ({ workspaceId, userId }: Actor) => ({ workspaceId, userId });
const available = ({ workspaceId }: Actor) => ({
  workspaceId,
  type: "PAGE" as const,
  deletedAt: null,
  isArchived: false,
});
const active = (actor: Actor) => ({ ...scope(actor), page: available(actor) });
const fileInfo = (files: SkillFile[]) =>
  files.map(({ name, text }) => ({ name, size: Buffer.byteLength(text) }));

/** Never serialize instructions or supporting file contents to the shell. */
export async function skillsFor(
  actor: Actor,
  tx: Tx = prisma,
): Promise<AgentSkill[]> {
  const rows = await tx.agentSkill.findMany({
    where: active(actor),
    orderBy: [{ updatedAt: "desc" }, { pageId: "asc" }],
    select: {
      pageId: true,
      description: true,
      enabled: true,
      automatic: true,
      inEditor: true,
      files: true,
      updatedAt: true,
      page: { select: { title: true, icon: true } },
    },
  });
  return rows.map(({ page, updatedAt, files, ...r }) => ({
    ...r,
    ...page,
    files: fileInfo(checkedFiles(files)),
    version: updatedAt.toISOString(),
  }));
}

export async function saveSkill(
  actor: Actor,
  value: unknown,
  uploads: SkillFile[] = [],
) {
  const parsed = change.safeParse(value);
  check(parsed.success, "Check the page, description and skill settings.");
  const input = parsed.data;
  const supplied = checkedFiles(uploads);
  check(
    !supplied.length || input.kind === "create" || input.kind === "addFile",
  );
  return prisma.$transaction(
    async (tx) => {
      const member = await tx.workspaceMember.findFirst({
        where: {
          ...scope(actor),
          role: "OWNER",
          workspace: {
            ownerId: actor.userId,
            aiProvider: { is: { provider: "codex", enabled: true } },
          },
        },
        select: { user: { select: { locale: true } } },
      });
      check(member, "Connect local Codex to use skills.");
      let pageId: string;
      if (input.kind === "create") {
        const last = await tx.page.findFirst({
          where: { workspaceId: actor.workspaceId, parentId: null },
          orderBy: { position: "desc" },
          select: { position: true },
        });
        const content = input.markdown?.trim()
          ? fromMarkdown(input.markdown)
          : documentOf([]);
        const title =
          input.title ??
          (member.user.locale.startsWith("zh") ? "新技能" : "New skill");
        const page = await tx.page.create({
          data: {
            workspaceId: actor.workspaceId,
            createdById: actor.userId,
            content: json(content),
            title,
            searchText: pageSearchText(title, content),
            position: (last?.position ?? 0) + 1000,
          },
          select: { id: true },
        });
        pageId = page.id;
      } else {
        pageId = input.pageId;
        check(
          await tx.page.findFirst({
            where: { ...available(actor), id: pageId },
            select: { id: true },
          }),
          "Choose an available, unarchived page.",
        );
      }
      const where = { ...scope(actor), pageId };
      const record = await tx.agentSkill.findFirst({
        where,
        select: { updatedAt: true, files: true },
      });
      if (input.kind === "link" || input.kind === "create") {
        check(!record, "This page is already in your skills library.");
        await tx.agentSkill.create({
          data: {
            ...where,
            description:
              input.kind === "create" ? (input.description ?? "") : "",
            ...(supplied.length ? { files: json(supplied) } : {}),
          },
        });
      } else {
        check(record?.updatedAt.toISOString() === input.version, stale);
        const match = { ...where, updatedAt: record.updatedAt };
        if (input.kind === "unlink") {
          // Disabling or removing the skill never trashes the source page.
          check(
            (await tx.agentSkill.deleteMany({ where: match })).count === 1,
            stale,
          );
        } else {
          const files = checkedFiles(record.files);
          if (input.kind === "removeFile")
            check(
              files.some((f) => f.name === input.name),
              stale,
            );
          if (input.kind === "addFile") check(supplied.length);
          const data =
            input.kind === "update"
              ? input.patch
              : {
                  files: json(
                    input.kind === "removeFile"
                      ? files.filter((f) => f.name !== input.name)
                      : checkedFiles([...files, ...supplied]),
                  ),
                };
          const updated = await tx.agentSkill.updateMany({
            where: match,
            data,
          });
          check(updated.count === 1, stale);
        }
      }
      return { pageId, skills: await skillsFor(actor, tx) };
    },
    { isolationLevel: "Serializable" },
  );
}

// Membership is an undoable change independent of the source page. User
// settings and supporting files never enter tool results or the change list.
export const markAsSkill: Writer = async ({ tx, run, record }, args) => {
  const pageId = str(args.pageId);
  const page = await editable(tx, run, pageId);
  check(
    page.type === "PAGE" && !page.isArchived,
    "Choose an available page, not a database.",
  );
  checkPage(run, page, true);
  const where = { ...scope(run), pageId };
  const existing = await tx.agentSkill.findFirst({
    where,
    select: { enabled: true },
  });
  const result = { pageId, title: page.title };
  if (existing)
    return {
      pageId,
      label: page.title,
      result: { ...result, alreadyInLibrary: true, enabled: existing.enabled },
    };
  const desc = description.safeParse(args.description ?? "");
  check(desc.success, "Use a description of up to 500 characters.");
  check(
    docToMarkdown(page.content).trim().length <= SKILL_INSTRUCTION_LIMIT,
    "Shorten the instructions to 18,000 characters.",
  );
  const created = await tx.agentSkill.create({
    data: { ...where, description: desc.data },
  });
  record("agentSkill", null, { ...created, id: pageId });
  return {
    pageId,
    label: page.title,
    result: {
      ...result,
      enabled: true,
      availableForMatching: !!created.description,
    },
  };
};

export const readSkillTool = tool(
  "read_skill",
  "Read the live instructions of one user-enabled skill from availableSkills. If needed, pass reference to read one named text example from the skill. Never execute files.",
  "read:pages",
  {
    pageId: { type: "string", maxLength: 128 },
    reference: { type: "string", maxLength: 200 },
  },
  ["pageId"],
);

// The list in the turn is an upper bound. An intervening disable, archive or
// setting change revokes access without adding any new skills mid-turn.
export async function readSkill(run: AgentRun, args: Args) {
  const pageId = str(args.pageId);
  const grant = run.skills?.get(pageId);
  check(grant, unavailable);
  const current = await prisma.agentSkill.findFirst({
    where: {
      ...active(run),
      pageId,
      enabled: true,
      updatedAt: grant.settings,
      ...(!grant.explicit ? { automatic: true } : {}),
    },
    select: {
      files: true,
      page: { select: { title: true, content: true, updatedAt: true } },
    },
  });
  check(
    current && current.page.updatedAt.getTime() === grant.page.getTime(),
    stale,
  );
  const title = current.page.title;
  const files = checkedFiles(current.files);
  if (args.reference !== undefined) {
    const file = files.find((f) => f.name === args.reference);
    check(file, "Choose a reference from the skill's files.");
    return { pageId, title, reference: file.name, text: file.text };
  }
  const instructions = docToMarkdown(current.page.content).trim();
  check(
    instructions,
    "Write instructions on the skill page before running it.",
  );
  check(
    instructions.length <= SKILL_INSTRUCTION_LIMIT,
    "Shorten this skill to 18,000 characters.",
  );
  return { pageId, title, instructions, files: fileInfo(files) };
}

export async function prepareSkills(
  run: AgentRun,
  explicit: unknown,
  workspace: boolean,
  included?:readonly string[],
) {
  if (explicit !== undefined)
    check(id.safeParse(explicit).success, unavailable);
  if (!workspace && explicit === undefined) return {};
  const chosen = typeof explicit === "string" ? explicit : undefined;
  const rows = await prisma.agentSkill.findMany({
    where: {
      ...active(run),
      enabled: true,
      ...(chosen
        ? { pageId: chosen }
        : included?.length?{pageId:{in:[...included]}}:{ automatic: true, description: { not: "" } }),
    },
    orderBy: [{ updatedAt: "desc" }, { pageId: "asc" }],
    take: 40,
    select: {
      pageId: true,
      description: true,
      updatedAt: true,
      page: { select: { title: true, updatedAt: true } },
    },
  });
  if (chosen) check(rows.length === 1, unavailable);
  if (!rows.length) return {};
  run.skills = new Map(
    rows.map((row) => [
      row.pageId,
      { settings: row.updatedAt, page: row.page.updatedAt, explicit: !!chosen||!!included?.includes(row.pageId) },
    ]),
  );
  if (chosen)
    return { selectedSkill: await readSkill(run, { pageId: chosen }) };
  return {
    availableSkills: rows.map(({ pageId, description, page }) => ({
      pageId,
      description,
      title: page.title.slice(0, 160),
    })),
  };
}
