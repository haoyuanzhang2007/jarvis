"use client";

import { Extension, getExtensionField } from "@tiptap/core";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

/**
 * Stable block ids for top-level blocks and independently annotated X photos.
 *
 * `src/lib/deep-links.ts` addresses a block with the `#<blockId>` fragment, but
 * editor nodes carried no persisted identity (the old handler used a document
 * offset, `#block-<pos>`, which drifts on every edit above it — see the
 * `block-context-menu.tsx` comment / O84.2). This extension closes that gap:
 *
 *   • `addGlobalAttributes` adds an optional `id` attribute to every node type,
 *     so any top-level block the schema can hold is eligible — no per-node
 *     plumbing and no edit to the shared `page-editor.tsx`.
 *   • a ProseMirror `appendTransaction` mints an id for a top-level block that
 *     is missing one (new/append/setContent) and re-mints a *duplicate* one
 *     (split, paste, duplicate). Existing ids are never overwritten, so they
 *     survive edits and reorders; only the second copy of a duplicated id
 *     changes.
 *
 * `keepOnSplit: false` stops the id being copied onto the block a split-off, so
 * the common Enter case mints a fresh id instead of relying on the dedupe.
 *
 * The minting/dedupe logic is pure and lives in `planBlockIds` (plan) and
 * `ensureBlockIds` (apply to a document); the plugin is the thin adapter
 * `blockIdsTransaction`. Registered through `input-rules.ts`'s `addExtensions`
 * hook, the same pattern as `SmartTypography` / `SmartSuggestions`.
 */

/** Mints candidate ids; the extension uses {@link defaultBlockIdFactory}. */
export type BlockIdFactory = () => string;

/** A block whose `id` must be (re)assigned, and the id to give it. */
export interface BlockIdAssignment {
  /** ProseMirror offset of the block inside the document. */
  offset: number;
  /** The stable id the block should carry. */
  id: string;
}

export const blockIdsPluginKey = new PluginKey<DecorationSet>("blockIds");

/** Bounded retries while the factory hunts for an unused id. */
const MAX_MINT_ATTEMPTS = 50;

let seed = 0;

/**
 * Default id minting. A random UUID when the platform exposes one (browsers and
 * modern Node), else a timestamp + counter fallback so ids stay unique without
 * throwing in a restricted context.
 */
export function defaultBlockIdFactory(): string {
  seed += 1;
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") {
    try {
      return `blk_${cryptoApi.randomUUID()}`;
    } catch {
      // Fall through to the counter-based id.
    }
  }
  return `blk_${Date.now().toString(36)}_${seed.toString(36)}`;
}

/** Whether a node type carries the (optional) `id` attribute in this schema. */
function hasIdAttribute(node: PMNode): boolean {
  const attributes = node.type.spec.attrs;
  return attributes != null && Object.prototype.hasOwnProperty.call(attributes, "id");
}

