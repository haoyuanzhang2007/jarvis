import { parseSidebarSections } from "./sidebar-sections";

export const MAX_SIDEBAR_TABS = 6;
export const MAX_PINNED_VIEWS = 3;
export const MAX_SIDEBAR_ITEMS = 25;
export const MAX_SIDEBAR_PRESETS = 64;
export const TAB_ICONS = [
  "home",
  "chat",
  "meetings",
  "folder",
  "book",
  "star",
  "projects",
  "tasks",
  "pin",
  "lightning",
  "pencil",
  "database",
  "inbox",
  "code",
  "arts",
  "coffee",
] as const;
export type SidebarIcon = (typeof TAB_ICONS)[number];
export const SHORTCUTS = [
  "newPage",
  "newChat",
  "newMeeting",
  "newDatabase",
  "meetings",
  "home",
  "tasks",
  "projects",
  "library",
  "skills",
  "templates",
  "trash",
  "settings",
] as const;
export const SECTIONS = [
  "chats",
  "pinnedChats",
  "agents",
  "meetingNotes",
  "agenda",
  "recents",
  "favorites",
  "teamspaces",
  "private",
  "subpages",
  "homeLinks",
] as const;
export const STANDARD_ITEMS: readonly string[] = [...SHORTCUTS, ...SECTIONS];
export const SECTION_LIMITS = [5, 10, 15, 20, 50, 100] as const;
export type SectionDisplay = {
  chatFilter?: "all" | "archived" | "agents";
  limit?: (typeof SECTION_LIMITS)[number];
  sort?: "manual" | "edited";
};
export type SidebarTab = {
  id: string;
  name: string;
  icon: SidebarIcon;
  /** Both visible and explicitly hidden rows keep their slots while customizing. */
  items: string[];
  hidden: string[];
  customized?: boolean;
  sections?: Record<string, SectionDisplay>;
};
export type SidebarPreset = SidebarTab & { primary: boolean };
export type PersonalSidebar = {
  tabs: SidebarTab[];
  dismissed: string[];
  hideNames?: boolean;
};
export type SidebarSnapshot = {
  layout: PersonalSidebar | null;
  revision: string | null;
  presets: SidebarPreset[];
  presetsRevision: string | null;
};

// The Home template includes all suggested shortcuts. Preserve the compact
// initial personal sidebar, including for workspaces with an older Home tab.
// Adding, copying or explicitly restoring Home shows the entire template.
const compactHome = ["favorites", "teamspaces", "private"];
export const BUILT_IN_TABS: SidebarPreset[] = [
  {
    id: "home",
    name: "Home",
    icon: "home",
    primary: true,
    items: ["newPage", "newChat", "library", "agenda", "recents", ...compactHome],
    hidden: [],
  },
  {
    id: "chat",
    name: "Chat",
    icon: "chat",
    primary: true,
    items: ["newChat", "agents", "chats"],
    hidden: [],
  },
  {
    id: "meetings",
    name: "Meetings",
    icon: "meetings",
    primary: true,
    items: ["newMeeting", "meetings", "meetingNotes"],
    hidden: [],
  },
];

