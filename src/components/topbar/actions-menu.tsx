"use client";

import { HIGH_CONTRAST_KEY, useDevicePreference, writePreference } from "@/components/device-preferences";

/** The desktop page menu keeps the common actions at the top. Search also
 * reaches actions inside the appearance and secondary menus. */
import { useMenuPresence } from "./menu-presence";
import { PageActionTip } from "@/components/ui/tooltip";
import { ActionFlyout, type ActionBranch as SubmenuSpec, type ActionChoice } from "./action-flyout";
import { useInlineMode, usePageDiscussionDisplay, usePageOutlineDisplay } from "../discussions/display";
import { useInstructionActions } from "./instruction-actions";
import { PageMovePicker } from "../page-move-picker";
import {useWorkspacePages} from "../workspace-pages";
import { liveEditors } from "@/lib/live-pages";
import {presentPage} from "@/lib/presentation";
import { desktopLabel } from "@/lib/desktop-locale";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTheme } from "next-themes";
import {
  Accessibility, ArrowLeft, ArrowRightFromLine, ArrowRightLeft, Bell,
  ChevronRight, Clipboard, Copy, Download, FileInput, History, Languages,
  Link2, Lock, LockOpen, MoreHorizontal, MoveHorizontal, PencilLine, Plug,
  Search, Share2, SlidersHorizontal, Sparkles, Trash2, Type, Undo2, Upload, Users,
  Presentation, ChartNoAxesCombined, type LucideIcon, ListTree, MessageCircle, MessageSquare, PanelsTopLeft,
} from "lucide-react";
import { useIsMac } from "@/lib/use-is-mac";
import { cn } from "@/lib/utils";
import { Z } from "@/lib/design-tokens";
import {
  floatingStyle,
  placeFloating,
  type Placement,
} from "@/lib/floating";
import { Switch } from "@/components/ui/switch";
import { Radio, RadioGroup } from "@/components/ui/radio";
import { Select, type SelectOption } from "@/components/ui/select";
import { Section } from "@/components/ui/section";
import { Separator } from "@/components/ui/separator";
import { LOCALES, t } from "@/lib/i18n";
import { localTime } from "@/lib/time";
import {
  searchMenuItems,
  formatFooterTime,
  formatShortcut,
  groupMenuItems,
  visibleMenuItems,
  type MenuItem,
} from "@/lib/actions-menu";
import {
  PAGE_FONTS,
  parseAppearance,
  type PageAppearance,
  type PageFont,
  type PageLineSpacing,
} from "@/lib/page-appearance";
import {
  DEFAULT_COVER_POSITION,
  formatObjectPosition,
  type CoverPosition,
} from "@/lib/cover-position";
import {
  GRADIENTS,
  type StoredCover as ResolvedCover,
  decodeCover as readCover,
  encodeCover as writeCover,
  validateCover,
  type CoverValue,
  type GradientId,
} from "@/lib/page-cover";
export { readCover, writeCover, type ResolvedCover };
export { splitCoverCss } from "@/lib/page-cover";
import { PAGE_ICON_EMOJI, isEmoji, isImageIcon } from "@/lib/page-icon";
import { isImage, uploadFile } from "@/lib/upload-client";
import { computeStats, type TextBlock } from "@/lib/text-stats";
import {
  AUDIT_RULES,
  auditDocument,
  summarizeAudit,
  type A11yBlock,
  type AuditCode,
} from "@/lib/a11y-audit";
import type { PageMenuData } from "@/server/actions/page-menu";
import {
  focusableSelector,
  resolveReturnTarget,
  trapPlan,
  type Focusable,
  type FocusPlan,
} from "@/lib/focus-trap";
import {
  HIGH_CONTRAST_TOKENS,
  contrastRatio,
  type ContrastTheme,
} from "@/lib/high-contrast";

/**
 * Icon and cover catalogs are owned by `page-icon.ts` / `page-cover.ts`; the
 * menu only re-exports the legacy names so existing callers (page-title) keep
 * working. The extra legacy emoji are additive — no picker option is dropped.
 */
const LEGACY_EMOJIS: readonly string[] = [
  "📄", "📝", "📌", "📚", "🗂️", "✅", "💡", "🚀", "🎯", "🔥", "⭐", "🧠",
  "🗓️", "🎨", "📊", "🔖", "🧩", "🛠️", "🌱", "☕", "🎧", "🏷️", "🔬", "🧪",
];

export const EMOJIS: readonly string[] = Object.freeze(
  Array.from(new Set<string>([...LEGACY_EMOJIS, ...PAGE_ICON_EMOJI])),
);

/** Gradient presets as CSS values, straight from the persisted catalog. */
export const COVERS: readonly string[] = Object.freeze(Object.values(GRADIENTS));

/** Stable preset ids, in catalog order. */
const GRADIENT_IDS = Object.keys(GRADIENTS) as GradientId[];

/**
 * Presentation-only gradient previews built from the tag token palette
 * (`--tag-<hue>-*`), so the swatches emit token vars instead of the catalog's
 * raw hex. The *persisted* value still comes from `coverCss`/{@link writeCover}
 * (so it round-trips with `page-title.tsx`); only this menu's preview is
 * re-coloured, and each hue is the closest tag token to the preset it replaces.
 */
export const COVER_GRADIENT_TOKENS: Record<GradientId, string> = {
  graphite: "linear-gradient(var(--tag-gray-bd), var(--tag-gray-bd))",
  clay: "linear-gradient(var(--tag-brown-bd), var(--tag-brown-bd))",
  apricot: "linear-gradient(var(--tag-orange-bd), var(--tag-orange-bd))",
  wheat: "linear-gradient(var(--tag-yellow-bd), var(--tag-yellow-bd))",
  sage: "linear-gradient(var(--tag-green-bd), var(--tag-green-bd))",
  cornflower: "linear-gradient(var(--tag-blue-bd), var(--tag-blue-bd))",
  iris: "linear-gradient(var(--tag-purple-bd), var(--tag-purple-bd))",
  rose: "linear-gradient(var(--tag-pink-bd), var(--tag-pink-bd))",
  ocean:
    "linear-gradient(120deg, var(--tag-blue-bg) 0%, var(--tag-teal-bd) 100%)",
  sunset:
    "linear-gradient(120deg, var(--tag-yellow-bg) 0%, var(--tag-orange-bd) 100%)",
  sky: "linear-gradient(120deg, var(--tag-blue-bg) 0%, var(--tag-teal-bg) 100%)",
  lime: "linear-gradient(120deg, var(--tag-green-bg) 0%, var(--tag-teal-bd) 100%)",
  candy:
    "linear-gradient(120deg, var(--tag-pink-bg) 0%, var(--tag-purple-bd) 100%)",
  blush:
    "linear-gradient(120deg, var(--tag-red-bg) 0%, var(--tag-pink-bd) 100%)",
  mint: "linear-gradient(120deg, var(--tag-green-bg) 0%, var(--tag-teal-bg) 100%)",
  lavender:
    "linear-gradient(120deg, var(--tag-purple-bg) 0%, var(--tag-blue-bd) 100%)",
};

/** Token-only preview for a gradient preset (see {@link COVER_GRADIENT_TOKENS}). */
export function coverPreviewCss(gradientId: GradientId): string {
  return COVER_GRADIENT_TOKENS[gradientId];
}

/** Preset focal points offered by the position grid. */
export const POSITION_PRESETS: readonly {
  label: string;
  position: CoverPosition;
}[] = [
  { label: "Top left", position: { x: 0, y: 0 } },
  { label: "Top", position: { x: 50, y: 0 } },
  { label: "Top right", position: { x: 100, y: 0 } },
  { label: "Left", position: { x: 0, y: 50 } },
  { label: "Center", position: { x: 50, y: 50 } },
  { label: "Right", position: { x: 100, y: 50 } },
  { label: "Bottom left", position: { x: 0, y: 100 } },
  { label: "Bottom", position: { x: 50, y: 100 } },
  { label: "Bottom right", position: { x: 100, y: 100 } },
];

/**
 * Human labels for every `PAGE_FONTS` preset. Kept next to the picker rather
 * than in the engine: the catalog is the single source of truth for *which*
 * presets exist (and their order), while display copy stays a presentation
 * concern. The picker is derived from `PAGE_FONTS`, so a preset added to the
 * engine surfaces here without editing this component.
 */
