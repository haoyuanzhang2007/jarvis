/**
 * Sidebar section visibility, kept pure so the dialog's persistence and the
 * "reset" path share one contract (and so it is testable outside the DOM).
 */

export const SIDEBAR_SECTIONS_STORAGE_KEY = "latent:sidebar-sections";

export type SidebarSectionId = "homeLinks" | "favorites" | "pages" | "recents" | "subpages";

export type SidebarSectionVisibility = Record<SidebarSectionId, boolean>;

export const SIDEBAR_SECTIONS: readonly {
  id: SidebarSectionId;
  label: string;
  description: string;
}[] = [
  {
    id: "homeLinks",
    label: "Home shortcuts",
    description: "Home, projects, tickets and other quick links.",
  },
  {
    id: "favorites",
    label: "Favorites",
    description: "Pages and databases you starred.",
  },
  {
    id: "pages",
    label: "Pages",
    description: "Teamspaces and private pages.",
  },
  {
    id: "recents", label: "Recents", description: "Pages you opened on this device.",
  },
  {
    id: "subpages", label: "Sub-pages", description: "Children of the current page.",
  },
];

export const DEFAULT_SIDEBAR_SECTIONS: SidebarSectionVisibility = Object.freeze({
  homeLinks: false,
  recents: false,
  subpages: false,
  favorites: true,
  pages: true,
});

/** Parse persisted JSON; unknown/missing keys fall back to their defaults. */
export function parseSidebarSections(raw: string | null): SidebarSectionVisibility {
  if (!raw) return { ...DEFAULT_SIDEBAR_SECTIONS };
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return { ...DEFAULT_SIDEBAR_SECTIONS };
    const record = value as Record<string, unknown>;
    return {
      homeLinks: record.homeLinks === true,
      recents: record.recents === true,
      subpages: record.subpages === true,
      favorites: record.favorites !== false,
      pages: record.pages !== false,
    };
  } catch {
    return { ...DEFAULT_SIDEBAR_SECTIONS };
  }
}

/** Flip one section and return a fresh record. */
export function toggleSidebarSection(
  current: SidebarSectionVisibility,
  id: SidebarSectionId,
): SidebarSectionVisibility {
  return { ...current, [id]: !current[id] };
}

/** Whether any section is visible (drives the empty-state hint). */
export function hasVisibleSidebarSection(current: SidebarSectionVisibility): boolean {
  return Object.values(current).some(Boolean);
}
