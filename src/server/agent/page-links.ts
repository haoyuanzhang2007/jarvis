import { prisma } from "@/lib/db";
import type { RichNode } from "@/lib/blocks";
import { blockTargets, type PageTarget } from "../page-targets";
import { getLinkedReferences } from "../backlinks";
import { asObject, check, str, type AgentRun, type Args } from "./common";
import { blockKeys } from "./child-blocks";
import { resultWindow } from "./result-window";

async function destinations(run: AgentRun, content: unknown) {
  const nodes = asObject(content).content;
  if (!Array.isArray(nodes)) return [];
  const key = blockKeys(nodes as RichNode[], []);
  const targets: (PageTarget & { fromBlockId: string })[] = [];
  const ids = new Set<string>();
  nodes.forEach((node, index) => {
    const seen = new Set<string>();
    blockTargets(node, (target) => {
      const { pageId, blockId, via } = target;
      if (!/^[\w-]{1,128}$/.test(pageId)) return;
      const stamp = JSON.stringify([pageId, blockId, via]);
      if (seen.has(stamp)) return;
      seen.add(stamp);
      if (
        run.limit &&
        !run.limit.pages.has(pageId) &&
        !run.limit.databases.has(pageId)
      )
        return;
      targets.push({ ...target, fromBlockId: key(index) });
      ids.add(pageId);
    });
  });
  const pages = new Map<string, { id: string; title: string; type: string }>();
  const list = [...ids];
  for (let start = 0; start < list.length; start += 500) {
    const scoped = await prisma.page.findMany({
      where: {
        workspaceId: run.workspaceId,
        id: { in: list.slice(start, start + 500) },
        deletedAt: null,
      },
      select: { id: true, title: true, type: true },
    });
    for (const page of scoped) pages.set(page.id, page);
  }
  return targets.flatMap(({ pageId, via, fromBlockId, label, blockId }) => {
    const page = pages.get(pageId);
    return page
      ? [
          {
            id: page.id,
            title: page.title.slice(0, 500),
            type: page.type,
            via,
            fromBlockId,
            ...(label ? { label: label.slice(0, 140) } : {}),
            ...(blockId && blockId.length <= 512
              ? { targetBlockId: blockId }
              : {}),
          },
        ]
      : [];
  });
}

/** The article text stays literal for revise_passages. A small, separate
 * link map disambiguates repeated titles without flattening linked content
 * or pretending that the assistant has already read the destinations. */
export async function pageLinkHints(
  run: AgentRun,
  pageId: string,
  content: unknown,
) {
  const links = await destinations(run, content);
  if (!links.length) return null;
  let budget = 2250;
  const selected = [];
  for (const link of links.slice(0, 8)) {
    const short = {
      ...link,
      title: link.title.slice(0, 96),
      label: link.label?.slice(0, 52),
    };
    budget -= JSON.stringify(short).length + 1;
    if (budget < 0) break;
    selected.push(short);
  }
  return {
    linkedPages: selected,
    ...(selected.length < links.length
      ? {
          moreLinks: {
            tool: "get_page_links",
            pageId,
            offset: selected.length,
          },
        }
      : {}),
  };
}

export async function readPageLinks(run: AgentRun, name: string, args: Args) {
  const pageId = str(args.pageId);
  const incoming = name === "get_backlinks";
  check(
    !run.limit || (!incoming && run.limit.pages.has(pageId)),
    "Page outside selected sources.",
  );
  const page = await prisma.page.findFirst({
    where: { id: pageId, workspaceId: run.workspaceId, deletedAt: null },
    select: { id: true, title: true, content: !incoming },
  });
  check(page, "Page not found.");
  const offset = Number(args.offset ?? 0),
    size = Number(args.limit ?? 50);
  const links = incoming
    ? await getLinkedReferences(run.workspaceId, page.id)
    : await destinations(run, page.content);
  const { items, pagination } = resultWindow<(typeof links)[number]>(
    links.slice(offset, offset + size),
    args,
    links.length,
  );
  return {
    pageId: page.id,
    title: page.title,
    total: links.length,
    pages: items,
    ...pagination,
  };
}
