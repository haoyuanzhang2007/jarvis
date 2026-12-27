import type { JSONContent } from "@tiptap/core";
import { canonicalJson } from "@/lib/page-snapshots";
import { VISUAL, cleanState, parseVisual, type VisualState } from "./spec";

const same = (a: unknown, b: unknown) =>
  a === b ||
  (a !== undefined && b !== undefined && canonicalJson(a) === canonicalJson(b));
type Patch = {
  id: string;
  source: string;
  kind: string;
  state: VisualState;
  before: VisualState;
};

function changes(before: JSONContent, after: JSONContent) {
  const patches: Patch[] = [];
  function walk(left: JSONContent, right: JSONContent): boolean {
    if (left.type !== right.type) return false;
    if (left.type === VISUAL && !same(left.attrs?.state, right.attrs?.state)) {
      const original = parseVisual(left.attrs),
        next = parseVisual(right.attrs);
      const id = left.attrs?.id;
      if (
        !original ||
        !next ||
        typeof id !== "string" ||
        !id ||
        !same(
          { ...left.attrs, state: null },
          { ...right.attrs, state: null },
        ) ||
        !same(left.attrs?.state ?? null, original.state) ||
        !same(right.attrs?.state ?? null, next.state)
      )
        return false;
      patches.push({
        id,
        kind: original.kind,
        source: original.source,
        before: original.state ?? {},
        state: next.state ?? {},
      });
      return same({ ...left, attrs: null }, { ...right, attrs: null });
    }
    const { content: a, ...l } = left,
      { content: b, ...r } = right;
    if (!same(l, r) || a?.length !== b?.length) return false;
    return !a || a.every((node, i) => walk(node, b![i]));
  }
  if (
    !walk(before, after) ||
    !patches.length ||
    new Set(patches.map((p) => p.id)).size !== patches.length
  )
    return null;
  return patches;
}

/** A control move in one view shouldn't revert an edit in another. Only
 * rebase when one side consists entirely of state changes on stable atoms.
 * Never guess by index, by title, by a partial hash or by the displayed text. */
export function reconcileVisualInputs(
  base: JSONContent,
  local: JSONContent,
  remote: JSONContent,
): JSONContent | null {
  const localChanges = changes(base, local);
  const patches = localChanges ?? changes(base, remote);
  if (!patches) return null;
  const result = structuredClone(localChanges ? remote : local);
  const wanted = new Map(patches.map((p) => [p.id, p]));
  const seen = new Set<string>();
  function apply(node: JSONContent): boolean {
    const id = node.attrs?.id;
    const patch = wanted.get(id);
    if (!patch) return !node.content || node.content.every(apply);
    if (seen.has(id) || node.type !== VISUAL) return false;
    seen.add(id);
    const spec = parseVisual(node.attrs);
    if (
      !spec ||
      spec.kind !== patch.kind ||
      spec.source !== patch.source ||
      !same(node.attrs?.state ?? null, spec.state)
    )
      return false;
    const next = { ...spec.state };
    for (const key of new Set([
      ...Object.keys(patch.before),
      ...Object.keys(patch.state),
    ])) {
      const a = patch.before[key],
        b = patch.state[key];
      if (same(a, b)) continue;
      if (!same(next[key], a) && !same(next[key], b)) return false;
      if (b === undefined) delete next[key];
      else next[key] = b;
    }
    const state = cleanState(next);
    if (!same(next, state ?? {})) return false;
    node.attrs = { ...node.attrs, state };
    return true;
  }
  return apply(result) && seen.size === wanted.size ? result : null;
}