export const FONT_LABELS: Record<PageFont, string> = {
  default: "Default",
  serif: "Serif",
  sans: "Sans",
  mono: "Mono",
  literata: "Literata",
  newsreader: "Newsreader",
};

export const FONT_OPTIONS: { id: PageFont; label: string }[] = PAGE_FONTS.map(
  (id) => ({
    id,
    label: FONT_LABELS[id],
  }),
);

/** `<Select>` rows for the font picker, derived from {@link FONT_OPTIONS}. */
export const FONT_SELECT_OPTIONS: SelectOption[] = FONT_OPTIONS.map((option) => ({
  value: option.id,
  label: option.label,
}));

export const LINE_SPACING_OPTIONS: { id: PageLineSpacing; label: string }[] = [
  { id: "tight", label: "Tight" },
  { id: "normal", label: "Normal" },
  { id: "loose", label: "Loose" },
];

const EXPORTS = [
  { format: "md", label: "Markdown (.md)" },
  { format: "json", label: "JSON (.json)" },
  { format: "html", label: "HTML (.html)" },
  { format: "pdf", label: "PDF (.pdf)" },
];

/**
 * "Accessibility check" is owned by this component rather than
 * `lib/actions-menu.ts`: the canonical item list is an engine other surfaces
 * depend on, so the extra entry is appended additively here instead of editing
 * it. It sits in the `insights` group so it renders beside "Updates &
 * analytics" / "Version history" and still matches the live search box.
 */
const A11Y_CHECK_ITEM: MenuItem = {
  id: "a11y-check",
  label: "Accessibility check",
  group: "insights",
  kind: "action",
  keywords: ["a11y", "accessibility", "audit", "screen reader", "wcag"],
};

/** Flatten a `RichText` value to plain text; marks/attrs are not retained. */
function auditText(value: TextBlock["text"]): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    const parts = value
      .map(auditText)
      .filter((part): part is string => typeof part === "string" && part !== "");
    return parts.length > 0 ? parts.join(" ") : undefined;
  }
  if (value && typeof value === "object") {
    if (typeof value.text === "string") return value.text;
    if (Array.isArray(value.content)) {
      const parts = value.content
        .map(auditText)
        .filter((part): part is string => typeof part === "string" && part !== "");
      return parts.length > 0 ? parts.join(" ") : undefined;
    }
  }
  return undefined;
}

/**
 * Project the text-stats block tree into the audit's `A11yBlock` shape. The
 * projection is structural only — `TextBlock` deliberately drops `attrs`,
 * `marks` and heading levels — so ids are synthesised from the node path and
 * `image` nodes are omitted: their `alt` is unknowable here, and flagging every
 * image as missing alt text would be a false positive (see report follow-ups).
 */
function toAuditBlocks(
  blocks: readonly TextBlock[],
  path = "0",
): A11yBlock[] {
  const result: A11yBlock[] = [];
  blocks.forEach((block, index) => {
    if (!block || typeof block.type !== "string") return;
    if (block.type === "image") return;
    const id = `${path}-${index}`;
    const children = block.children ? toAuditBlocks(block.children, id) : [];
    const text = auditText(block.text);
    result.push({
      id,
      type: block.type,
      ...(text !== undefined ? { text } : {}),
      ...(children.length > 0 ? { children } : {}),
    });
  });
  return result;
}

const LIST_ID = "actions-menu-list";
const SUBMENU_ID = "actions-menu-submenu";
/** Design bounds of the actions popover itself. */
const MENU_WIDTH = 256;
const MENU_MAX_HEIGHT = 690;

const actionIcons: Record<string, LucideIcon> = {
  present: Presentation, "copy-link": Link2, "copy-contents": Clipboard, duplicate: Copy, "move-to": ArrowRightFromLine,
  trash: Trash2, "small-text": Type, "full-width": MoveHorizontal,
  "use-ai": Sparkles, suggest: PencilLine, translate: Languages, undo: Undo2, import: FileInput,
  export: Download, updates: ChartNoAxesCombined, history: History, notify: Bell,
  connections: Plug, "workspace-move": ArrowRightLeft, "teamspace-move": Users, "share-access": Share2,
  "a11y-check": Accessibility, "editing-controls": SlidersHorizontal, appearance: SlidersHorizontal, more: MoreHorizontal,
  outline: ListTree, "inline-comments": MessageSquare, "page-discussions": MessageCircle,
  customize: PanelsTopLeft,
};

function shortcutLabel(shortcut: string, isMac: boolean) {
  const label = formatShortcut(shortcut);
  return isMac ? label.replace("Ctrl+", "⌘").replace("Alt+", "⌥").replace("Shift+", "⇧") : label;
}

const primaryFonts: PageFont[] = ["default", "serif", "mono"];

/** Placement used before the trigger has been measured (SSR / first paint). */
const MENU_FALLBACK_PLACEMENT: Placement = {
  top: 48,
  left: 0,
  side: "bottom",
  flipped: false,
  cramped: false,
  maxHeight: MENU_MAX_HEIGHT,
};

/**
 * localStorage key for the persisted high-contrast preference. The value is
 * `"1"` (on) / `"0"` (off); the class it toggles on the document root, and the
 * token set that class activates, are the ones mirrored by
 * `src/lib/high-contrast.ts` (`HIGH_CONTRAST_TOKENS`).
 */
export { HIGH_CONTRAST_KEY };

/* ------------------------------------------------------------------------- *
 * Focus management (shared kernel: @/lib/focus-trap)
 *
 * The Actions dialog is hand-rolled — it bypasses `ui/dialog` — so it owns its
 * own Tab trap: every browser-tabbable control inside the dialog is mapped to a
 * `Focusable` descriptor, `trapPlan` decides the next stop (wrapping at the
 * ends), and `resolveReturnTarget` restores focus to the invoking control when
 * the dialog closes. Escape keeps its existing handling (see the keydown
 * effect below).
 * ------------------------------------------------------------------------- */

/**
 * Tab / Shift+Tab plan for the Actions dialog, delegated to the shared
 * `@/lib/focus-trap` kernel. `activeId` is the id of the currently focused
 * stop (`null` when focus is outside the ring, which enters at the first stop —
 * the last on Shift+Tab). A `null` result means "nothing to trap"; the browser
 * keeps the default Tab move.
 */
export function planActionsMenuTab(
  stops: readonly Focusable[],
  { activeId = null, shift = false }: { activeId?: string | null; shift?: boolean } = {},
): FocusPlan | null {
  return trapPlan(stops, {
    initial: activeId === null ? null : { id: activeId },
    shift,
  });
}

/** The dialog's real tabbable elements, tagged with their index as the id. */
function actionsMenuStops(root: HTMLElement): {
  stops: Focusable[];
  nodes: HTMLElement[];
} {
  const nodes = Array.from(root.querySelectorAll<HTMLElement>(focusableSelector));
  const stops = nodes.map((element, index) => ({
    id: String(index),
    disabled:
      element.hasAttribute("disabled") ||
      element.getAttribute("aria-disabled") === "true",
    hidden: element.hidden || element.getAttribute("aria-hidden") === "true",
    tabIndex: element.tabIndex,
  }));
  return { stops, nodes };
}

export type NotifyLevel = "all" | "mentions" | "none";
export type ActionsMenuToggleKey = "smallText" | "fullWidth" | "locked";

/**
 * The payload a toggled row hands back: either the page-appearance patch (when
 * the engine is wired) or the legacy `onToggle` key. Both shapes are exactly
 * what the component already called — this just makes the mapping pure.
 */
export type ToggleAction =
  | { kind: "appearance"; patch: Partial<PageAppearance> }
  | { kind: "toggle"; key: ActionsMenuToggleKey };

/**
 * Map a toggle row id (`small-text` / `full-width` / `lock`) to its payload.
 * `smallText` is the resolved *current* state: the page-appearance path flips
 * it (the new patch is the opposite size), the legacy path reports the key and
 * lets `onToggle` do the flip. Returns `null` for a non-toggle id.
 */
export function resolveToggleAction(
  id: string,
  { smallText, hasAppearance }: { smallText: boolean; hasAppearance: boolean },
): ToggleAction | null {
  switch (id) {
    case "small-text":
      return hasAppearance
        ? {
            kind: "appearance",
            patch: { fontSize: smallText ? "default" : "small" },
          }
        : { kind: "toggle", key: "smallText" };
    case "full-width":
      return { kind: "toggle", key: "fullWidth" };
    case "lock":
      return { kind: "toggle", key: "locked" };
    default:
      return null;
  }
}

