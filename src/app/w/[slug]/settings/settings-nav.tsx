import { t } from "@/lib/i18n";

export type SettingsGroup = "Workspace" | "Content" | "Account & privacy" | "Developers";

export type SettingsNavItem = {
  href: string;
  label: string;
  description: string;
  /** True for the settings index, whose href prefixes every other section. */
  exact: boolean;
  /** Logical section in the settings rail. */
  group: SettingsGroup;
};

/** Canonical path for the settings index (`/w/[slug]/settings`). */
export function settingsPath(slug: string): string {
  return `/w/${slug}/settings`;
}

/** Canonical path for one settings section. */
export function settingsSectionPath(slug: string, section: string): string {
  return `${settingsPath(slug)}/${section}`;
}

/** Whether `pathname` is inside `href`; `exact` pins the index to itself. */
export function isActiveSettingsPath(
  pathname: string,
  href: string,
  exact = false,
): boolean {
  if (!href) return false;
  return exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
}

/** The sections of settings every member can reach, in render order. */
export function settingsNavItems(slug: string, locale: string): SettingsNavItem[] {
  return [
    {
      href: settingsPath(slug),
      label: t(locale, "general"),
      description: "This workspace's name, icon and your role.",
      exact: true,
      group: "Workspace",
    },
    {
      href: settingsSectionPath(slug, "billing"),
      label: "Plan & billing",
      description: "The current plan, its limits and an upgrade preview.",
      exact: false,
      group: "Workspace",
    },
    {
      href: settingsSectionPath(slug, "move"),
      label: "Move pages",
      description: "Move a page subtree into another workspace.",
      exact: false,
      group: "Workspace",
    },
    {
      href: settingsSectionPath(slug, "prompts"),
      label: "Prompt library",
      description: "Reusable prompts with {{variable}} placeholders.",
      exact: false,
      group: "Content",
    },
    {
      href: settingsSectionPath(slug, "import"),
      label: "Import",
      description: "Bring in Notion, CSV, Markdown, Trello and more.",
      exact: false,
      group: "Content",
    },
    {
      href: settingsSectionPath(slug, "notifications"),
      label: t(locale, "notifications"),
      description: "Choose which events reach you and how they are batched.",
      exact: false,
      group: "Account & privacy",
    },
    {
      href: settingsSectionPath(slug, "data"),
      label: "Data & privacy",
      description: "Export or erase your personal data (GDPR).",
      exact: false,
      group: "Account & privacy",
    },
    {
      href: settingsSectionPath(slug, "tokens"),
      label: t(locale, "apiTokens"),
      description: "Create and revoke scoped REST API tokens.",
      exact: false,
      group: "Developers",
    },
  ];
}

export type SettingsAccess = { manage: boolean; directory: boolean; local: boolean; codex?: boolean; oneDrive?: boolean };

/** The local index shares these small panes. All other destinations need
 * an RSC navigation to load their own data, including after a deep link. */
export const quickSettings = ["profile", "preferences", "general", "ai", "meetings", "emoji", "notifications", "import", "sidebar", "onedrive"];
export function sharesSettingsIndex(local:boolean, from:string, to:string) {
  return !local || (quickSettings.includes(from) && quickSettings.includes(to));
}
export type SettingsEntry = { id: string; href: string; label: string };
export type SettingsSection = { label: string; items: SettingsEntry[] };

/** Augment the routable sections with the panels provided on the index page.
 * This is only navigation. The layout and each server page check access. */
