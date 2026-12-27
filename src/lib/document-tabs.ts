import type { RecentPage } from "./recent-pages";

export const groupColors = ["gray", "blue", "green", "orange", "purple", "pink", "red"] as const;
export type TabGroup = { id: string; name: string; color: (typeof groupColors)[number]; collapsed: boolean };
/** Keys identify slots. Two slots can show the same page and different database views. */
export type DocumentSlot = RecentPage & {
  key: string;
  viewId?: string;
  pinned?: boolean;
  group?: TabGroup;
};
export type Strip = {
  tabs: DocumentSlot[];
  active: string | null;
  closed: { slot: DocumentSlot; index: number }[];
};
export const emptyStrip: Strip = { tabs: [], active: null, closed: [] };
export type CloseMode = "current" | "others" | "left" | "right" | "group";

const valid = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length < 180 && /^[a-zA-Z0-9_-]+$/.test(value);

/** Pinned slots are first. A group's members must remain adjacent after dragging,
 * restoring a closed tab or ungrouping an item from the middle of a group. */
export function arrangeSlots(tabs: DocumentSlot[]) {
  const pinned: DocumentSlot[] = [];
  const groups = new Map<string, DocumentSlot[]>();
  const rows: DocumentSlot[][] = [];
  for (const slot of tabs) {
    if (slot.pinned) pinned.push(slot);
    else if (!slot.group) rows.push([slot]);
    else {
      const peers = groups.get(slot.group.id);
      if (peers) peers.push({ ...slot, group: peers[0].group });
      else {
        const row = [slot];
        groups.set(slot.group.id, row);
        rows.push(row);
      }
    }
  }
  return [...pinned, ...rows.flat()];
}

/** Accept the old [{pageId, visitedAt}] list. Never deserialize a title, URL,
 * style string or other workspace content from the strip cache. */
export function parseStrip(raw: string | null, readable: ReadonlyMap<string, unknown>): Strip {
  const tabs: DocumentSlot[] = [];
  let active: string | null = null;
  const keys = new Set<string>();
  try {
    const entries: unknown = JSON.parse(raw ?? "null");
    if (!Array.isArray(entries)) return emptyStrip;
    for (const item of entries) {
      if (!item || !valid(item.pageId) || !readable.has(item.pageId) || !Number.isFinite(item.visitedAt)) continue;
      const key = valid(item.key) ? item.key : item.pageId;
      if (keys.has(key)) continue;
      keys.add(key);
      const slot: DocumentSlot = { key, pageId: item.pageId, visitedAt: item.visitedAt };
      if (valid(item.viewId)) slot.viewId = item.viewId;
      if (item.pinned === true) slot.pinned = true;
      else if (valid(item.group?.id) && groupColors.includes(item.group.color)) {
        slot.group = {
          id: item.group.id, name: typeof item.group.name === "string" ? item.group.name.slice(0, 64) : "",
          color: item.group.color, collapsed: item.group.collapsed === true,
        };
      }
      if (item.active === true) active = key;
      tabs.push(slot);
    }
  } catch { /* The current page can open without saved tabs. */ }
  return { tabs: arrangeSlots(tabs), active, closed: [] };
}

export function editGroup(strip: Strip, id: string, patch?: Partial<Omit<TabGroup, "id">>): Strip {
  return { ...strip, tabs: strip.tabs.map(slot => slot.group?.id !== id ? slot :
    { ...slot, group: patch ? { ...slot.group, ...patch } : undefined }) };
}

export function selectSlot(strip: Strip, key: string) {
  const slot = strip.tabs.find(tab => tab.key === key);
  if (!slot) return strip;
  const expanded = slot.group?.collapsed ? editGroup(strip, slot.group.id, { collapsed: false }) : strip;
  return { ...expanded, active: key };
}

/** A navigation in a pinned page must leave its original destination intact.
 * Sidebar clicks can select existing slots. Explicit duplicates always get their own key. */
export function visitSlot(strip: Strip, entry: DocumentSlot, separate: boolean): Strip {
  const current = strip.tabs.find(t => t.key === strip.active);
  const matching = current?.pageId === entry.pageId ? current :
    strip.tabs.find(t => t.pageId === entry.pageId && t.viewId === entry.viewId) ??
    strip.tabs.find(t => t.pageId === entry.pageId);
  const reuse = matching ?? (!separate && !current?.pinned ? current : undefined);
  if (!reuse) return { ...strip, active: entry.key, tabs: [...strip.tabs, entry] };
  const tabs = strip.tabs.map(t => t === reuse ? { ...t, pageId: entry.pageId, visitedAt: entry.visitedAt, viewId: entry.viewId } : t);
  return selectSlot({ ...strip, tabs }, reuse.key);
}