type ActionsMenuProps = {
  pageId: string;
  title: string;
  editable: boolean;
  /** UI locale for the menu's accessible names; defaults to English. */
  locale?: string;
  font: string;
  fullWidth: boolean;
  smallText: boolean;
  locked: boolean;
  cover: string | null;
  data: PageMenuData | null;
  notifyLevel: NotifyLevel;
  /** The workspace this page belongs to: an uploaded cover is filed under it. */
  workspaceId: string;
  /** Resolved page appearance; falls back to the legacy font/smallText props. */
  appearance?: PageAppearance;
  /** Document block tree for the text-stats footer, when available. */
  content?: TextBlock[];
  workspaces: { id: string; name: string; slug: string }[];
  teamspaces: { id: string; name: string; icon: string | null }[];
  onOpening: () => void;
  onToggle: (key: ActionsMenuToggleKey) => void;
  onStyle: (font: string) => void;
  /** Preferred appearance handler (partial patch); onStyle is the fallback. */
  onAppearance?: (patch: Partial<PageAppearance>) => void;
  onCopyLink: () => void;
  onCopyContents: () => void;
  onDuplicate: () => void;
  onMoveTo: (targetId: string | null) => void;
  onTrash: () => void;
  onUndo: () => void;
  onImport: () => void;
  onVersionHistory: () => void;
  onExport?: () => void;
  onInsights?: () => void;
  onNotify: (level: NotifyLevel) => void;
  onWorkspaceMove: (workspaceId: string) => void;
  onMoveTeamspace: (teamspaceId: string | null) => void;
  onShareAccess: () => void;
  onChatPrompt: (prompt: string, mode?: "suggest") => void;
  onPickIcon: (emoji: string) => void;
  onPickCover: (cover: string | null) => void;
};

