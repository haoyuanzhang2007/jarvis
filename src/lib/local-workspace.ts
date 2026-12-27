import type { Prisma } from "@prisma/client";
import { uniqueWorkspaceSlug } from "@/server/unique";
import { prisma } from "./db";
import { defaultLocalNames, initialLocale } from "./local-guide";
import { localGuidePage } from "./local-guide-page";

// Never adopt an existing account by creation order, email or workspace slug.
const ownerId = "latentlocalowner";
let ready: Promise<string> | undefined;

async function initialize(language: string | null): Promise<string> {
  const owner = { where: { id: ownerId }, select: { id: true } };
  if (await prisma.user.findUnique(owner)) return ownerId;

  const locale = initialLocale(language);
  const names = defaultLocalNames(locale);
  const guide = localGuidePage(locale);
  const slug = await uniqueWorkspaceSlug("personal");
  try {
    await prisma.$transaction(async (tx) => {
      await tx.user.create({
        data: {
          id: ownerId,
          name: names.name,
          locale,
          email: "owner@jarvis.invalid",
          passwordHash: "!",
        },
      });
      await tx.workspace.create({
        data: {
          name: names.workspace,
          localGuideStep: "profile",
          slug,
          ownerId,
          members: { create: { userId: ownerId, role: "OWNER" } },
          pages: {
            create: {
              title: guide.title,
              searchText: guide.searchText,
              icon: "👋",
              createdById: ownerId,
              content: guide.content as unknown as Prisma.InputJsonValue,
            },
          },
        },
      });
    });
  } catch (error) {
    // A concurrent first request may have committed the whole transaction.
    if (!(await prisma.user.findUnique(owner))) throw error;
  }
  return ownerId;
}

export function localOwnerId(language: string | null = null): Promise<string> {
  return ready ??= initialize(language).catch((error) => {
    ready = undefined;
    throw error;
  });
}