export function duplicateSlot(strip: Strip, key: string, fresh: string): Strip {
  const i = strip.tabs.findIndex(tab => tab.key === key);
  if (i < 0 || strip.tabs.some(tab => tab.key === fresh)) return strip;
  const tabs = strip.tabs.slice();
  tabs.splice(i + 1, 0, { ...tabs[i], key: fresh, pinned: false });
  return selectSlot({ ...strip, tabs: arrangeSlots(tabs) }, fresh);
}

export function moveSlot(strip: Strip, from: string, to: string): Strip {
  const tabs = strip.tabs.slice();
  const i = tabs.findIndex(t => t.key === from);
  const j = tabs.findIndex(t => t.key === to);
  if (i < 0 || j < 0 || i === j || !!tabs[i].pinned !== !!tabs[j].pinned) return strip;
  const target = tabs[j];
  const [slot] = tabs.splice(i, 1);
  tabs.splice(j, 0, { ...slot, group: target.group });
  return { ...strip, tabs };
}

export function putInGroup(strip: Strip, key: string, group?: TabGroup): Strip {
  const slot = strip.tabs.find(t => t.key === key);
  if (!slot) return strip;
  const members = strip.tabs.filter(t => t.group?.id && t.group.id === group?.id);
  if (group && slot.group?.id === group.id) return strip;
  const updated = { ...slot, pinned: false, group };
  if (!members.length) return { ...strip, tabs: arrangeSlots(strip.tabs.map(t => t === slot ? updated : t)) };
  const tabs = strip.tabs.filter(t => t !== slot);
  tabs.splice(tabs.lastIndexOf(members[members.length - 1]) + 1, 0, updated);
  return editGroup({ ...strip, tabs }, group!.id, { collapsed: false });
}

export function togglePinned(strip: Strip, key: string): Strip {
  const slot = strip.tabs.find(t => t.key === key);
  if (!slot) return strip;
  const tabs = strip.tabs.filter(t => t !== slot);
  const position = tabs.filter(t => t.pinned).length;
  tabs.splice(position, 0, { ...slot, pinned: !slot.pinned, group: undefined });
  return { ...strip, tabs: arrangeSlots(tabs) };
}

export function closingSlots(tabs: DocumentSlot[], key: string, mode: CloseMode) {
  const pivot = tabs.findIndex(tab => tab.key === key);
  if (pivot < 0) return [];
  const group = tabs[pivot].group?.id;
  return tabs.flatMap((slot, index) => {
    const close = mode === "current" ? index === pivot : !slot.pinned && (
      mode === "others" ? index !== pivot : mode === "left" ? index < pivot :
        mode === "right" ? index > pivot : !!group && slot.group?.id === group
    );
    return close ? [{ slot, index }] : [];
  });
}

export function closeSlots(strip: Strip, key: string, mode: CloseMode): Strip {
  const removed = closingSlots(strip.tabs, key, mode);
  if (!removed.length) return strip;
  const keys = new Set(removed.map(({slot}) => slot.key));
  const tabs = strip.tabs.filter(t => !keys.has(t.key));
  const closed = [...strip.closed, ...removed].slice(-40);
  if (!strip.active || !keys.has(strip.active)) return { ...strip, tabs, closed };
  const oldIndex = strip.tabs.findIndex(tab => tab.key === strip.active);
  const next = strip.tabs.slice(oldIndex + 1).find(t => !keys.has(t.key)) ?? tabs.at(-1);
  return next ? selectSlot({ ...strip, tabs, closed }, next.key) : { tabs, active: null, closed };
}

export function reopenSlot(strip: Strip, readable: ReadonlyMap<string, unknown>): Strip {
  const closed = strip.closed.slice();
  while (closed.length) {
    const { slot, index } = closed.pop()!;
    if (!readable.has(slot.pageId) || strip.tabs.some(t => t.key === slot.key)) continue;
    const tabs = strip.tabs.slice();
    const group = slot.group && (tabs.find(t => t.group?.id === slot.group?.id)?.group ?? slot.group);
    tabs.splice(index, 0, { ...slot, group });
    return selectSlot({ ...strip, tabs: arrangeSlots(tabs), closed }, slot.key);
  }
  return { ...strip, closed };
}
