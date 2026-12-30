"use server";

import { supportsDesktopServices } from "@/lib/desktop-host";
import type { Prisma } from "@prisma/client";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { currentActorUserId } from "@/lib/actor-context";
import { prisma } from "@/lib/db";
import { isLocale } from "@/lib/i18n";
import { guideSteps, validGuideName } from "@/lib/local-guide";
import { localGuidePage } from "@/lib/local-guide-page";
import { localMode, localRequest } from "@/lib/local-mode";

const step = z.enum(guideSteps).nullable();
const profile = z.object({
  name: z.string().refine(validGuideName),
  workspace: z.string().refine(validGuideName),
  locale: z.string().refine(isLocale),
});
const request = z.object({
  workspaceId: z.string().min(1).max(128),
  from: step,
  to: step,
  settings: z.object({ before: profile, after: profile }).optional(),
});
type Change = z.input<typeof request>;
const stale = new Error("Guide is out of date");

/**
 * Only the local owner can advance their original workspace. Replaying from
 * Help can edit preferences but must never register another first launch.
 */
export async function saveLocalGuideAction(input: Change) {
  if (!localMode() || currentActorUserId() || !localRequest(await headers()))
    return { error: "unavailable" } as const;
  const user = await getCurrentUser();
  if (!user) return { error: "unavailable" } as const;
  const parsed = request.safeParse(input);
  if (!parsed.success) return { error: "invalid" } as const;
  const { workspaceId, from, to, settings } = parsed.data;
  if (
    (to && (!from || Math.abs(guideSteps.indexOf(to) - guideSteps.indexOf(from)) !== 1)) ||
    (settings && from && (from !== "profile" || to !== "editor")) ||
    (!settings && !from)
  )
    return { error: "invalid" } as const;
  try {
    await prisma.$transaction(async (tx) => {
      // Compare the step and original names so a stale window cannot undo
      // another window's setup. Both changes commit or neither does.
      const workspace = await tx.workspace.updateMany({
        where: {
          id: workspaceId,
          ownerId: user.id,
          localGuideStep: from,
          members: { some: { userId: user.id, role: "OWNER" } },
          ...(settings && { name: settings.before.workspace }),
        },
        data: {
          localGuideStep: to,
          ...(settings && { name: settings.after.workspace.trim() }),
        },
      });
      if (!workspace.count) throw stale;
      if (settings) {
        const { before, after } = settings;
        const saved = await tx.user.updateMany({
          where: { id: user.id, name: before.name, locale: before.locale },
          data: { name: after.name.trim(), locale: after.locale },
        });
        if (!saved.count) throw stale;

        // The startup note and workspace were created in the same transaction.
        // Translate only that exact pristine note during the initial setup.
        // Never translate a renamed/edited copy or a note on manual replay.
        if (from === "profile" && (before.locale === "zh") !== (after.locale === "zh")) {
          const origin = await tx.workspace.findUniqueOrThrow({
            where: { id: workspaceId },
            select: { createdAt: true },
          });
          const seed = localGuidePage(before.locale);
          const next = localGuidePage(after.locale);
          await tx.page.updateMany({
            where: {
              workspaceId,
              createdById: user.id,
              createdAt: origin.createdAt,
              title: seed.title,
              icon: "👋",
              parentId: null,
              deletedAt: null,
              isArchived: false,
              locked: false,
              // Only translate untouched starter notes, including versions
              // from before stable block ids or OneDrive setup.
              OR: [
                seed,
                localGuidePage(before.locale, true),
                ...(supportsDesktopServices() ? [localGuidePage(before.locale, "beforeSync")] : []),
              ].map(({ content }) => ({
                content: { equals: content as unknown as Prisma.InputJsonValue },
              })),
            },
            data: {
              title: next.title,
              searchText: next.searchText,
              content: next.content as unknown as Prisma.InputJsonValue,
            },
          });
        }
      }
    });
  } catch (error) {
    return { error: error === stale ? "stale" : "save" } as const;
  }
  if (settings) revalidatePath("/", "layout");
  else if (!to) revalidatePath("/w", "layout");
  return { ok: true } as const;
}
