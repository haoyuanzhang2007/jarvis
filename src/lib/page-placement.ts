import { ORDER_STEP } from "./row-order";

export type PagePlacement = { targetId: string; side: "before" | "after" };
type Sibling = { id: string; parentId: string | null };
type Ranked = { id: string; position: number };

/** Keep an anchor for undo. A parent by itself loses the page's old slot. */
export function previousPlacement(nodes: Iterable<Sibling>, id: string, parentId: string | null): PagePlacement | undefined {
  let previous: string | undefined;
  let found = false;
  for (const item of nodes) {
    if (item.parentId !== parentId) continue;
    if (found) return { targetId: item.id, side: "before" };
    if (item.id === id) found = true;
    else previous = item.id;
  }
  if (found && previous) return { targetId: previous, side: "after" };
}

export function isPagePlacement(value: unknown): value is PagePlacement {
  if (typeof value !== "object" || !value) return false;
  const { targetId, side } = value as Partial<PagePlacement>;
  return typeof targetId === "string" && targetId.length > 0 && targetId.length <= 128 &&
    (side === "before" || side === "after");
}

/** Siblings arrive in the same stable order as the sidebar, without the moving
 * item. Normally exactly one row changes. Only an exhausted floating-point gap
 * or a tied import needs a rebalance. Preserve unrelated sibling timestamps. */
export function placementPlan(siblings: readonly Ranked[], anchor: PagePlacement) {
  const index = siblings.findIndex(item => item.id === anchor.targetId);
  if (index < 0) return null;
  const at = index + Number(anchor.side === "after");
  const before = siblings[at - 1]?.position;
  const after = siblings[at]?.position;
  const position = before === undefined ? after - ORDER_STEP : after === undefined ?
    before + ORDER_STEP : before + (after - before) / 2;
  const adjustments: Ranked[] = [];
  if (Number.isFinite(position) && (before === undefined || before < position) &&
      (after === undefined || position < after)) return { position, adjustments };

  // Advance only a run that collides with the new slot. Dense legacy imports
  // may exhaust a gap completely, in which case start a clean local scale.
  const next = (before ?? 0) + ORDER_STEP;
  if (Number.isFinite(next) && (before === undefined || next > before)) {
    let value = next;
    for (let i = at; i < siblings.length && siblings[i].position <= value; i++) {
      if (!Number.isFinite(value + ORDER_STEP) || value + ORDER_STEP <= value) return null;
      value += ORDER_STEP;
      adjustments.push({ id: siblings[i].id, position: value });
    }
    return { position: next, adjustments };
  }
  return null;
}
