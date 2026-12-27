/**
 * Linked references (backlinks) — server-side assembly of the
 * `src/lib/backlinks.ts` engine.
 *
 * A page stores its body as a ProseMirror/TipTap `doc` (see `src/lib/blocks.ts`),
 * while the pure engine models a page as a list of `Block`s that may carry a
 * `pageLinkId` (the `@`-picker's page node) or an internal `href`. This module
 * is the adapter between the two: it loads the workspace's pages, folds their
 * stored documents into `LinkablePage`s, builds the reverse index and resolves
 * the incoming refs for one target into the `{ id, title, icon }` shape the
 * `Backlinks` panel renders.
 *
 * Data shape note: editor page links are stored as inline `mention` nodes
 * (`attrs: { id, label, type: "page" }`) and as `pageEmbed` block atoms
 * (`attrs.pageId`); the engine's `/page/<id>` href branch also matches internal
 * link *marks* written in that form. The app's canonical page route is
 * `/w/<slug>/<pageId>` (`src/lib/deep-links.ts`), so `href` targets in that
 * form are resolved here and fed to the engine as `pageLinkId`. A link mark
 * whose href is neither a page deep link nor an engine `/page/<id>` link
 * (external URLs, mailto, …) is ignored.
 */

import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { directPageTarget } from "./page-targets";
import { parseBlockDeepLink } from "@/lib/deep-links";
import {
  backlinkBlockText,
  extractPageLinks,
  titleMentionPattern,
  type Block,
} from "@/lib/backlinks";
import type { RichNode } from "@/lib/blocks";

/** A page as the "Linked references" panel renders it. */
export type LinkedReference = {
  id: string;
  title: string;
  icon: string | null;
};

/** The two reference sections the panel can show for one page. */
export type PageReferences = {
  /** Pages that link the target (via a page mention, embed or internal link). */
  linked: LinkedReference[];
  /** Pages that spell out the target's title as plain text without linking it. */
  unlinked: LinkedReference[];
};

/** Inline node types — the only nodes that can carry a mention or a link mark. */
const INLINE_TYPES = new Set(["text", "hardBreak", "mention", "inlineMath"]);

const isInline = (node: RichNode): boolean => INLINE_TYPES.has(node.type ?? "");

/** A link destination translated into one of the engine's link fields. */
type PageRef = { pageLinkId?: string; href?: string };

/**
 * Map a link mark's `href` to an engine field:
 * - a canonical `/w/<slug>/<pageId>` deep link → `pageLinkId` (the app's shape);
 * - an engine-shaped `/page/<id>` href → `href`, so the engine parses it;
 * - anything else (external, mailto, …) → `null`, ignored.
 */
