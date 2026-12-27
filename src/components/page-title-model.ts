/**
 * DOM-free header model for the page title: breadcrumb fitting,
 * cover encoding/decoding and the last-edited adapter.
 *
 * Extracted from ./page-title; the public import path stays stable through that
 * module's re-export.
 */
"use client";

import { type PageEditedInfo } from "@/server/actions/page-menu";
import { type TopbarMember } from "@/components/topbar/avatar-stack";
import {
  describeLastEdited,
  lastEditor,
  resolveDisplayName,
  type EditEvent,
} from "@/lib/last-edited";
import type { BreadcrumbItem } from "@/lib/breadcrumb";
import type { TextBlock } from "@/lib/text-stats";
import { estimateTextWidth } from "@/lib/text-measure";

/**
 * Stored ProseMirror/RichNode JSON (`{ type: "doc", content: [...] }`) → the
 * minimal block tree `computeStats` walks. Unknown nodes are skipped rather
 * than coerced, so a malformed document only loses stats, never a render.
 */
export function mapTextBlocks(nodes: unknown): TextBlock[] {
  if (!Array.isArray(nodes)) return [];
  const blocks: TextBlock[] = [];
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    const { type, text, content } = node as {
      type?: unknown;
      text?: unknown;
      content?: unknown;
    };
    if (typeof type !== "string") continue;
    const children = mapTextBlocks(content);
    blocks.push({
      type,
      ...(typeof text === "string" ? { text } : {}),
      ...(children.length > 0 ? { children } : {}),
    });
  }
  return blocks;
}

export function collectTextBlocks(raw: unknown): TextBlock[] {
  const root =
    raw && typeof raw === "object" ? (raw as { content?: unknown }) : null;
  return mapTextBlocks(root?.content);
}

/**
 * A breadcrumb trail from the route (`getAncestorTrail`): root → … → parent,
 * the current page excluded. Kept `readonly` and defaulted to one shared empty
 * array so the memo below is not invalidated on every render.
 */
export type BreadcrumbTrail = readonly { id: string; title: string }[];

/** Icon metadata comes from the scoped sidebar tree, without an extra fetch. */
export type HeaderCrumb = BreadcrumbItem & { icon?: string | null };

export const EMPTY_BREADCRUMB_TRAIL: BreadcrumbTrail = [];

/** Header crumbs beyond this budget collapse their middle into an overflow menu. */
export const HEADER_BREADCRUMB_MAX = 6;

/* ------------------------------------------------------------------------- *
 * Pure header geometry — the title-row model
 *
 * The header is the first thing a user sees, so its behaviour is decided by
 * small, DOM-free functions the node tests can pin: how many breadcrumbs fit
 * before the middle folds into an overflow menu.
 * ------------------------------------------------------------------------- */

/** Font size (px) the header breadcrumb renders at (`text-sm` = 14). */
export const HEADER_CRUMB_FONT_PX = 14;

/** Width (px) reserved after each crumb for its separator + gap. */
export const HEADER_CRUMB_GAP_PX = 18;

/** Fewest crumbs the header keeps when the trail must collapse (root + current). */
export const HEADER_BREADCRUMB_MIN = 2;

/** Default inline width (px) budgeted for the breadcrumb trail. */
export const HEADER_BREADCRUMB_WIDTH_PX = 560;

// A 16 px glyph beside its 6 px label gap. Keep in sync with .document-trail.
const HEADER_ICON_WIDTH = 22;

/** Estimated inline width (px) of one breadcrumb, separator included. */
export function crumbWidthPx(label: string, icon?: string | null): number {
  return estimateTextWidth(label) * HEADER_CRUMB_FONT_PX + HEADER_CRUMB_GAP_PX + (icon ? HEADER_ICON_WIDTH : 0);
}

/**
 * How many crumbs fit the header at `availablePx`, never fewer than
 * {@link HEADER_BREADCRUMB_MIN} (root + current) when both fit, never more than
 * {@link HEADER_BREADCRUMB_MAX}. The root and the current page are kept first;
 * spare room is filled from the deepest middle crumbs outward. A non-finite or
 * non-positive width falls back to {@link HEADER_BREADCRUMB_WIDTH_PX} rather
 * than collapsing the trail.
 */
export function headerBreadcrumbBudget(
  items: readonly HeaderCrumb[],
  availablePx: number = HEADER_BREADCRUMB_WIDTH_PX,
): number {
  const count = items.length;
  if (count === 0) return 0;
  if (count === 1) return 1;
  const limit =
    Number.isFinite(availablePx) && availablePx > 0
      ? availablePx
      : HEADER_BREADCRUMB_WIDTH_PX;
  const ends = crumbWidthPx(items[0].label, items[0].icon) + crumbWidthPx(items[count - 1].label, items[count - 1].icon);
  if (ends > limit) return 1;
  let used = ends;
  let budget = 2;
  for (let i = count - 2; i >= 1; i -= 1) {
    if (budget >= HEADER_BREADCRUMB_MAX) break;
    const next = used + crumbWidthPx(items[i].label, items[i].icon);
    if (next > limit) break;
    used = next;
    budget += 1;
  }
  return Math.min(budget, count);
}