/** A usable id is a non-empty, non-whitespace string. */
function isUsableId(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/**
 * Mint an id that is neither blocked nor empty, retrying the factory a bounded
 * number of times; a deterministic `block-<n>` escape hatch keeps the document
 * consistent if the factory keeps colliding or returns junk.
 */
function mintUniqueId(factory: BlockIdFactory, blocked: Set<string>): string {
  for (let attempt = 0; attempt < MAX_MINT_ATTEMPTS; attempt += 1) {
    const candidate = factory();
    if (isUsableId(candidate) && !blocked.has(candidate)) return candidate;
  }
  let ordinal = blocked.size + 1;
  let fallback = `block-${ordinal}`;
  while (blocked.has(fallback)) {
    ordinal += 1;
    fallback = `block-${ordinal}`;
  }
  return fallback;
}

/** X photos can be annotated separately from their parent. Never treat
 * arbitrary nested ids (e.g. inline mentions) as document anchors. */
export function forEachAddressableBlock(
  doc: PMNode,
  visit: (node: PMNode, offset: number, parentId?: string) => void,
) {
  doc.forEach((node, offset) => {
    visit(node, offset);
    if (node.type.name !== "xPost") return;
    node.descendants((child, pos) => {
      if (child.type.name === "image") visit(child, offset + 1 + pos, node.attrs.id);
      return child.type.name === "xPost";
    });
  });
}

/**
 * Plan the id assignments for addressable blocks.
 *
 * - a block with a usable id that has not been claimed yet keeps it;
 * - a missing/empty/duplicate id is re-minted through `factory`, skipping every
 *   id already present anywhere in the document (so a minted id can never
 *   shadow an id that appears later) and every id minted in this pass.
 *
 * Pure: reads `doc` only and returns the offsets that need a `setNodeMarkup`.
 * The first occurrence of a duplicated id wins; later copies move.
 */
export function planBlockIds(doc: PMNode, factory: BlockIdFactory): BlockIdAssignment[] {
  // Reserve all original ids before minting any. Ordinary typing changes no
  // ids, so the common path needs just one traversal and one set.
  const reserved = new Set<string>();
  const pending: number[] = [];
  forEachAddressableBlock(doc, (node, offset) => {
    if (!hasIdAttribute(node)) return;
    const current = node.attrs?.id;
    if (isUsableId(current) && !reserved.has(current)) reserved.add(current);
    else pending.push(offset);
  });
  const assignments: BlockIdAssignment[] = [];
  for (const offset of pending) {
    const id = mintUniqueId(factory, reserved);
    reserved.add(id);
    assignments.push({ offset, id });
  }
  return assignments;
}

/**
 * Apply {@link planBlockIds} to a document, returning the updated document (the
 * **same instance** when nothing needs changing) and the assignments used.
 */
export function ensureBlockIds(
  doc: PMNode,
  factory: BlockIdFactory,
): { doc: PMNode; assignments: BlockIdAssignment[] } {
  const assignments = planBlockIds(doc, factory);
  if (assignments.length === 0) return { doc, assignments };

  const idByOffset = new Map(assignments.map((assignment) => [assignment.offset, assignment.id]));
  function assign(parent: PMNode, start: number): PMNode {
    const children: PMNode[] = [];
    let changed = false;
    parent.forEach((node, pos) => {
      const offset = start + pos;
      const id = idByOffset.get(offset);
      const child = node.type.name === "xPost" ? assign(node, offset + 1) : node;
      changed ||= id !== undefined || child !== node;
      children.push(id === undefined ? child :
        child.type.create({ ...child.attrs, id }, child.content, child.marks));
    });
    return changed ? parent.copy(Fragment.fromArray(children)) : parent;
  }
  return { doc: assign(doc, 0), assignments };
}

/**
 * The `appendTransaction` core: after a document change, return a transaction
 * that stamps ids on the affected blocks, or `null` when there is
 * nothing to do (no change, or every id already settled).
 */
export function blockIdsTransaction(
  transactions: readonly Transaction[],
  newState: EditorState,
  factory: BlockIdFactory,
): Transaction | null {
  if (!transactions.some((transaction) => transaction.docChanged)) return null;

  const assignments = planBlockIds(newState.doc, factory);
  if (assignments.length === 0) return null;

  const tr = newState.tr;
  for (const { offset, id } of assignments) {
    const node = tr.doc.nodeAt(offset);
    if (!node || !hasIdAttribute(node)) continue;
    // Attribute-only markup: node sizes are unchanged, so later offsets stay valid.
    tr.setNodeMarkup(offset, undefined, { ...node.attrs, id });
  }
  return tr.docChanged ? tr : null;
}

/** Opening a discussion can be the first action on an imported or older
 * page. No editing transaction has run yet. Attribute steps keep the live
 * selection (including reverse selections and image nodes) at its offsets. */
export function prepareBlockAnchors(tr: Transaction) {
  const ids = planBlockIds(tr.doc, defaultBlockIdFactory);
  if (!ids.length) return tr;
  for (const { offset, id } of ids) tr.setNodeAttribute(offset, "id", id);
  return tr.setMeta("addToHistory", false).setMeta(blockIdsPluginKey, "anchors");
}

function anchorAttributes(id: string) {
  return { "data-block-id": id, "data-flip-id": id };
}

/** Custom node views own their outer DOM and can bypass renderHTML entirely.
 * Apply the same anchors there, through ProseMirror, without mutating editable
 * DOM or touching nested paragraphs and photo anchors. */
export function viewAnchors(types: ReadonlySet<string>) {
  function collect(doc: PMNode) {
    const anchors: Decoration[] = [];
    doc.forEach((node, offset) => {
      if (types.has(node.type.name) && isUsableId(node.attrs.id)) {
        anchors.push(Decoration.node(offset, offset + node.nodeSize, anchorAttributes(node.attrs.id)));
      }
    });
    return DecorationSet.create(doc, anchors);
  }
  return {
    init: (_: unknown, state: EditorState) => collect(state.doc),
    apply(tr: Transaction, previous: DecorationSet) {
      if (!tr.docChanged) return previous;
      // Typing (including a composition replacement) only changes the size
      // of one block. Map the sparse set rather than rescan a long document.
      const step = tr.steps[0];
      if (tr.steps.length === 1 && step instanceof ReplaceStep && tr.doc.childCount === tr.before.childCount) {
        const start = tr.before.resolve(step.from);
        if (start.depth && step.to <= start.end(1) && start.node(1).sameMarkup(tr.doc.child(start.index(0)))) {
          return previous.map(tr.mapping, tr.doc);
        }
      }
      return collect(tr.doc);
    },
  };
}

export const BlockIds = Extension.create({
  name: "blockIds",

  addGlobalAttributes() {
    return [
      {
        // Every node type is eligible, so any top-level block the schema can
        // hold is covered. Only addressable nodes are minted.
        types: "nodes",
        attributes: {
          id: {
            default: null,
            keepOnSplit: false,
            parseHTML: (element) => element.getAttribute("data-block-id"),
            renderHTML: (attributes) =>
              attributes.id ? anchorAttributes(attributes.id) : {},
          },
        },
      },
    ];
  },

  addProseMirrorPlugins() {
    // Resizable tables install their view via the column-resizing plugin.
    const views = new Set(["table"]);
    for (const ext of this.editor.extensionManager.extensions) {
      if (ext.type === "node" && getExtensionField(ext, "addNodeView")) views.add(ext.name);
    }
    return [
      new Plugin<DecorationSet>({
        key: blockIdsPluginKey,
        state: viewAnchors(views),
        props: { decorations: state => blockIdsPluginKey.getState(state) },
        appendTransaction: (transactions, _oldState, newState) =>
          blockIdsTransaction(transactions, newState, defaultBlockIdFactory),
      }),
    ];
  },
});
