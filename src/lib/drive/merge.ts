import { json, type Row, type Rows } from "./format";

export type Conflict = {
  token: string;
  title: string;
  left: string | null;
  right: string | null;
};
export type Choices = Record<string, "local" | "remote">;
const same = (a: unknown, b: unknown) => a === b || json(a) === json(b);
const plain = (v: unknown): v is Row =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const overlap = Symbol("overlap");

// A block move and a change to the moved text commute. Concurrent edits
// to the same rich text are only combined when their ranges are disjoint.
function spliceText(base: string, left: string, right: string) {
  function edit(next: string) {
    let a = 0,
      b = 0;
    while (a < base.length && a < next.length && base[a] === next[a]) a++;
    while (
      b < base.length - a &&
      b < next.length - a &&
      base[base.length - 1 - b] === next[next.length - 1 - b]
    )
      b++;
    return {
      start: a,
      end: base.length - b,
      value: next.slice(a, next.length - b),
    };
  }
  const [one, two] = [edit(left), edit(right)].sort(
    (a, b) => a.start - b.start,
  );
  if (one.end > two.start || one.start === two.start) return overlap;
  return (
    base.slice(0, one.start) +
    one.value +
    base.slice(one.end, two.start) +
    two.value +
    base.slice(two.end)
  );
}
function combine(
  base: unknown,
  left: unknown,
  right: unknown,
  path: string,
): unknown {
  if (same(left, right) || same(base, right)) return left;
  if (same(base, left)) return right;
  if (plain(base) && plain(left) && plain(right)) {
    if (
      base.type &&
      (!same(left.type, base.type) || !same(right.type, base.type))
    )
      return overlap;
    const fields: [string, unknown][] = [];
    for (const key of new Set([
      ...Object.keys(base),
      ...Object.keys(left),
      ...Object.keys(right),
    ])) {
      const value = combine(base[key], left[key], right[key], path + "." + key);
      if (value === overlap) return overlap;
      if (value !== undefined) fields.push([key, value]);
    }
    return Object.fromEntries(fields);
  }
  if (
    path === "page.content.content" &&
    Array.isArray(base) &&
    Array.isArray(left) &&
    Array.isArray(right)
  ) {
    function blocks(list: Row[]) {
      const map = new Map<string, Row>();
      for (const node of list) {
        const id = (node?.attrs as Row)?.id;
        if (typeof id !== "string" || !id || map.has(id)) return;
        map.set(id, node);
      }
      return map;
    }
    const b = blocks(base),
      l = blocks(left),
      r = blocks(right);
    if (!b || !l || !r) return overlap;
    const order = combine([...b.keys()], [...l.keys()], [...r.keys()], "order");
    if (!Array.isArray(order)) return overlap;
    const nodes = new Map();
    for (const key of new Set([...b.keys(), ...l.keys(), ...r.keys()])) {
      const v = combine(b.get(key), l.get(key), r.get(key), "block");
      if (v === overlap) return overlap;
      if (v !== undefined) nodes.set(key, v);
    }
    if (nodes.size !== order.length) return overlap;
    return order.map((id) => nodes.get(id));
  }
  if (
    path === "block.content" &&
    Array.isArray(base) &&
    Array.isArray(left) &&
    Array.isArray(right) &&
    base.length === 1 &&
    left.length === 1 &&
    right.length === 1 &&
    base[0]?.type === "text" &&
    left[0]?.type === "text" &&
    right[0]?.type === "text"
  ) {
    const v = combine(base[0], left[0], right[0], "inline");
    if (v !== overlap) return [v];
  }
  if (
    path === "inline.text" &&
    typeof base === "string" &&
    typeof left === "string" &&
    typeof right === "string"
  )
    return spliceText(base, left, right);
  return overlap;
}
function summary(key: string, row?: Row, base?: Row) {
  if (!row) return null;
  const blocks = (x?: Row) =>
    (x?.content as { content?: Row[] })?.content || [];
  if (key.startsWith("page:") && base?.title === row.title) {
    const changed = blocks(row).find((b, i) => !same(b, blocks(base)[i]));
    if (changed) {
      const text = json(changed)
        .match(/"text":"([^"]+)"/g)
        ?.join(" ")
        .replaceAll('"text":"', "")
        .replaceAll('"', "");
      if (text) return text.slice(0, 175);
    }
  }
  if (row.body) return String(row.body).slice(0, 175);
  if (row.title !== base?.title) return String(row.title).slice(0, 175);
  return json(
    Object.fromEntries(
      Object.entries(row).filter(([k, v]) => !same(v, base?.[k])),
    ),
  ).slice(0, 175);
}
function owner(k: string, row?: Row) {
  return k.startsWith("page:")
    ? k.slice(5)
    : String(row?.pageId ?? row?.databasePageId ?? row?.hostId ?? "");
}
export function mergeWithDigest(
  digest: (text: string) => string,
  base: Rows,
  local: Rows,
  remote: Rows,
  choices: Choices,
) {
  const rows: Rows = new Map(),
    conflicts: Conflict[] = [];
  const keys = new Set([...base.keys(), ...local.keys(), ...remote.keys()]);
  // A deleted page and edits to its children must resolve as one unit.
  const groups = new Map<string, string>(),
    blocked = new Set<string>();
  for (const key of keys) {
    const b = base.get(key),
      l = local.get(key),
      r = remote.get(key);
    const id = owner(key, l || r || b);
    if (!id) continue;
    let parent = id;
    const seen = new Set<string>();
    while (parent && !seen.has(parent)) {
      seen.add(parent);
      const p = "page:" + parent;
      if (base.has(p) && local.has(p) !== remote.has(p)) {
        groups.set(key, p);
        if (!same(b, local.has(p) ? l : r)) blocked.add(p);
      }
      parent = String((base.get(p) || l || r)?.parentId ?? "");
    }
  }
  // The user's choice covers children too. Invalidate it if any child
  // changed while the conflict dialog was open.
  const revisions = new Map<string, string[]>();
  for (const [key, group] of groups) {
    if (!blocked.has(group)) continue;
    const tokens = revisions.get(group) ?? [];
    tokens.push(
      digest(json([key, base.get(key), local.get(key), remote.get(key)])),
    );
    revisions.set(group, tokens);
  }
  const decisions = new Map<string, boolean>();
  for (const key of keys) {
    const b = base.get(key),
      l = local.get(key),
      r = remote.get(key);
    const group = groups.get(key);
    const target = group && blocked.has(group) ? group : key;
    let result =
      group && blocked.has(group)
        ? overlap
        : combine(b, l, r, key.split(":")[0]);
    if (result === overlap) {
      if (!decisions.has(target)) {
        const left = local.get(target),
          right = remote.get(target),
          original = base.get(target);
        const token = digest(
          json([target, original, left, right, revisions.get(target)?.sort()]),
        );
        const parent = "page:" + owner(target, left || right);
        const title = String(
          (left || right)?.title ||
            (local.get(parent) || remote.get(parent))?.title ||
            (left || right)?.name ||
            target.split(":")[0],
        );
        if (!choices[token])
          conflicts.push({
            token,
            title,
            left: summary(target, left, original),
            right: summary(target, right, original),
          });
        decisions.set(target, choices[token] === "remote");
      }
      result = decisions.get(target) ? r : l;
    }
    if (result !== undefined) rows.set(key, result as Row);
  }
  return { rows, conflicts };
}