/**
 * Split a crumb trail into the crumbs that render inline and the middle crumbs
 * that fold into the overflow menu. Mirrors `truncateBreadcrumb`'s keep-ends
 * rule: the root and the current page always survive, and `budget === 1` keeps
 * the current page alone. Returns fresh arrays and never mutates `items`.
 */
export function splitBreadcrumbOverflow(
  items: readonly HeaderCrumb[],
  budget: number,
): { visible: HeaderCrumb[]; overflow: HeaderCrumb[] } {
  const count = items.length;
  if (budget <= 0) return { visible: [], overflow: items.slice() };
  if (count <= budget) return { visible: items.slice(), overflow: [] };
  if (budget === 1) {
    return { visible: items.slice(-1), overflow: items.slice(0, count - 1) };
  }
  const tail = items.slice(count - (budget - 1));
  return { visible: [items[0], ...tail], overflow: items.slice(1, count - tail.length) };
}

/** Budget + split in one step: the layout the header renders for `availablePx`. */
export function layoutHeaderBreadcrumbs(
  items: readonly HeaderCrumb[],
  availablePx: number = HEADER_BREADCRUMB_WIDTH_PX,
): { visible: HeaderCrumb[]; overflow: HeaderCrumb[] } {
  return splitBreadcrumbOverflow(items, headerBreadcrumbBudget(items, availablePx));
}

/**
 * Preserve the nearest parent when folding a live document trail. A link
 * truncates visually before it can consume the room reserved for the title.
 */
export function fitDocumentTrail(items: readonly HeaderCrumb[], width: number) {
  const size = (item: HeaderCrumb) => Math.min(
    160,
    Array.from(item.label).reduce((sum, ch) => sum + (ch.charCodeAt(0) > 255 ? 14 : 7.2), 12),
  ) + HEADER_CRUMB_GAP_PX + (item.icon ? HEADER_ICON_WIDTH : 0);
  const limit = Math.max(0, width);
  let first = items.length;
  let used = 0;
  while (first > 0) {
    const next = size(items[first - 1]);
    const more = first > 1 ? 44 : 0;
    if (first < items.length && used + next + more > limit) break;
    used += next;
    first--;
  }
  if (first > 0 && used + size(items[0]) + 44 <= limit) {
    return { visible: [items[0], ...items.slice(first)], overflow: items.slice(1, first), at: 1 };
  }
  return { visible: items.slice(first), overflow: items.slice(0, first), at: 0 };
}

export {
  COVER_URL_CSS,
  GRADIENT_ID_BY_CSS,
  decodeCover,
  encodeCover,
  splitCoverCss,
  type StoredCover,
} from "@/lib/page-cover";

/**
 * "Last edited by …" adapter (docs/MISSING_FEATURES §4, `src/lib/last-edited`).
 *
 * The page route exposes only the resolved editor name and the `updatedAt`
 * instant (`PageEditedInfo`), not the edit-event log the engine consumes, so
 * this rebuilds the single event that data implies, resolves the author through
 * `resolveDisplayName` (member first, the server's own name otherwise) and hands
 * the summary to `describeLastEdited`.
 *
 * Seam to make this lossless: `PageEditedInfo` should carry the last edit's
 * `actorId` — the `PageVersion.createdById` its query already reads — and its
 * `kind`, or the raw `EditEvent[]`, so `lastEditor` can pick the true newest
 * edit instead of the one synthetic event built here.
 */
export function lastEditedLabel(
  edited: PageEditedInfo | null,
  members: readonly TopbarMember[],
  now: Date,
  locale = "en",
): string {
  if (locale.startsWith("zh")) {
    if (!edited) return "从未编辑";
    const seconds = Math.max(0, (now.getTime() - new Date(edited.updatedAt).getTime()) / 1000);
    const time = seconds < 60 || !Number.isFinite(seconds) ? "刚刚"
      : seconds < 3600 ? Math.floor(seconds / 60) + " 分钟前"
      : seconds < 86400 ? Math.floor(seconds / 3600) + " 小时前"
      : seconds < 604800 ? Math.floor(seconds / 86400) + " 天前"
      : new Date(edited.updatedAt).toLocaleDateString(locale,{month:"short",day:"numeric",year:"numeric"});
    return time + "编辑" + (edited.lastEditedBy ? " · " + edited.lastEditedBy : "");
  }
  if (edited === null) return describeLastEdited(null, { now });
  const member = members.find((candidate) => candidate.name === edited.lastEditedBy);
  const event: EditEvent = {
    id: `page-edit:${edited.updatedAt}`,
    entityType: "page",
    entityId: "page",
    actorId: member?.id ?? edited.lastEditedBy ?? "",
    kind: "content",
    at: edited.updatedAt,
  };
  const latest = lastEditor([event], { entityId: "page" });
  const resolved = resolveDisplayName(latest, {
    members: members.map((candidate) => ({ id: candidate.id, name: candidate.name })),
    fallback: "unknown",
  });
  return describeLastEdited(latest, {
    now,
    // Prefer the member name; otherwise keep the server-resolved name so a
    // departed author still renders instead of "Unknown".
    actorName: resolved === "Unknown" ? edited.lastEditedBy : resolved,
  });
}

/** Scroll distance at which the fixed-height bar gains a hairline. */
export const HEADER_SCROLL_HAIRLINE = 12;