function hrefRef(href: string): PageRef | null {
  const deep = parseBlockDeepLink(href);
  if (deep.ok) return { pageLinkId: deep.pageId };
  if (/(?:^|\/)page\/[^/?#\s]+/.test(href)) return { href };
  return null;
}

/** Walk a node's inline descendants, reporting each page mention / link once. */
function collectInlineRefs(node: RichNode, add: (ref: PageRef) => void): void {
  const target=directPageTarget(node);
  if(target)add({pageLinkId:target.pageId});
  for (const mark of node.marks ?? []) {
    if (mark.type !== "link") continue;
    const href = mark.attrs?.href;
    if (typeof href !== "string" || href === "") continue;
    const ref = hrefRef(href);
    if (ref) add(ref);
  }
  for (const child of node.content ?? []) {
    if (isInline(child)) collectInlineRefs(child, add);
  }
}

/**
 * Page references carried by one block's inline content, deduped per block
 * (the engine counts a target at most once per block). Only inline descendants
 * are walked, so nested textblocks are not attributed to their container twice.
 */
function inlinePageRefs(block: RichNode): PageRef[] {
  const refs: PageRef[] = [];
  const seen = new Set<string>();
  const add = (ref: PageRef) => {
    const key = ref.pageLinkId ?? ref.href ?? "";
    if (!key || seen.has(key)) return;
    seen.add(key);
    refs.push(ref);
  };
  for (const child of block.content ?? []) {
    if (isInline(child)) collectInlineRefs(child, add);
  }
  return refs;
}

/** Plain text of a block (including nested content), for the engine's text side. */
function blockText(node: RichNode): string {
  const parts: string[] = [];
  const visit = (current: RichNode) => {
    if (typeof current.text === "string") parts.push(current.text);
    if (
      current.type === "mention" &&
      typeof current.attrs?.label === "string"
    ) {
      parts.push(current.attrs.label);
    }
    for (const child of current.content ?? []) visit(child);
  };
  visit(node);
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

/**
 * Adapt a stored ProseMirror document to the engine's `Block` forest.
 *
 * Each block-level node becomes a `Block`; its page references are attached as
 * synthetic `pageLink` children (one per distinct target, so a paragraph can
 * mention several pages) and nested block nodes are converted recursively.
 * `pageEmbed` atoms carry their target on the block itself. A `null`/malformed
 * document yields no blocks.
 */
export function docToBlocks(doc: unknown): Block[] {
  const root = doc as RichNode | null;
  if (!root || !Array.isArray(root.content)) return [];
  let seq = 0;

  const convert = (node: RichNode): Block => {
    const id = `b${seq++}`;
    const block: Block = { id, type: node.type ?? "node" };
    const text = blockText(node);
    if (text) block.text = text;

    const children: Block[] = [];
    inlinePageRefs(node).forEach((ref, index) => {
      const refBlock: Block = { id: `${id}::${index}`, type: "pageLink" };
      if (ref.pageLinkId) refBlock.pageLinkId = ref.pageLinkId;
      if (ref.href) refBlock.href = ref.href;
      children.push(refBlock);
    });

    const target=directPageTarget(node);
    if(target)block.pageLinkId=target.pageId;

    for (const child of node.content ?? []) {
      if (!isInline(child)) children.push(convert(child));
    }
    if (children.length > 0) block.children = children;
    return block;
  };

  return root.content.filter((node) => !isInline(node)).map(convert);
}

// Keep projections only. A large chart, pasted file or document should not
// live in the Node process for the lifetime of an unrelated workspace.
type Projection = {
  targets: Set<string>;
  paragraphs: string[];
};
type Entry = Projection & { revision: number; cost: number };

const projections = new Map<string, Entry>();
const maxUnits = 8 * 1024 * 1024;
let units = 0;

function remember(key: string, revision: number, content: unknown): Entry {
  const blocks = docToBlocks(content);
  const targets = new Set(
    extractPageLinks("", blocks).links.map((link) => link.targetPageId),
  );
  // Each top-level block already contains its descendants separated by a
  // space, preserving the word boundaries used by unlinkedMentions.
  const paragraphs = blocks.map(backlinkBlockText).filter(Boolean);
  let cost = key.length + 256;
  for (const text of paragraphs) cost += text.length + 32;
  for (const target of targets) cost += target.length + 64;
  const entry = { revision, cost, targets, paragraphs };
  const previous = projections.get(key);
  if (previous) {
    units -= previous.cost;
    projections.delete(key);
  }
  if (cost > maxUnits / 4 || revision >= Date.now() - 1000) return entry;
  projections.set(key, entry);
  units += cost;
  while (projections.size > 2048 || units > maxUnits) {
    const oldest = projections.keys().next().value;
    if (oldest === undefined) break;
    units -= projections.get(oldest)!.cost;
    projections.delete(oldest);
  }
  return entry;
}

// When a library outgrows the text cache, alternating between two pages
// used to re-read hundreds of documents on every visit. Keep only the
// relation computed from a particular source revision and target, separate
// from the (always freshly checked) display data and viewer permissions.
type Relation = keyof PageReferences | null;
type Relations = Map<string, { revision: number; relation: Relation }>;
const recent = new Map<string, Relations>();
const maxTargets = 8;
const maxSources = 4096;

export async function getLinkedReferences(
  workspaceId: string,
  pageId: string,
  visiblePageIds: ReadonlySet<string> | null = null,
): Promise<LinkedReference[]> {
  return (await getPageReferences(workspaceId, pageId, "", visiblePageIds)).linked;
}

export async function getPageReferences(
  workspaceId: string,
  pageId: string,
  title: string,
  visiblePageIds: ReadonlySet<string> | null = null,
  signal?: AbortSignal,
): Promise<PageReferences> {
  signal?.throwIfAborted();
  const result: PageReferences = { linked: [], unlinked: [] };
  if (visiblePageIds?.size === 0) return result;
  // Re-query allowed ids on every navigation, including cache hits. A guest
  // can only contribute to or consume an entry for a currently readable id.
  const scope = {
    workspaceId,
    deletedAt: null,
    NOT: { id: pageId },
    content: { not: Prisma.DbNull },
  };
  const fields = {
    id: true,
    title: true,
    icon: true,
    updatedAt: true,
  } as const;
  const sources = await prisma.page.findMany({
    where: {
      ...scope,
      ...(visiblePageIds ? { id: { in: [...visiblePageIds] } } : {}),
    },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    select: fields,
  });
  signal?.throwIfAborted();
  const target = title.trim();
  const pattern = target ? titleMentionPattern(target) : null;
  const key = createHash("sha256").update(JSON.stringify([workspaceId, pageId, target])).digest("hex");
  const prior = recent.get(key);
  const matches: Relations = new Map();
  const missing: string[] = [];
  const cutoff = Date.now() - 1000;
  function add(row: LinkedReference, revision: number, relation: Relation) {
    const { id, title, icon } = row;
    if (relation) result[relation].push({ id, title, icon });
    if (revision < cutoff && matches.size < maxSources) matches.set(id, { revision, relation });
  }
  function classify(row: LinkedReference, entry: Entry) {
    const relation = entry.targets.has(pageId) ? "linked" :
      pattern && entry.paragraphs.some(text => pattern.test(text)) ? "unlinked" : null;
    add(row, entry.revision, relation);
  }
  for (const row of sources) {
    const revision = row.updatedAt.getTime();
    const hit = prior?.get(row.id);
    if (hit?.revision === revision && revision < cutoff) {
      add(row, revision, hit.relation);
      continue;
    }
    const sourceKey = workspaceId + "\u0000" + row.id;
    const cached = projections.get(sourceKey);
    if (!cached || cached.revision !== revision) {
      missing.push(row.id);
      continue;
    }
    projections.delete(sourceKey);
    projections.set(sourceKey, cached);
    classify(row, cached);
  }
  for (let start = 0; start < missing.length; start += 64) {
    signal?.throwIfAborted();
    // The id list is a subset of the scoped rows above, even for a guest.
    const batch = await prisma.page.findMany({
      where: { ...scope, id: { in: missing.slice(start, start + 64) } },
      select: { ...fields, content: true },
    });
    signal?.throwIfAborted();
    for (const row of batch) {
      const sourceKey = workspaceId + "\u0000" + row.id;
      classify(row, remember(sourceKey, row.updatedAt.getTime(), row.content));
    }
  }
  recent.delete(key);
  if (matches.size) recent.set(key, matches);
  if (recent.size > maxTargets) recent.delete(recent.keys().next().value!);
  const byId = (a: LinkedReference, b: LinkedReference) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  result.linked.sort(byId);
  result.unlinked.sort(byId);
  return result;
}
