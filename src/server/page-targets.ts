import type { RichNode } from "@/lib/blocks";
import { parseBlockDeepLink } from "@/lib/deep-links";
import { readLiveChart } from "@/lib/visuals/live-chart";

export type PageTarget = {
  pageId: string;
  blockId?: string;
  via: string;
  label?: string;
};
const nonempty = (v: unknown) =>
  typeof v === "string" && v.trim() ? v : undefined;

/** Explicit references only. Never resolve a label by guessing a title or
 * interpreting arbitrary source code, model text or a URL as an action. */
export function directPageTarget(node: RichNode): PageTarget | undefined {
  const attrs = node.attrs ?? {};
  if (node.type === "mention") {
    if ((attrs.type ?? "page") === "page" && nonempty(attrs.id))
      return {
        pageId: attrs.id as string,
        via: "mention",
        label: nonempty(attrs.label),
      };
    if (attrs.type === "block" && nonempty(attrs.pageId))
      return {
        pageId: attrs.pageId as string,
        blockId: nonempty(attrs.id),
        via: "block",
        label: nonempty(attrs.label),
      };
  }
  if (node.type === "pageEmbed" && nonempty(attrs.pageId))
    return { pageId: attrs.pageId as string, via: "embed" };
  if (node.type === "linkedDatabase" && nonempty(attrs.databasePageId))
    return { pageId: attrs.databasePageId as string, via: "database" };
  if (node.type === "syncedBlock" && nonempty(attrs.sourcePageId))
    return {
      pageId: attrs.sourcePageId as string,
      blockId: nonempty(attrs.sourceBlockId),
      via: "synced",
    };
  if (node.type === "interactiveVisual" && attrs.kind === "database") {
    const config = readLiveChart(attrs.source);
    if (config) return { pageId: config.databaseId, via: "chart" };
  }
}

export function linkTarget(href: unknown): PageTarget | undefined {
  if (typeof href !== "string" || !href) return;
  const parsed = parseBlockDeepLink(href);
  if (parsed.ok)
    return { pageId: parsed.pageId, blockId: parsed.blockId, via: "link" };
  const legacy = href.match(/(?:^|\/)page\/([^/?#\s]+)/)?.[1];
  if (legacy)
    try {
      return { pageId: decodeURIComponent(legacy), via: "link" };
    } catch {}
}

export function blockTargets(
  block: RichNode,
  add: (target: PageTarget) => void,
) {
  function visit(node: RichNode) {
    if (!node || typeof node !== "object") return;
    const direct = directPageTarget(node);
    if (direct) add(direct);
    if (Array.isArray(node.marks))
      for (const mark of node.marks) {
        if (mark?.type !== "link") continue;
        const target = linkTarget(mark.attrs?.href);
        if (target) add({ ...target, label: nonempty(node.text) });
      }
    if (Array.isArray(node.content)) node.content.forEach(visit);
  }
  visit(block);
}