const identifier = /^[a-zA-Z0-9_-]{1,96}$/;
function isId(input: unknown): input is string {
  return typeof input === "string" && identifier.test(input);
}
export function isLinkItem(key: string) {
  return /^(view|page|thread|newPage|rows)\//.test(key);
}
export function pinKey(pageId: string, viewId: string) {
  return "view/" + pageId + "/" + viewId;
}
export function availableItems(tab: SidebarTab) {
  return [
    ...tab.items,
    ...STANDARD_ITEMS.filter((id) => !tab.items.includes(id)),
  ];
}
export function visibleItems(tab: SidebarTab) {
  return tab.items.filter((id) => !tab.hidden.includes(id));
}
export function allowedInSidebar(id: string, guest: boolean) {
  return (
    !guest ||
    id.startsWith("page/") ||
    [
      "home",
      "private",
      "teamspaces",
      "favorites",
      "subpages",
      "recents",
      "homeLinks",
      "library",
      "settings",
    ].includes(id)
  );
}
function validItem(key: unknown): key is string {
  if (typeof key !== "string" || key.length > 202) return false;
  if (STANDARD_ITEMS.includes(key)) return true;
  const parts = key.split("/");
  return (
    ((parts[0] === "view" || parts[0] === "rows") &&
      parts.length === 3 &&
      isId(parts[1]) &&
      isId(parts[2])) ||
    (["page", "newPage", "thread"].includes(parts[0]) &&
      parts.length === 2 &&
      isId(parts[1]))
  );
}
export function isSection(id: string) {
  return id.startsWith("rows/") || (SECTIONS as readonly string[]).includes(id);
}
export function canAddSidebarItem(tab: SidebarTab, key: string) {
  if (!validItem(key) || tab.items.includes(key)) return false;
  const count = tab.items.filter(
    (id) =>
      isSection(id) === isSection(key) &&
      (isLinkItem(id) || !tab.hidden.includes(id)),
  ).length;
  return (
    count < MAX_SIDEBAR_ITEMS &&
    (!/^(view|rows)\//.test(key) ||
      tab.items.filter((id) => /^(view|rows)\//.test(id)).length <
        MAX_PINNED_VIEWS)
  );
}
export function toggleItem(tab: SidebarTab, key: string): SidebarTab {
  if (!tab.items.includes(key)) {
    if (!canAddSidebarItem(tab, key)) return tab;
    const items = availableItems(tab),
      present = new Set([...visibleItems(tab), key]);
    return {
      ...tab,
      items,
      hidden: items.filter((item) => !present.has(item)),
    };
  }
  if (tab.hidden.includes(key)) {
    if (
      !isLinkItem(key) &&
      !canAddSidebarItem(
        { ...tab, items: tab.items.filter((id) => id !== key) },
        key,
      )
    )
      return tab;
    return { ...tab, hidden: tab.hidden.filter((id) => id !== key) };
  }
  return { ...tab, hidden: [...tab.hidden, key] };
}
export function setShortcut(tab: SidebarTab, key: string, show: boolean) {
  const items = tab.items.filter((k) => k !== key);
  const hidden = tab.hidden.filter((k) => k !== key);
  if (!show) {
    const next = { ...tab, items, hidden };
    if (tab.sections?.[key]) {
      next.sections = { ...tab.sections };
      delete next.sections[key];
      if (!Object.keys(next.sections).length) delete next.sections;
    }
    return next;
  }
  if (!tab.items.includes(key) && !canAddSidebarItem(tab, key)) return tab;
  const slot = isSection(key)
    ? -1
    : items.findIndex((id) => isSection(id) || hidden.includes(id));
  items.splice(slot < 0 ? items.length : slot, 0, key);
  return { ...tab, items, hidden };
}
export function moveSidebarRow<T>(list: T[], from: number, to: number) {
  if (
    from === to ||
    from < 0 ||
    to < 0 ||
    from >= list.length ||
    to >= list.length
  )
    return list;
  const copy = [...list];
  copy.splice(to, 0, ...copy.splice(from, 1));
  return copy;
}
export function reorderItems(tab: SidebarTab, from: string, to: string) {
  const keys = availableItems(tab);
  const items = moveSidebarRow(keys, keys.indexOf(from), keys.indexOf(to));
  if (items === keys) return tab;
  const present = new Set(visibleItems(tab));
  return { ...tab, items, hidden: items.filter((key) => !present.has(key)) };
}

function record(input: unknown): input is Record<string, unknown> {
  return !!input && typeof input === "object" && !Array.isArray(input);
}
function unique(keys: string[]) {
  return new Set(keys).size === keys.length;
}
export function parseTab(value: unknown): SidebarTab | null {
  if (
    !record(value) ||
    !isId(value.id) ||
    typeof value.name !== "string" ||
    !value.name.trim() ||
    value.name.length > 40 ||
    /[\p{Cc}\p{Cf}]/u.test(value.name.replaceAll("\u200d", "")) ||
    !(TAB_ICONS as readonly unknown[]).includes(value.icon)
  )
    return null;
  const { items, hidden } = value;
  if (
    !Array.isArray(items) ||
    items.length > 2 * MAX_SIDEBAR_ITEMS ||
    !items.every(validItem) ||
    !unique(items) ||
    !Array.isArray(hidden) ||
    hidden.length > items.length ||
    !hidden.every((key) => items.includes(key)) ||
    !unique(hidden)
  )
    return null;
  const display: Record<string, SectionDisplay> = {};
  if (value.sections !== undefined) {
    if (!record(value.sections)) return null;
    for (const [id, option] of Object.entries(value.sections)) {
      if (!items.includes(id) || !isSection(id) || !record(option)) return null;
      const { limit, sort,chatFilter } = option;
      if(chatFilter!==undefined&&(id!=="chats"||!(chatFilter==="all"||chatFilter==="archived"||chatFilter==="agents")))return null;
      if (limit !== undefined && !SECTION_LIMITS.some((n) => n === limit))
        return null;
      if (sort !== undefined && sort !== "manual" && sort !== "edited")
        return null;
      display[id] = {
        ...(sort ? { sort } : {}),
        ...(chatFilter?{chatFilter}:{}),
        ...(limit ? { limit: limit as SectionDisplay["limit"] } : {}),
      };
    }
  }
  const sections = items.filter(isSection).length;
  const shortcuts = items.filter(
    (key) => !isSection(key) && (isLinkItem(key) || !hidden.includes(key)),
  ).length;
  if (
    sections > MAX_SIDEBAR_ITEMS ||
    shortcuts > MAX_SIDEBAR_ITEMS ||
    items.filter((key) => /^(view|rows)\//.test(key)).length > MAX_PINNED_VIEWS
  )
    return null;
  return {
    id: value.id,
    name: value.name.trim(),
    icon: value.icon as SidebarIcon,
    items,
    hidden,
    ...(Object.keys(display).length ? { sections: display } : {}),
    ...(value.customized === true ? { customized: true } : {}),
  };
}
export function parseSidebarLayout(value: unknown): PersonalSidebar | null {
  if (
    !record(value) ||
    !Array.isArray(value.tabs) ||
    !value.tabs.length ||
    value.tabs.length > MAX_SIDEBAR_TABS ||
    !Array.isArray(value.dismissed) ||
    value.dismissed.length > MAX_SIDEBAR_PRESETS ||
    !value.dismissed.every(isId) ||
    !unique(value.dismissed)
  )
    return null;
  const tabs = value.tabs
    .map(parseTab)
    .filter((tab): tab is SidebarTab => !!tab);
  if (
    tabs.length !== value.tabs.length ||
    !unique([...tabs.map((t) => t.id), ...value.dismissed])
  )
    return null;
  if (value.hideNames !== undefined && typeof value.hideNames !== "boolean")
    return null;
  return {
    tabs,
    dismissed: value.dismissed,
    ...(value.hideNames ? { hideNames: true } : {}),
  };
}
export function parseSidebarPresets(value: unknown): SidebarPreset[] | null {
  if (!Array.isArray(value) || value.length > MAX_SIDEBAR_PRESETS) return null;
  const list: SidebarPreset[] = [];
  for (const entry of value) {
    const tab = parseTab(entry);
    if (!tab || typeof entry.primary !== "boolean" || tab.customized)
      return null;
    const builtin = BUILT_IN_TABS.find((base) => base.id === tab.id);
    // Upgrade only untouched built-in definitions from the previous schema.
    // Custom tabs, personal layouts and optional preset flags stay intact.
    if (
      builtin &&
      ((tab.id === "home" && tab.items.join() === compactHome.join()) ||
        (tab.id === "chat" && tab.items.join() === "chats") ||
        (tab.id === "meetings" && tab.items.join() === "agenda"))
    ) {
      tab.items = builtin.items;
    }
    if (tab.items.some((id) => id.startsWith("thread/"))) return null;
    if (
      builtin &&
      (builtin.name !== tab.name ||
        builtin.icon !== tab.icon ||
        builtin.items.join() !== tab.items.join() ||
        tab.hidden.length ||
        tab.sections)
    )
      return null;
    list.push({ ...tab, primary: entry.primary });
  }
  const count = list.filter((t) => t.primary).length;
  if (
    !count ||
    count > MAX_SIDEBAR_TABS ||
    !unique(list.map((t) => t.id)) ||
    BUILT_IN_TABS.some((base) => !list.some((t) => t.id === base.id))
  )
    return null;
  return list;
}
export function fromPreset(preset: SidebarPreset, compact = true): SidebarTab {
  return {
    id: preset.id,
    name: preset.name,
    icon: preset.icon,
    items: compact && preset.id === "home" ? compactHome : preset.items,
    hidden: preset.hidden,
    ...(preset.sections ? { sections: preset.sections } : {}),
  };
}

/** Keep personal changes to preset tabs. Defaults are offered once, even if a
 * member later removes one. Losing a preset never erases a personal shortcut. */
export function resolveSidebar(
  stored: PersonalSidebar | null,
  presets: SidebarPreset[],
  legacy?: string | null,
): PersonalSidebar {
  const dismissed =
    stored?.dismissed.filter((id) => presets.some((p) => p.id === id)) ?? [];
  const tabs =
    stored?.tabs.map((tab) => {
      const source = presets.find((p) => p.id === tab.id);
      const compact = tab.id === "home" && tab.items.join() === compactHome.join();
      return source && !tab.customized ? fromPreset(source, compact) : tab;
    }) ?? [];
  for (const preset of presets) {
    if (tabs.length >= MAX_SIDEBAR_TABS) break;
    if (
      !preset.primary ||
      dismissed.includes(preset.id) ||
      tabs.some((t) => t.id === preset.id)
    )
      continue;
    const tab = fromPreset(preset);
    if (!stored && legacy && preset.id === "home") {
      const flags = parseSidebarSections(legacy);
      tab.items = [
        "homeLinks",
        "favorites",
        "teamspaces",
        "private",
        "recents",
        "subpages",
      ].filter((id) =>
        id === "teamspaces" || id === "private"
          ? flags.pages
          : flags[id as keyof typeof flags],
      );
      tab.customized = true;
    }
    // Add a new default next to its closest later neighbor. Existing
    // personal tabs (including deliberately reordered ones) keep their order.
    const index = presets.indexOf(preset);
    const at = tabs.findIndex(item => {
      const rank = presets.findIndex(p => p.id === item.id && p.primary);
      return rank > index;
    });
    tabs.splice(at < 0 ? tabs.length : at, 0, tab);
  }
  return { tabs, dismissed, ...(stored?.hideNames ? { hideNames: true } : {}) };
}

/** When the local owner rearranges the template, move only the default
 * slots. Keep personal tabs, hidden tabs and individually edited contents. */
export function alignPresetTabs(
  layout: PersonalSidebar,
  previous: SidebarPreset[],
  next: SidebarPreset[],
): PersonalSidebar {
  const defaults = (list: SidebarPreset[]) =>
    list.filter(item => item.primary).map(item => item.id);
  const before = defaults(previous), after = defaults(next);
  if (before.join() === after.join()) return layout;
  const visible = layout.tabs.filter(item =>
    !before.includes(item.id) || after.includes(item.id) || item.customized,
  );
  const resolved = resolveSidebar({ ...layout, tabs: visible }, next);
  if (!resolved.tabs.length) return layout;
  const commonBefore = before.filter(id => after.includes(id));
  const commonAfter = after.filter(id => before.includes(id));
  if (commonBefore.join() === commonAfter.join()) return resolved;
  const ordered = resolved.tabs.filter(t => after.includes(t.id))
    .sort((a,b) => after.indexOf(a.id)-after.indexOf(b.id));
  let position=0;
  return {...resolved, tabs:resolved.tabs.map(tab =>
    after.includes(tab.id) ? ordered[position++] : tab
  )};
}
export function addSidebarTab(layout: PersonalSidebar, tab: SidebarTab) {
  if (
    layout.tabs.length >= MAX_SIDEBAR_TABS ||
    layout.tabs.some((t) => t.id === tab.id)
  )
    return layout;
  return {
    ...layout,
    tabs: [...layout.tabs, tab],
    dismissed: layout.dismissed.filter((id) => id !== tab.id),
  };
}
export function removeSidebarTab(
  layout: PersonalSidebar,
  id: string,
  presets: SidebarPreset[],
) {
  if (layout.tabs.length === 1 || !layout.tabs.some((t) => t.id === id))
    return layout;
  return {
    ...layout,
    tabs: layout.tabs.filter((tab) => tab.id !== id),
    dismissed: presets.some((p) => p.id === id)
      ? [...layout.dismissed, id]
      : layout.dismissed,
  };
}
export function replaceSidebarTab(
  layout: PersonalSidebar,
  tab: SidebarTab,
  customized = true,
) {
  return {
    ...layout,
    tabs: layout.tabs.map((t) =>
      t.id !== tab.id ? t : { ...tab, customized },
    ),
  };
}
export function blankSidebarTab(id: string, name: string): SidebarTab {
  return { id, name, icon: "folder", items: [], hidden: [] };
}

/** Insert before or after a preset, or at the end of an empty group. */
export function movePreset(
  list: SidebarPreset[],
  id: string,
  primary: boolean,
  target?: string,
  after = false,
) {
  const from = list.find((item) => item.id === id);
  if (!from || target === id) return list;
  const rest = list.filter((p) => p.id !== id);
  const group = rest.filter((p) => p.primary === primary);
  const position = target
    ? group.findIndex((p) => p.id === target)
    : group.length;
  if (position < 0) return list;
  group.splice(position + (after ? 1 : 0), 0, { ...from, primary });
  const others = rest.filter((p) => p.primary !== primary);
  const next = primary ? [...group, ...others] : [...others, ...group];
  const total = next.filter((p) => p.primary).length;
  return total > 0 && total <= MAX_SIDEBAR_TABS ? next : list;
}

/** Keep the shortcut and section rows in their own groups. Moving a row
 * cannot silently remove it when another tab has reached its limit. */
export function addSidebarRow(tab: SidebarTab, id: string): SidebarTab {
  if (visibleItems(tab).includes(id) || !validItem(id)) return tab;
  const next = setShortcut(tab, id, true);
  return parseTab(next) ? next : tab;
}

export function moveSidebarItem(
  layout: PersonalSidebar,
  id: string,
  source: string,
  target: string,
) {
  const from = layout.tabs.find((t) => t.id === source);
  const to = layout.tabs.find((t) => t.id === target);
  if (!from || !to || from === to || !visibleItems(from).includes(id))
    return layout;
  let next = addSidebarRow(to, id);
  if (next === to) return layout;
  if (from.sections?.[id])
    next = { ...next, sections: { ...next.sections, [id]: from.sections[id] } };
  return replaceSidebarTab(
    replaceSidebarTab(layout, setShortcut(from, id, false)),
    next,
  );
}

export function displayFor(tab: SidebarTab, id: string) {
  const defaults =
    id === "favorites" ? 100 : id === "private" ? 20 : id === "chats" ? 50 : id==="agents"?5:10;
  return { limit: defaults, sort: "manual" as const, ...tab.sections?.[id] };
}

export function sidebarTabNumber(
  e: Pick<
    KeyboardEvent,
    "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "isComposing" | "key"
  >,
) {
  if (
    !e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.shiftKey ||
    e.isComposing ||
    !/^[1-6]$/.test(e.key)
  )
    return -1;
  return Number(e.key) - 1;
}