export function ActionsMenu(props: ActionsMenuProps) {
  const {
    pageId,
    title,
    editable,
    locale = "en",
    font,
    smallText,
    fullWidth,
    locked,
    cover,
    data,
    notifyLevel,
    workspaceId,
    appearance,
    content,
    workspaces,
    teamspaces,
    onOpening,
    onToggle,
    onStyle,
    onAppearance,
    onCopyLink,
    onCopyContents,
    onDuplicate,
    onMoveTo,
    onTrash,
    onUndo,
    onImport,
    onVersionHistory,
    onExport,
    onInsights,
    onNotify,
    onWorkspaceMove,
    onMoveTeamspace,
    onShareAccess,
    onChatPrompt,
    onPickIcon,
    onPickCover,
  } = props;

  const [open, setOpen] = useState(false);
  const present = useMenuPresence(open ? true : null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const isMac = useIsMac();
  const [view, setView] = useState<
    "main" | "customize" | "accessibility" | "updates" | "move"
  >("main");
  const [submenu, setSubmenu] = useState<{
    id: string;
    focus: boolean;
  } | null>(null);
  const submenuDelay = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function cancelHover() { clearTimeout(submenuDelay.current); }
  useEffect(() => () => clearTimeout(submenuDelay.current), []);
  /** Collision-aware placement of the actions popover (resolved while open). */
  const [menuPlacement, setMenuPlacement] = useState<Placement | null>(null);
  // The persisted cover string is re-read through the page-cover engine: the
  // tagged value says which swatch is active and how the banner paints, while
  // the focal point is the cover position carried after the CSS value.
  const storedCover = useMemo(() => readCover(cover), [cover]);
  const [coverPosition, setCoverPosition] = useState<CoverPosition>(
    () => readCover(cover)?.position ?? { ...DEFAULT_COVER_POSITION },
  );
  const { setTheme, theme, resolvedTheme } = useTheme();
  const highContrast = useDevicePreference(HIGH_CONTRAST_KEY) === "1";

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const invokerRef = useRef<HTMLElement | null>(null);
  const liRefs = useRef<Record<string, HTMLLIElement | null>>({});
  const [inline, changeInline] = useInlineMode(pageId);
  const [pageDiscussions, changePageDiscussions] = usePageDiscussionDisplay(pageId);
  const [outline, changeOutline] = usePageOutlineDisplay(pageId);
  // ---- data model ---------------------------------------------------------
  const chinese = locale.startsWith("zh");
  const pages = useWorkspacePages();
  const userPage=pages.get(pageId);
  const instructionActions = useInstructionActions(workspaceId, pageId, locale, () => closeAll());
  const personalMenu = Boolean(onExport);
  const baseItems = useMemo(
    () => ([
      ...visibleMenuItems({ editable, locked })
        .filter((item) => {
          if (item.kind === "disabled") return false;
          if (personalMenu && (item.id === "share-access" || item.id === "connections" || item.id === "copy-link")) return false;
          if (item.id === "suggest") return editable && !locked && userPage?.type !== "DATABASE";
          if (item.id === "workspace-move") return workspaces.length > 0;
          if (item.id === "teamspace-move") return teamspaces.length > 0;
          return true;
        })
        // The Lock toggle is state-dependent: the same canonical row reads
        // "Lock page" when unlocked and "Unlock page" when locked. The label is
        // resolved here (not in `lib/actions-menu.ts`) so the engine's item list
        // stays static; only the presentation reacts to `locked`. Both spellings
        // are added as keywords so the row stays findable in either state.
        .map((item): MenuItem =>
          item.id === "export" && personalMenu ? { ...item, kind: "action" } :
          item.id === "lock"
            ? {
                ...item,
                label: locked ? "Unlock page" : "Lock page",
                keywords: Array.from(
                  new Set([...(item.keywords ?? []), "lock", "unlock"]),
                ),
              }
            : item,
        ),
      A11Y_CHECK_ITEM,
      ...(personalMenu ? [{ id: "editing-controls", kind: "action", group: "style", label: "Editing controls",
        keywords: ["autocorrect", "undo", "editor", "自动更正", "撤销", "编辑"] }] : []),
      { id: "appearance", kind: "submenu", group: "style", label: "Appearance & layout",
        keywords: ["font", "layout", "appearance", "style", "字体", "样式", "自定义页面"] },
      { id: "outline", kind: "toggle", group: "style", label: "Table of contents",
        keywords: ["outline","toc","目录"] },
      { id: "page-discussions", kind: "toggle", group: "style", label: "Page discussions" },
      { id: "inline-comments", kind: "submenu", group: "style", label: "Inline comments",
        keywords: ["minimal", "default", "批注", "精简"] },
      ...(userPage?.type === "DATABASE" ? [] : [{ id: "present", kind:"action", group:"organize", label:"Present", shortcut:"ctrl+alt+p", keywords:["slide","presentation","演示","幻灯片"] }]),
      { id: "more", kind: "submenu", group: "organize", label: "More" },
    ] as MenuItem[]).map((item): MenuItem => !locale.startsWith("zh") ? item : {
      ...item,
      label: desktopLabel(locale, item.label),
      hint: item.hint && desktopLabel(locale, item.hint),
      keywords: [...(item.keywords ?? []), item.label],
    }),
    [locale, editable, locked, workspaces.length, teamspaces.length, userPage?.type, personalMenu],
  );
  const byId = useMemo(() => new Map(baseItems.map((item) => [item.id, item])), [baseItems]);
  const groups = useMemo(() => {
    if (query.trim()) return groupMenuItems(searchMenuItems(query, baseItems));
    const sections = [
      ["copy-link", "copy-contents", "duplicate", "move-to", "history", "updates"],
      ["appearance"],
      ["use-ai"],
      ["editing-controls", "suggest", "notify"],
      ["lock", "trash"],
      ["more"],
    ];
    return sections.map((ids) => ({
      items: ids.map((id) => byId.get(id)).filter((item): item is MenuItem => !!item),
    })).filter((group) => group.items.length);
  }, [query, baseItems, byId]);
  const flat = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  const indexOf = useMemo(
    () => new Map(flat.map((item, index) => [item.id, index])),
    [flat],
  );
  const active = activeIndex >= 0 && activeIndex < flat.length ? activeIndex : -1;
  const activeItem = active >= 0 ? flat[active] : null;
  useEffect(() => {
    if (!activeItem || !open) return;
    const item = liRefs.current[activeItem.id];
    const list = item?.parentElement;
    if (!item || !list) return;
    const row = item.getBoundingClientRect();
    const box = list.getBoundingClientRect();
    if (row.top < box.top) list.scrollTop -= box.top - row.top;
    else if (row.bottom > box.bottom) list.scrollTop += row.bottom - box.bottom;
  }, [activeItem, open]);

  // One resolved appearance drives every style control. When the caller wires
  // the page-appearance engine it wins; otherwise the legacy font/smallText
  // props are parsed through the same sanitizer so both paths behave alike.
  const resolvedAppearance = useMemo<PageAppearance>(
    () =>
      appearance ??
      parseAppearance({
        fontSize: smallText ? "small" : "default",
        font,
        lineSpacing: "normal",
      }),
    [appearance, smallText, font],
  );

  // text-stats is the preferred tally; the server's formatWordStats number is
  // only a fallback while (or when) the document is unavailable.
  const pageStats = useMemo(
    () => (present && content ? computeStats(content) : null),
    [content, present],
  );
  const statWords = pageStats?.words ?? data?.stats.words ?? 0;
  const statReading = pageStats
    ? pageStats.readingTimeLabel
    : (data?.stats.reading ?? "less than a minute");

  // The accessibility check runs the pure audit engine over the same block
  // tree the footer stats use; it never throws and never blocks, so a missing
  // or malformed document just yields "content unavailable" / a clean report.
  const a11yReport = useMemo(() => {
    if (!open || view !== "accessibility" || !content) return null;
    const issues = auditDocument(toAuditBlocks(content));
    return { issues, summary: summarizeAudit(issues) };
  }, [content, open, view]);

  const a11yBreakdown = useMemo(
    () =>
      a11yReport
        ? (Object.keys(AUDIT_RULES) as AuditCode[])
            .map((code) => ({
              code,
              title: AUDIT_RULES[code].title,
              count: a11yReport.summary.byCode[code] ?? 0,
            }))
            .filter((row) => row.count > 0)
        : [],
    [a11yReport],
  );

  const toggleState: Record<string, boolean> = {
    "small-text": resolvedAppearance.fontSize === "small",
    "full-width": fullWidth,
    outline,
    "page-discussions": pageDiscussions,
    lock: locked,
  };

  // Leading glyph for the state-dependent Lock/Unlock row. It mirrors the
  // action the row performs: a closed padlock offers to lock an open page, an
  // open padlock offers to unlock a locked one. The trailing check still marks
  // the toggle as on; the sr-only "(on)"/"(off)" text carries the same state
  // for assistive tech.
  const LockIcon = locked ? LockOpen : Lock;

  // Live contrast readout for the high-contrast toggle, straight from the
  // engine so the control reports the ratio the theme actually ships.
  const contrastTheme: ContrastTheme = resolvedTheme === "dark" ? "dark" : "light";
  const contrastLabel = `${contrastRatio(
    HIGH_CONTRAST_TOKENS[contrastTheme].fg,
    HIGH_CONTRAST_TOKENS[contrastTheme].bg,
  ).toFixed(1)}:1 body text`;

  // ---- submenu spec -------------------------------------------------------
  const closeAll = () => {
    cancelHover();
    setSubmenu(null);
    setOpen(false);
  };

  const buildSubmenu = (id: string): SubmenuSpec | null => {
    const choices = (ids: string[]): ActionChoice[] => ids.flatMap((key) => {
      const item = byId.get(key);
      if (!item) return [];
      return [{
        key,
        icon: actionIcons[key],
        label: item.label,
        detail: key === "inline-comments" ? desktopLabel(locale, inline === "minimal" ? "Minimal" : "Default")
          : item.shortcut ? shortcutLabel(item.shortcut, isMac) : undefined,
        checked: toggleState[key],
        toggle: item.kind === "toggle",
        branch: item.kind === "submenu" ? buildSubmenu(key) : undefined,
        onSelect: () => activateItem(item),
      }];
    });
    switch (id) {
      case "appearance":
        return {
          label: desktopLabel(locale, "Appearance & layout"), width: 300,
          sections: [
            ...(editable ? [{
              label: chinese ? "字体样式" : "Font style",
              entries: primaryFonts.map((font) => ({
                key: font,
                font,
                label: desktopLabel(locale, FONT_LABELS[font]),
                checked: resolvedAppearance.font === font,
                onSelect: () => onAppearance ? onAppearance({font}) : onStyle(font),
              })),
            }] : []),
            {
              label: chinese ? "外观" : "Appearance",
              entries: choices(["small-text","full-width","outline","page-discussions","inline-comments"]),
            },
          ],
        };
      case "inline-comments":
        return {
          label: desktopLabel(locale, "Inline comments"),
          sections: [{
            entries: (["default","minimal"] as const).map((mode) => ({
              key:mode, label:desktopLabel(locale,mode === "default" ? "Default" : "Minimal"),
              checked: inline === mode,
              onSelect: () => changeInline(mode),
            })),
          }],
        };
      case "more":
        return {
          label: desktopLabel(locale,"More"), width:280,
          sections: [
            { entries: choices(["present","translate","undo","import","export"]) },
            { entries: choices(["customize","a11y-check","share-access"]) },
            { entries: choices(["workspace-move","teamspace-move","connections"]) },
          ].filter((section) => section.entries.length),
        };
      case "use-ai":
        return {
          label: desktopLabel(locale, "Use with AI"), width: 298,
          sections: [
            ...(userPage?.type === "PAGE" && instructionActions.length ? [{ entries: instructionActions }] : []),
            {
              entries: [
                {
                  key: "ask",
                  label: desktopLabel(locale, "Ask about this page"),
                  onSelect: () => {
                    onChatPrompt(chinese
                      ? `我正在查看页面「${title}」。请介绍页面的主要内容、背景和关键结论。`
                      : `I'm looking at the page "${title}". What is this page about? Give me the key context and takeaways.`,
                    );
                    closeAll();
                  },
                },
                {
                  key: "summarize",
                  label: desktopLabel(locale, "Summarize"),
                  onSelect: () => {
                    onChatPrompt(chinese
                      ? `请用 3 到 6 条简短的要点总结页面「${title}」。`
                      : `Summarize the page "${title}" in 3–6 short bullet points.`,
                    );
                    closeAll();
                  },
                },
                {
                  key: "review-page",
                  label: chinese ? "让 AI 建议修改" : "Suggest edits with AI",
                  onSelect: () => {
                    onChatPrompt(chinese
                      ? `请审阅页面「${title}」，逐条提出可接受或拒绝的具体修改建议，简短说明原因。`
                      : `Review the page "${title}" and propose concrete edits with a short reason for each.`,
                      "suggest",
                    );
                    closeAll();
                  },
                },
                {
                  key: "translate-selection",
                  label: desktopLabel(locale, "Translate selection"),
                  onSelect: () => {
                    onChatPrompt(chinese
                      ? `请翻译页面「${title}」中我选中的内容。若未选中内容，请翻译整页。仅返回译文。`
                      : `Translate my current selection from the page "${title}". If nothing is selected, translate the whole page. Return only the translation.`,
                    );
                    closeAll();
                  },
                },
              ],
            },
          ],
        };
      case "translate":
        return {
          label: desktopLabel(locale, "Translate"),
          sections: [
            {
              entries: LOCALES.map((language) => ({
                key: language.code,
                label: language.label,
                onSelect: () => {
                  onChatPrompt(chinese
                    ? `请将页面「${title}」翻译成 ${language.label}，保留标题和列表。仅返回译文。`
                    : `Translate the page "${title}" into ${language.label}. Keep the headings and lists; return only the translation.`,
                  );
                  closeAll();
                },
              })),
            },
          ],
        };
      case "export":
        return {
          label: desktopLabel(locale, "Export"),
          sections: [
            {
              entries: EXPORTS.map((option) => ({
                key: option.format,
                label: option.label,
                href: `/api/export/page/${pageId}?format=${option.format}`,
                onSelect: () => {
                  const anchor = document.createElement("a");
                  anchor.href = `/api/export/page/${pageId}?format=${option.format}`;
                  anchor.download = "";
                  anchor.click();
                  closeAll();
                },
              })),
            },
          ],
        };
      case "notify":
        return {
          label: desktopLabel(locale, "Notify me"),
          sections: [
            {
              label: desktopLabel(locale, "Comments"),
              entries: [
                {
                  key: "all",
                  label: desktopLabel(locale, "All"),
                  checked: notifyLevel === "all",
                  onSelect: () => onNotify("all"),
                },
                {
                  key: "mentions",
                  label: desktopLabel(locale, "Mentions"),
                  checked: notifyLevel === "mentions",
                  onSelect: () => onNotify("mentions"),
                },
                {
                  key: "none",
                  label: desktopLabel(locale, "None"),
                  checked: notifyLevel === "none",
                  onSelect: () => onNotify("none"),
                },
              ],
            },
          ],
        };
      case "connections": {
        const connections = data?.connections ?? [];
        return {
          label: desktopLabel(locale, "Connections"),
          sections: [
            {
              entries:
                connections.length > 0
                  ? connections.map((connection) => ({
                      key: connection.id,
                      label: connection.label,
                      detail: connection.detail,
                      disabled: true,
                    }))
                  : [{ key: "none", label: desktopLabel(locale, "None"), disabled: true }],
            },
          ],
        };
      }
      case "workspace-move":
        return {
          label: desktopLabel(locale, "Move to workspace"),
          sections: [
            {
              entries: workspaces.map((workspace) => ({
                key: workspace.id,
                label: workspace.name,
                onSelect: () => {
                  onWorkspaceMove(workspace.id);
                  closeAll();
                },
              })),
            },
          ],
        };
      case "teamspace-move":
        return {
          label: desktopLabel(locale, "Move to teamspace"),
          sections: [
            {
              entries: [
                ...teamspaces.map((teamspace) => ({
                  key: teamspace.id,
                  label: teamspace.icon
                    ? `${teamspace.icon} ${teamspace.name}`
                    : teamspace.name,
                  onSelect: () => {
                    onMoveTeamspace(teamspace.id);
                    closeAll();
                  },
                })),
                {
                  key: "none",
                  label: desktopLabel(locale, "None"),
                  onSelect: () => {
                    onMoveTeamspace(null);
                    closeAll();
                  },
                },
              ],
            },
          ],
        };
      default:
        return null;
    }
  };

  const branch = useMenuPresence(open ? submenu : null);
  const subSpec = branch ? buildSubmenu(branch.id) : null;

  // ---- open / close -------------------------------------------------------
  const openMenu = () => {
    setQuery("");
    setActiveIndex(-1);
    setView("main");
    setSubmenu(null);
    onOpening();
    invokerRef.current = wrapperRef.current?.querySelector("button") ?? null;
    setOpen(true);
  };

  useEffect(() => {
    if (open && view === "main") inputRef.current?.focus({preventScroll:true});
  }, [open,view]);

  // Editor shortcuts consume their own events before they reach the window.
  useEffect(() => {
    if (open || !editable || locked) return;
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !(event.metaKey || event.ctrlKey) || event.altKey ||
        document.querySelector('[role="dialog"][data-state="open"], [role="menu"][data-state="open"]')) return;
      if (wrapperRef.current?.closest('[data-document-active="false"]')) return;
      const key = event.key.toLowerCase();
      if (event.shiftKey && key === "p") {
        event.preventDefault();
        invokerRef.current = wrapperRef.current?.querySelector("button") ?? null;
        setView("move"); setSubmenu(null); setQuery(""); setOpen(true);
      } else if (!event.shiftKey && key === "d" &&
        !(event.target instanceof Element && event.target.closest("textarea,input,[contenteditable=true]"))) {
        event.preventDefault(); onDuplicate();
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [open, editable, locked, onDuplicate]);

  // Record the invoking control on open and restore focus to it on close
  // (`resolveReturnTarget` returns it only while still connected).
  useEffect(() => {
    if (!open) return;
    return () => {
      const invoker = invokerRef.current;
      invokerRef.current = null;
      const target = resolveReturnTarget({
        invoker: invoker
          ? { id: "actions-invoker", connected: invoker.isConnected }
          : null,
      });
      if (target && (!document.activeElement || document.activeElement === document.body))
        invoker?.focus({preventScroll:true});
    };
  }, [open]);

  // Tab / Shift+Tab cycles inside the dialog; Escape keeps its handling in the
  // dedicated effect below.
  const onDialogKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    const { stops, nodes } = actionsMenuStops(event.currentTarget);
    const active = document.activeElement;
    const activeIndex = active instanceof HTMLElement ? nodes.indexOf(active) : -1;
    const plan = planActionsMenuTab(stops, {
      activeId: activeIndex >= 0 ? String(activeIndex) : null,
      shift: event.shiftKey,
    });
    if (!plan) return;
    const target = nodes[Number(plan.target.id)];
    if (!target) return;
    event.preventDefault();
    target.focus();
  };

  // Re-seed the focal point whenever the persisted cover changes (a pick here
  // or a parent refresh), so the position grid reflects stored state.
  useEffect(() => {
    setCoverPosition(storedCover?.position ?? { ...DEFAULT_COVER_POSITION });
  }, [storedCover]);

  // Close when clicking outside the trigger + dialog wrapper.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      // The panel (and the submenu) are portalled to <body>, outside the
      // trigger wrapper. Checking only the wrapper closed the dialog on the
      // mousedown that was supposed to activate an item, so every action in
      // this menu was effectively dead. Treat both surfaces as inside.
      if (wrapperRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest("[data-actions-surface]")) {
        return;
      }
      cancelHover();
      setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  // Escape: submenu → back to list; customize/updates → main view; else close.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      cancelHover();
      event.preventDefault();
      if (submenu) setSubmenu(null);
      else if (view !== "main" && view !== "move") setView("main");
      else {
        // Restore the trigger before the fading portal becomes inert.
        // WebKit may still report the search box as focused during cleanup.
        wrapperRef.current?.querySelector("button")?.focus({ preventScroll: true });
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, submenu, view]);

  // Resolve the popover placement while it is open (and keep it correct on
  // scroll/resize) so it flips above the trigger near the viewport bottom and
  // never runs off the right edge.
  useLayoutEffect(() => {
    if (!present) {
      setMenuPlacement(null);
      return;
    }
    if (!open) return;
    const resolve = () => {
      const rect = wrapperRef.current?.getBoundingClientRect();
      if (!rect) return;
      setMenuPlacement(
        placeFloating({
          anchor: { top: rect.top, left: rect.left, width: rect.width, height: rect.height },
          size: { width: Math.min(view==="main" ? MENU_WIDTH : view === "move" ? 330 : 288, window.innerWidth - 16), height: MENU_MAX_HEIGHT },
          viewport: { width: window.innerWidth, height: window.innerHeight },
          preferred: "bottom",
          gap: 8,
          align: "end",
        }),
      );
    };
    resolve();
    window.addEventListener("resize", resolve);
    window.addEventListener("scroll", resolve, true);
    return () => {
      window.removeEventListener("resize", resolve);
      window.removeEventListener("scroll", resolve, true);
    };
  }, [open, present, view]);

  const openSubmenuFor = (item: MenuItem, focus: boolean) => {
    cancelHover();
    if (!liRefs.current[item.id]) return;
    setSubmenu({ id: item.id, focus });
  };

  const activateItem = (item: MenuItem) => {
    cancelHover();
    if (item.id === "outline") { changeOutline(!outline); return; }
    if (item.id === "page-discussions") { changePageDiscussions(!pageDiscussions); return; }
    if (item.kind === "disabled") return;
    if (item.kind === "submenu") {
      openSubmenuFor(item, true);
      return;
    }
    if (item.kind === "toggle") {
      const action = resolveToggleAction(item.id, {
        smallText: resolvedAppearance.fontSize === "small",
        hasAppearance: Boolean(onAppearance),
      });
      if (!action) return;
      if (action.kind === "appearance") {
        onAppearance?.(action.patch);
      } else {
        onToggle(action.key);
      }
      return;
    }
    switch (item.id) {
      case "move-to":
        setSubmenu(null); setView("move"); break;
      case "editing-controls": {
        closeAll();
        requestAnimationFrame(() => {
          const tools = document.getElementById("editor-tools-" + pageId)?.closest("details");
          if (!tools) return;
          tools.open = true;
          tools.querySelector<HTMLButtonElement>(".document-tools-panel button:not(:disabled)")?.focus({ preventScroll: true });
        });
        break;
      }
      case "copy-link":
        onCopyLink();
        closeAll();
        break;
      case "copy-contents":
        onCopyContents();
        closeAll();
        break;
      case "duplicate":
        onDuplicate();
        closeAll();
        break;
      case "trash":
        onTrash();
        closeAll();
        break;
      case "customize":
        setSubmenu(null);
        setView("customize");
        break;
      case "a11y-check":
        setSubmenu(null);
        setView("accessibility");
        break;
      case "suggest": {
        const editor = liveEditors.get(pageId)?.editor;
        closeAll();
        if (editor?.isEditable && !editor.isDestroyed) editor.commands.setSuggesting(true);
        break;
      }
      case "present":
        closeAll();
        presentPage(pageId);
        break;
      case "undo":
        onUndo();
        closeAll();
        break;
      case "export":
        if (onExport) {
          closeAll();
          onExport();
        }
        break;
      case "import":
        onImport();
        closeAll();
        break;
      case "updates":
        if (onInsights) {
          closeAll();
          onInsights();
          break;
        }
        setSubmenu(null);
        setView("updates");
        break;
      case "history":
        onVersionHistory();
        closeAll();
        break;
      case "share-access":
        onShareAccess();
        closeAll();
        break;
      default:
        closeAll();
    }
  };

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      cancelHover();
      setSubmenu(null);
      setActiveIndex((index) =>
        flat.length === 0
          ? -1
          : index < flat.length - 1
            ? index + 1
            : 0,
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      cancelHover();
      setSubmenu(null);
      setActiveIndex((index) =>
        flat.length === 0 ? -1 : index <= 0 ? flat.length - 1 : index - 1,
      );
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(flat.length > 0 ? 0 : -1);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(flat.length > 0 ? flat.length - 1 : -1);
    } else if (event.key === "Enter") {
      if (active >= 0) {
        event.preventDefault();
        activateItem(flat[active]);
      }
    } else if (event.key === "ArrowRight") {
      if (activeItem?.kind === "submenu") {
        event.preventDefault();
        openSubmenuFor(activeItem, true);
      }
    } else if (event.key === "ArrowLeft") {
      if (submenu) {
        event.preventDefault();
        setSubmenu(null);
        inputRef.current?.focus();
      }
    }
  };

  // ---- views --------------------------------------------------------------
  const backToMain = () => {
    setView("main");
    inputRef.current?.focus();
  };

  // Persist through the existing onPickCover path: an explicit null clears the
  // cover, otherwise the tagged value is validated and re-encoded as a CSS string
  // so page-title's `background` render and the server column are unchanged. A
  // value that fails validation is *ignored*, never read as a clear: now that the
  // panel has an image field, "that link is not an image" must not delete the
  // cover the reader is looking at.
  const pickCoverValue = (value: CoverValue | null) => {
    if (value === null) {
      onPickCover(null);
      return;
    }
    if (!validateCover(value).valid) return;
    onPickCover(writeCover(value, coverPosition));
  };

  const pickCoverPosition = (position: CoverPosition) => {
    setCoverPosition(position);
    if (storedCover) onPickCover(writeCover(storedCover.value, position));
  };

  // Only a glyph or an absolute http(s) image URL may become a page icon, so a
  // stray stored value can never be round-tripped back through the picker.
  const pickIcon = (candidate: string) => {
    if (isEmoji(candidate) || isImageIcon(candidate)) onPickIcon(candidate);
  };

  if (!present) {
    return (
      <div ref={wrapperRef} className="relative">
        <TriggerButton open={false} onToggleOpen={openMenu} locale={locale} />
      </div>
    );
  }

  // The panel is portalled to <body> below. It must NOT be a DOM child of the
  // page header: that header has `backdrop-blur`, and a backdrop filter makes the
  // header the *containing block* for `position: fixed` descendants — which is
  // why this menu used to appear in the corner of the header instead of under its
  // button, its viewport coordinates having been silently re-rooted.
  const panel = (
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={t(locale, "pageActions")}
        data-actions-surface=""
        data-actions-view={view}
        data-side={menuPlacement?.side}
        data-closing={!open || undefined}
        inert={!open}
        aria-hidden={!open || undefined}
        data-contrast={highContrast ? "more" : "normal"}
        onKeyDown={onDialogKeyDown}
        style={{
          ...floatingStyle(menuPlacement ?? MENU_FALLBACK_PLACEMENT),
          zIndex: Z.popover,
        }}
        className={cn(
          "action-popover surface-raised",
          highContrast && "high-contrast",
        )}
      >
        {view === "move" ? (
          <PageMovePicker pages={Array.from(pages.values())} pageId={pageId} locale={locale}
            move={id => { onMoveTo(id); closeAll(); }} />
        ) : view === "main" ? (
          <>
            <div className="action-search latent-search-field">
            <Search className="size-4 shrink-0 text-muted" aria-hidden />
            <input
              ref={inputRef}
              role="combobox"
              aria-expanded="true"
              aria-controls={LIST_ID}
              aria-autocomplete="list"
              aria-label={t(locale, "search")}
              aria-activedescendant={
                activeItem ? `${LIST_ID}-opt-${activeItem.id}` : undefined
              }
              placeholder={chinese || locale === "en" ? desktopLabel(locale, "Search actions…") : t(locale, "search")}
              value={query}
              onChange={(event) => {
                cancelHover();
                setQuery(event.target.value);
                setActiveIndex(event.target.value.trim() ? 0 : -1);
                setSubmenu(null);
              }}
              onKeyDown={onInputKeyDown}
              className="min-w-0 flex-1 bg-transparent py-2 text-sm placeholder:text-muted"
            />
            </div>
            <ul
              id={LIST_ID}
              role="menu"
              aria-label={t(locale, "actionsGroup")}
              className="scrollbar-thin min-h-0 overflow-y-auto py-1"
            >
              {groups.map((group, groupIndex) =>
                group.items.map((item) => {
                  const index = indexOf.get(item.id) ?? -1;
                  const checked = toggleState[item.id];
                  const Icon = item.id === "lock" ? LockIcon : actionIcons[item.id] ?? MoreHorizontal;
                  const isActive = active === index;
                  const isSubmenu = item.kind === "submenu";
                  return (
                    <li
                      key={item.id}
                      id={`${LIST_ID}-opt-${item.id}`}
                      ref={(element) => {
                        liRefs.current[item.id] = element;
                      }}
                      // A menu of commands: `menuitem`, or `menuitemcheckbox` for
                      // toggles (aria-checked), never `option`/`aria-selected`.
                      role={item.kind === "toggle" ? "menuitemcheckbox" : "menuitem"}
                      aria-checked={item.kind === "toggle" ? Boolean(checked) : undefined}
                      data-active={isActive || undefined}
                      aria-disabled={item.kind === "disabled" || undefined}
                      aria-haspopup={isSubmenu ? "menu" : undefined}
                      aria-expanded={isSubmenu ? submenu?.id === item.id : undefined}
                      aria-controls={isSubmenu ? SUBMENU_ID : undefined}
                      tabIndex={isActive && item.kind !== "disabled" ? 0 : -1}
                      title={item.kind === "disabled" ? item.hint : undefined}
                      onPointerEnter={(event) => {
                        if (event.pointerType !== "mouse") return;
                        setActiveIndex(index);
                        cancelHover();
                        if (submenu?.id === item.id) return;
                        submenuDelay.current = setTimeout(() => {
                          if (isSubmenu) openSubmenuFor(item, false);
                          else setSubmenu(null);
                        }, submenu ? 145 : 84);
                      }}
                      onFocus={() => setActiveIndex(index)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          activateItem(item);
                        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                          event.preventDefault();
                          const next = (index + (event.key === "ArrowDown" ? 1 : -1) + flat.length) % flat.length;
                          cancelHover();
                          setSubmenu(null);
                          liRefs.current[flat[next].id]?.focus();
                        } else if (event.key === "ArrowRight" && isSubmenu) {
                          event.preventDefault();
                          openSubmenuFor(item, true);
                        }
                      }}
                      onClick={() => activateItem(item)}
                      className={cn(
                        "u-colors focus-ring mx-1 flex cursor-default select-none items-center gap-2 rounded-control px-2 py-1.5 text-sm text-fg outline-none",
                        groupIndex > 0 &&
                          indexOf.get(group.items[0].id) === index &&
                          "mt-1 border-t border-border pt-2.5",
                        isActive && "bg-surface-2",
                        item.kind === "disabled" && "cursor-not-allowed opacity-50",
                      )}
                    >
                      <Icon className="size-4 shrink-0" aria-hidden />
                      <span className="flex-1 truncate">
                        {item.label}
                        {item.kind === "toggle" && (
                          <span className="sr-only">{chinese ? (checked ? "（开）" : "（关）") : (checked ? " (on)" : " (off)")}</span>
                        )}
                        {item.kind === "disabled" && item.hint && (
                          <span className="sr-only"> — {item.hint}</span>
                        )}
                      </span>
                      {item.kind === "toggle" && <span aria-hidden className="action-switch" />}
                      {item.id === "notify" && <small>{desktopLabel(locale,
                        notifyLevel === "all" ? "Comments" : notifyLevel === "mentions" ? "Mentions" : "None")}</small>}
                      {item.kind === "submenu" && !item.shortcut && (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
                      )}
                      {item.shortcut && (
                        <span aria-hidden className="shrink-0 text-xs text-muted">
                          {shortcutLabel(item.shortcut,isMac)}
                        </span>
                      )}
                    </li>
                  );
                }),
              )}
            </ul>
            {flat.length === 0 && (
              <p className="px-3 py-2 text-sm text-muted">{desktopLabel(locale, "No matching actions")}</p>
            )}
            {branch && subSpec && (
              <ActionFlyout key={branch.id} id={SUBMENU_ID} spec={subSpec}
                anchor={liRefs.current[branch.id]} takeFocus={open && !!submenu?.focus}
                closing={!open || !submenu}
                onEnter={() => {
                  cancelHover();
                  setActiveIndex(indexOf.get(branch.id) ?? -1);
                }}
                back={() => {
                  cancelHover();
                  setSubmenu(null);
                }} />
            )}
            <footer className="border-t border-border px-3 py-2 text-xs text-muted" aria-busy={!data}>
              {data ? (
                <>
                  <p>{chinese ? "上次编辑" : "Last edited"}</p>
                  {data.lastEditedBy && <p className="action-last-editor">
                    <span aria-hidden>{data.lastEditedBy.trim().slice(0, 1).toUpperCase()}</span>{data.lastEditedBy}
                  </p>}
                  <p>{chinese ? new Date(data.updatedAt).toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" }) : formatFooterTime(data.updatedAt, new Date())}</p>
                  <p>{statWords} {chinese ? "字" : statWords === 1 ? "word" : "words"}</p>
                </>
              ) : (
                <p>{desktopLabel(locale, "Loading\u2026")}</p>
              )}
            </footer>
          </>
        ) : view === "customize" ? (
          <>
            <PanelHeader title={desktopLabel(locale, "Customize page")} onBack={backToMain} locale={locale} />
            {editable && onAppearance && (
              <div className="space-y-2 border-b border-border px-3 py-2">
                <Select
                  aria-label={t(locale, "fontStyle")} options={FONT_SELECT_OPTIONS.map(option => ({ ...option, label: desktopLabel(locale, String(option.label)) }))}
                  value={resolvedAppearance.font} allowClear={false} searchable={false} size="sm"
                  placeholder={t(locale, "fontStyle")} onChange={font => {
                    if (font) onAppearance({ font: font as PageFont });
                  }}
                />
                <RadioGroup aria-label={t(locale, "lineSpacing")} orientation="horizontal"
                  value={resolvedAppearance.lineSpacing} onValueChange={value => onAppearance({ lineSpacing: value as PageLineSpacing })}>
                  {LINE_SPACING_OPTIONS.map(option => <Radio key={option.id} value={option.id} label={desktopLabel(locale, option.label)} />)}
                </RadioGroup>
              </div>
            )}
            <CustomizePanel
              theme={theme}
              onThemeChange={setTheme}
              highContrast={highContrast}
              onHighContrastChange={on => writePreference(HIGH_CONTRAST_KEY, on ? "1" : "off")}
              contrastLabel={contrastLabel}
              cover={storedCover}
              position={coverPosition}
              locale={locale}
              workspaceId={workspaceId}
              canEdit={editable}
              onPickIcon={pickIcon}
              onPickCover={pickCoverValue}
              onPickPosition={pickCoverPosition}
            />
          </>
        ) : view === "accessibility" ? (
          <>
            <PanelHeader title={desktopLabel(locale, "Accessibility check")} onBack={backToMain} locale={locale} />
            <div className="max-h-80 overflow-y-auto p-2 text-sm">
              {a11yReport === null ? (
                <p className="text-muted">{chinese ? "页面内容尚未加载。" : "Page content isn't loaded yet."}</p>
              ) : a11yReport.summary.total === 0 ? (
                <p className="text-muted">
                  {desktopLabel(locale, "No accessibility issues found.")}
                </p>
              ) : (
                <>
                  <p>
                    {a11yReport.summary.errors} {chinese ? "项错误" : "errors"} ·{" "}
                    {a11yReport.summary.warnings} {chinese ? "项警告" : "warnings"} ·{" "}
                    {a11yReport.summary.infos} {chinese ? "条信息" : "info"}
                  </p>
                  <ul className="mt-2 space-y-1 border-t border-border pt-2">
                    {a11yBreakdown.map((row) => (
                      <li key={row.code} className="flex items-center gap-2">
                        <span className="flex-1 truncate">{row.title}</span>
                        <span className="shrink-0 text-muted">{row.count}</span>
                      </li>
                    ))}
                  </ul>
                  <ul className="mt-2 space-y-1 border-t border-border pt-2 text-xs text-muted">
                    {a11yReport.issues.map((issue, index) => (
                      <li key={`${issue.blockId}:${issue.code}:${index}`}>
                        {issue.message}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </>
        ) : (
          <>
            <PanelHeader title={desktopLabel(locale, "Updates & analytics")} onBack={backToMain} locale={locale} />
            <div className="max-h-80 overflow-y-auto p-2 text-sm">
              {data ? (
                <>
                  <p>
                    {statWords} {chinese ? "字" : "words"} · {chinese ? (/^\d/.test(statReading) ? "阅读约 " + parseInt(statReading, 10) + " 分钟" : "阅读不到 1 分钟") : statReading}
                  </p>
                  <p className="text-muted">
                    {data.lastEditedBy
                      ? (chinese ? "上次编辑者 " : "Last edited by ") + data.lastEditedBy
                      : desktopLabel(locale, "No editor recorded")}
                  </p>
                  <p className="text-muted">{chinese ? new Date(data.updatedAt).toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" }) : formatFooterTime(data.updatedAt, new Date())}</p>
                  <ul className="mt-2 space-y-2 border-t border-border pt-2">
                    {data.versions.length === 0 && (
                      <li className="text-xs text-muted">{desktopLabel(locale, "No edits recorded yet.")}</li>
                    )}
                    {data.versions.map((version) => (
                      <li key={version.id} className="text-xs text-muted">
                        <p className="text-fg">{version.summary ?? desktopLabel(locale, "Edited content")}</p>
                        <p>
                          {version.authorName ?? desktopLabel(locale, "Unknown")} · {localTime(version.createdAt)}
                          {version.charDelta !== null &&
                            ` · ${version.charDelta >= 0 ? "+" : ""}${version.charDelta}`}
                        </p>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="text-muted">{desktopLabel(locale, "Loading\u2026")}</p>
              )}
            </div>
          </>
        )}
      </div>
  );

  const portalTarget = typeof document === "undefined" ? null : document.body;
  return (
    <div ref={wrapperRef} className="relative">
      <TriggerButton open={open} onToggleOpen={open ? closeAll : openMenu} locale={locale} />
      {portalTarget ? createPortal(panel, portalTarget) : panel}
    </div>
  );
}

export type CustomizePanelProps = {
  /** Resolved theme name (`light` / `dark` / `system`) or `undefined`. */
  theme?: string;
  /** UI locale for the panel's accessible names; defaults to English. */
  locale?: string;
  onThemeChange: (theme: string) => void;
  highContrast: boolean;
  onHighContrastChange: (value: boolean) => void;
  /** Live contrast readout shown under the switch. */
  contrastLabel: string;
  /** Decoded stored cover, or `null` when the page has none. */
  cover: ResolvedCover | null;
  position: CoverPosition;
  /** The workspace an image cover is filed under (the upload route re-checks access). */
  workspaceId: string;
  /** A read-only page may look at covers but not bring a new image in. */
  canEdit: boolean;
  onPickIcon: (candidate: string) => void;
  onPickCover: (value: CoverValue | null) => void;
  onPickPosition: (position: CoverPosition) => void;
};

/**
 * Customize tab body — the icon, cover and theme groups. Each group is a
 * `Section` (shared settings rhythm) divided by a `Separator`; the toggles and
 * radios are the shared `Switch` / `RadioGroup` primitives, and every custom
 * button carries the `.focus-ring` / `.u-colors` / `.u-interactive` contract.
 *
 * Extracted from `ActionsMenu` so the panel renders (and is pinned by tests)
 * without the dialog's open/submenu state machine.
 */
export function CustomizePanel({
  theme,
  locale = "en",
  onThemeChange,
  highContrast,
  onHighContrastChange,
  contrastLabel,
  cover,
  position,
  workspaceId,
  canEdit,
  onPickIcon,
  onPickCover,
  onPickPosition,
}: CustomizePanelProps) {
  const themeValue = theme ?? "system";
  /** Draft link for the cover image field. */
  const [coverUrlDraft, setCoverUrlDraft] = useState("");
  /** A cover upload in flight (the button shows the pending state and cannot re-fire). */
  const [coverUploading, setCoverUploading] = useState(false);
  /** Why the last cover attempt was refused — shown inline, cleared on success. */
  const [coverError, setCoverError] = useState<string | null>(null);
  const coverFileRef = useRef<HTMLInputElement | null>(null);

  /**
   * Image covers.
   *
   * The model has always supported `{ type: "image", url }`, and this menu already
   * decoded and re-encoded one (`readCover` / `writeCover`), but the only way to
   * *choose* one was the gradient grid — so an image cover was unreachable from
   * the topbar. Both paths below pass the same `validateCover` gate the persisted
   * value passes through, so a hostile string still cannot become a banner.
   */
  const applyCoverUrl = (raw: string) => {
    const url = raw.trim();
    if (!validateCover({ type: "image", url }).valid) {
      setCoverError(t(locale, "coverInvalidUrl"));
      return;
    }
    setCoverError(null);
    setCoverUrlDraft("");
    onPickCover({ type: "image", url });
  };

  const onCoverFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0];
    // Let the same file be picked twice in a row.
    event.target.value = "";
    if (!chosen) return;
    if (!isImage(chosen)) {
      setCoverError(t(locale, "coverInvalidUrl"));
      return;
    }
    setCoverUploading(true);
    setCoverError(null);
    try {
      const asset = await uploadFile(chosen, workspaceId);
      applyCoverUrl(asset.url);
    } catch {
      // The route answers with its own message; either way the cover is unchanged.
      setCoverError(t(locale, "coverUploadFailed"));
    } finally {
      setCoverUploading(false);
    }
  };

  return (
    <div className="flex max-h-80 flex-col gap-3 overflow-y-auto p-2">
      <Section title={desktopLabel(locale, "Icon")} level={3} className="gap-2">
        <div className="grid grid-cols-8 gap-1">
          {EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-label={`Set icon ${emoji}`}
              onClick={() => onPickIcon(emoji)}
              className="focus-ring u-interactive u-colors grid h-7 w-7 place-items-center rounded-control text-lg text-fg hover:bg-surface-2"
            >
              {emoji}
            </button>
          ))}
        </div>
      </Section>

      <Separator />

      <Section title={desktopLabel(locale, "Cover")} level={3} className="gap-2">
        <div className="flex items-center gap-1">
          <input
            type="url"
            value={coverUrlDraft}
            onChange={(event) => setCoverUrlDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                applyCoverUrl(coverUrlDraft);
              }
            }}
            placeholder={t(locale, "coverImageUrl")}
            aria-label={t(locale, "coverImageUrl")}
            aria-invalid={coverError ? true : undefined}
            className="focus-ring h-7 min-w-0 flex-1 rounded-control border-control bg-bg px-2 text-xs text-fg outline-none placeholder:text-muted/60"
          />
          <button
            type="button"
            onClick={() => applyCoverUrl(coverUrlDraft)}
            disabled={coverUrlDraft.trim() === ""}
            className="focus-ring u-interactive u-colors h-7 shrink-0 rounded-control bg-action px-2 text-xs font-medium text-action-fg disabled:opacity-40"
          >
            {t(locale, "useImage")}
          </button>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => coverFileRef.current?.click()}
            disabled={coverUploading || !canEdit}
            className="focus-ring u-interactive u-colors flex h-7 items-center gap-1.5 rounded-control border border-border px-2 text-xs text-fg hover:bg-surface-2 disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden />
            {coverUploading ? t(locale, "uploading") : t(locale, "uploadImage")}
          </button>
          <input
            ref={coverFileRef}
            type="file"
            accept="image/*"
            onChange={onCoverFile}
            className="hidden"
            aria-hidden
            tabIndex={-1}
          />
          {coverError ? (
            <span role="alert" className="text-3xs text-danger">
              {coverError}
            </span>
          ) : null}
        </div>
        <div className="grid grid-cols-4 gap-1">
          {GRADIENT_IDS.map((id) => {
            const selected =
              cover?.value.type === "gradient" &&
              cover.value.gradientId === id;
            return (
              <button
                key={id}
                type="button"
                aria-label={`Set cover ${id}`}
                aria-pressed={selected}
                onClick={() => onPickCover({ type: "gradient", gradientId: id })}
                className={cn(
                  "focus-ring u-interactive u-colors h-10 rounded-control bg-cover bg-center",
                  selected && "ring-2 ring-focus/40",
                )}
                style={{
                  backgroundImage: coverPreviewCss(id),
                  backgroundPosition: formatObjectPosition(position),
                }}
              />
            );
          })}
        </div>
        {cover && (
          <>
            <p className="mt-2 text-xs font-medium text-muted">Position</p>
            <div
              role="group"
              aria-label={t(locale, "coverPosition")}
              className="grid w-24 grid-cols-3 gap-1"
            >
              {POSITION_PRESETS.map((preset) => {
                const selected =
                  formatObjectPosition(position) ===
                  formatObjectPosition(preset.position);
                return (
                  <button
                    key={preset.label}
                    type="button"
                    aria-label={`Cover position ${preset.label}`}
                    aria-pressed={selected}
                    onClick={() => onPickPosition(preset.position)}
                    className={cn(
                      "focus-ring u-interactive u-colors h-7 w-7 rounded-control border border-border",
                      selected && "bg-selection-soft ring-1 ring-focus/30",
                    )}
                  />
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => onPickCover(null)}
              className="focus-ring u-interactive u-colors mt-1 self-start rounded-control px-1 py-0.5 text-xs text-muted hover:bg-surface-2"
            >
              Remove cover
            </button>
          </>
        )}
      </Section>

      <Separator />

      <Section title={desktopLabel(locale, "Theme")} level={3} className="gap-2">
        <RadioGroup
          aria-label={t(locale, "theme")}
          orientation="horizontal"
          value={themeValue}
          onValueChange={onThemeChange}
        >
          {(["light", "dark", "system"] as const).map((mode) => (
            <Radio
              key={mode}
              value={mode}
              label={<span className="capitalize">{desktopLabel(locale, mode)}</span>}
            />
          ))}
        </RadioGroup>
      </Section>

      <Separator />

      <Section title={desktopLabel(locale, "Contrast")} level={3} className="gap-2">
        <Switch
          checked={highContrast}
          onCheckedChange={onHighContrastChange}
          label={desktopLabel(locale, "High contrast")}
          description={contrastLabel}
          aria-label={`High contrast (${contrastLabel})`}
        />
      </Section>
    </div>
  );
}

function TriggerButton({
  open,
  onToggleOpen,
  locale,
}: {
  open: boolean;
  onToggleOpen: () => void;
  locale: string;
}) {
  return (
    <PageActionTip expanded={open} label={locale.startsWith("zh") || locale.startsWith("en")
      ? desktopLabel(locale, "Page settings & actions") : t(locale, "pageActions")}>
      <button
        type="button"
        data-actions-trigger=""
        aria-label={t(locale, "actionsGroup")}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={onToggleOpen}
        className="focus-ring u-interactive u-colors flex h-7 w-7 items-center justify-center rounded-control text-muted hover:bg-surface-2"
      >
        <span aria-hidden className="text-lg leading-none">
          ⋯
        </span>
      </button>
    </PageActionTip>
  );
}

function PanelHeader({ title, onBack, locale }: { title: string; onBack: () => void; locale: string }) {
  return (
    <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
      <button
        type="button"
        aria-label={t(locale, "goBack")}
        onClick={onBack}
        className="focus-ring u-interactive u-colors rounded-control p-1 text-muted hover:bg-surface-2"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
      </button>
      <span className="text-sm font-medium">{title}</span>
    </div>
  );
}