export function settingsGroups(slug: string, locale: string, access: SettingsAccess): SettingsSection[] {
  const base = settingsPath(slug);
  const children = settingsNavItems(slug, locale);
  function item(id: string, label: string): SettingsEntry {
    const route = id === "general" ? base : settingsSectionPath(slug, id);
    const child = children.find(entry => entry.href === route);
    if (child) return { id, href: child.href, label: child.label };
    return { id, label, href: id === "audit" || id === "sidebar" ? route : base + "?section=" + id };
  }
  if (access.local) {
    const zh = locale.startsWith("zh");
    return [
      { label: "Account", items: [
        item("profile", zh ? "个人资料" : "My profile"),
        item("preferences", "Preferences"),
        item("notifications", "Notifications"),
        item("data", "Data & privacy"),
      ] },
      { label: "Workspace", items: [
        { ...item("general", "General"), href: base + "?section=general" },
        ...(access.manage ? [item("labels", "Labels")] : []),
        item("move", "Move pages"),
        ...(access.manage ? [item("sidebar", "Sidebar")] : []),
        item("import", "Import"),
        ...(access.oneDrive && access.manage ? [item("onedrive", zh ? "OneDrive 同步" : "OneDrive sync")] : []),
      ] },
      { label: zh ? "功能" : "Features", items: [
        item("ai", "Jarvis"),
        item("meetings", "Meeting notes"),
        item("connections", "Connections"),
        item("prompts", "Prompt library"),
        item("tokens", "API tokens"),
        item("emoji", "Emoji"),
      ] },
      ...(access.manage ? [{ label: zh ? "更多" : "More", items: [
        item("activity", "Analytics"),
        item("audit", "Audit log"),
      ] }] : []),
    ];
  }
  return [
    { label: "Account", items: [
      item("preferences", "Preferences"),
      item("notifications", "Notifications"),
      ...(!access.local ? [item("security", "Account security")] : []),
      item("data", "Data & privacy"),
    ] },
    { label: "Workspace", items: [
      item("general", "General"),
      ...(access.directory ? [item("members", "People")] : []),
      ...(access.manage ? [item("sidebar", "Sidebar"), item("teamspaces", "Teamspaces"), item("labels", "Labels")] : []),
      item("ai", "Jarvis"),
      item("prompts", "Prompt library"),
      item("import", "Import"),
      item("move", "Move pages"),
      item("billing", "Plan & billing"),
    ] },
    { label: "Connections", items: [
      item("connections", "Connections"),
      item("tokens", "API tokens"),
      ...(access.manage ? [item("email", "Email")] : []),
      ...(access.manage && !access.local ? [item("sso", "Single sign-on")] : []),
    ] },
    ...(access.manage ? [{ label: "Activity", items: [
      item("activity", "Analytics"),
      item("audit", "Audit log"),
    ] }] : []),
  ];
}

export function activeSettingsEntry(
  groups: SettingsSection[], path: string, section: string | null,
): SettingsEntry {
  const entries = groups.flatMap(group => group.items);
  const general = entries.find(entry => entry.id === "general")!;
  const base = general.href.split("?")[0];
  if (path === base) {
    if (!section && general.href !== base) return entries.find(entry => entry.id === "preferences") ?? general;
    const localIndex = general.href !== base;
    return entries.find(entry => entry.id === section && (
      entry.href.includes("?section=") || (localIndex && quickSettings.includes(entry.id))
    )) ?? general;
  }
  if (path.startsWith(base + "/sso/")) {
    return entries.find(entry => entry.id === "sso") ?? general;
  }
  return entries.find(entry => entry.id !== "general" && isActiveSettingsPath(path, entry.href)) ?? general;
}

/** History state can be restored from disk or changed by the page. Only let
 * a reloaded settings window close onto the workspace it was opened from. */
export function settingsReturnPath(slug:string, raw:unknown):string {
  const root="/w/"+slug;
  if(typeof raw!=="string"||!raw.startsWith(root))return root;
  try {
    const href=new URL(raw,"http://localhost");
    if(href.origin!=="http://localhost"||!isActiveSettingsPath(href.pathname,root)||
      isActiveSettingsPath(href.pathname,settingsPath(slug)))return root;
    return href.pathname+href.search+href.hash;
  }catch{return root}
}
