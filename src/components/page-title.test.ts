import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_COVER_POSITION } from "@/lib/cover-position";
import { GRADIENTS } from "@/lib/page-cover";
import { fitDocumentTrail } from "./page-title-model";
import type { BreadcrumbItem } from "@/lib/breadcrumb";

/**
 * Page header — the first thing a user sees.
 *
 * The heavy collaborators (server actions, dialogs, the actions menu) are
 * stubbed so the *pure* header model and the presentational `PageTitleRow` can
 * be exercised without a Next runtime: the breadcrumb truncation budget +
 * overflow split, the cover decode/encode round-trip, and the row's stable
 * breadcrumb markup while scrolling.
 */

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  useParams: () => ({}),
}));

vi.mock("@/server/actions/pages", () => ({
  archivePageAction: vi.fn(),
  getPageContentAction: vi.fn(),
  movePageAction: vi.fn(),
  toggleFavoriteAction: vi.fn(),
  toggleFollowAction: vi.fn(),
  transferPageAction: vi.fn(),
  updatePageAction: vi.fn(),
}));

vi.mock("@/server/actions/page-menu", () => ({
  duplicatePageAction: vi.fn(),
  getPageEditedAction: vi.fn(),
  getPageMenuDataAction: vi.fn(),
}));

vi.mock("@/server/actions/teamspaces", () => ({ setPageTeamspaceAction: vi.fn() }));
vi.mock("@/components/who-has-access", () => ({ WhoHasAccess: () => null }));
vi.mock("@/components/share-dialog", () => ({ ShareDialog: () => null }));
vi.mock("@/components/notion-import-dialog", () => ({ NotionImportDialog: () => null }));
vi.mock("@/components/topbar/chat-bridge", () => ({ sendChatPrompt: vi.fn() }));
vi.mock("@/components/topbar/actions-menu", () => ({
  ActionsMenu: () => null,
  EMOJIS: [],
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const {
  HEADER_BREADCRUMB_MAX,
  HEADER_BREADCRUMB_MIN,
  HEADER_BREADCRUMB_WIDTH_PX,
  PageTitleRow,
  crumbWidthPx,
  decodeCover,
  encodeCover,
  headerBreadcrumbBudget,
  layoutHeaderBreadcrumbs,
  splitBreadcrumbOverflow,
} = await import("@/components/page-title");

/* ------------------------------------------------------------------ pure ---- */

const crumb = (id: string, label = id.toUpperCase()): BreadcrumbItem => ({ id, label });

describe("headerBreadcrumbBudget", () => {
  const five = [crumb("a"), crumb("b"), crumb("c"), crumb("d"), crumb("e")];

  it("returns 0 for an empty trail and 1 for a single crumb", () => {
    expect(headerBreadcrumbBudget([])).toBe(0);
    expect(headerBreadcrumbBudget([crumb("a")])).toBe(1);
  });

  it("keeps root + current when they fit and grows from the deepest middles", () => {
    // "A" is one ordinary glyph: 1 * 14 + 18 = 32px per crumb.
    expect(crumbWidthPx("A")).toBe(14 + 18);
    expect(headerBreadcrumbBudget(five, 70)).toBe(2); // ends fit (64), no room for a middle
    expect(headerBreadcrumbBudget(five, 100)).toBe(3); // one middle fits (96)
    expect(headerBreadcrumbBudget(five, 100000)).toBe(5);
  });

  it("collapses to the current page alone when there is no room for both ends", () => {
    expect(headerBreadcrumbBudget(five, 10)).toBe(1);
  });

  it("falls back to the default width for a non-finite / non-positive budget", () => {
    expect(headerBreadcrumbBudget(five, 0)).toBe(
      headerBreadcrumbBudget(five, HEADER_BREADCRUMB_WIDTH_PX),
    );
    expect(headerBreadcrumbBudget(five, Number.NaN)).toBe(
      headerBreadcrumbBudget(five, HEADER_BREADCRUMB_WIDTH_PX),
    );
  });

  it("never exceeds the header maximum", () => {
    const many = Array.from({ length: 12 }, (_, i) => crumb(`c${i}`));
    expect(headerBreadcrumbBudget(many, 100000)).toBe(HEADER_BREADCRUMB_MAX);
  });
});

describe("splitBreadcrumbOverflow", () => {
  const five = [crumb("a"), crumb("b"), crumb("c"), crumb("d"), crumb("e")];

  it("shows everything while the trail fits the budget", () => {
    expect(splitBreadcrumbOverflow(five, 5)).toEqual({ visible: five, overflow: [] });
    expect(splitBreadcrumbOverflow(five, 9)).toEqual({ visible: five, overflow: [] });
  });

  it("keeps the root + current and folds the middle into the overflow", () => {
    expect(splitBreadcrumbOverflow(five, 3)).toEqual({
      visible: [five[0], five[3], five[4]],
      overflow: [five[1], five[2]],
    });
  });

  it("keeps the current page alone at budget 1, and nothing at 0", () => {
    expect(splitBreadcrumbOverflow(five, 1)).toEqual({
      visible: [five[4]],
      overflow: [five[0], five[1], five[2], five[3]],
    });
    expect(splitBreadcrumbOverflow(five, 0)).toEqual({ visible: [], overflow: five });
  });

  it("returns fresh arrays and never mutates the input", () => {
    const input = five.map((item) => ({ ...item }));
    const out = splitBreadcrumbOverflow(input, 4);
    expect(out.visible).not.toBe(input);
    expect(input).toEqual(five);
  });
});

describe("layoutHeaderBreadcrumbs", () => {
  it("budgets by width and then splits", () => {
    const five = [crumb("a"), crumb("b"), crumb("c"), crumb("d"), crumb("e")];
    expect(layoutHeaderBreadcrumbs(five, 70).visible.map((c) => c.id)).toEqual(["a", "e"]);
    expect(layoutHeaderBreadcrumbs(five, 70).overflow.map((c) => c.id)).toEqual([
      "b",
      "c",
      "d",
    ]);
  });

  it("exposes the documented minimum budget", () => {
    expect(HEADER_BREADCRUMB_MIN).toBe(2);
  });
});

describe("cover decode/encode round-trip", () => {
  it("round-trips a gradient preset without the default focal point", () => {
    const stored = encodeCover({ type: "gradient", gradientId: "ocean" }, DEFAULT_COVER_POSITION);
    expect(stored).toBe(GRADIENTS.ocean);
    expect(decodeCover(stored)).toEqual({
      value: { type: "gradient", gradientId: "ocean" },
      position: DEFAULT_COVER_POSITION,
    });
  });

  it("round-trips an image cover with a non-default focal point", () => {
    const value = { type: "image" as const, url: "https://cdn.example.com/a.png" };
    const position = { x: 20, y: 80 };
    const stored = encodeCover(value, position);
    expect(stored).toContain("url(\"https://cdn.example.com/a.png\")");
    const decoded = decodeCover(stored);
    expect(decoded?.value).toEqual(value);
    expect(decoded?.position).toEqual(position);
  });

  it("is idempotent: decode(encode(v)) re-encodes byte-for-byte", () => {
    const value = { type: "image" as const, url: "https://cdn.example.com/b.png" };
    const position = { x: 33, y: 66 };
    const once = encodeCover(value, position);
    const decoded = decodeCover(once);
    expect(decoded).not.toBeNull();
    expect(encodeCover(decoded!.value, decoded!.position)).toBe(once);
  });

  it("fails closed for a hostile URL, empty and unrecognised values", () => {
    expect(encodeCover({ type: "image", url: "javascript:alert(1)" }, DEFAULT_COVER_POSITION)).toBe("");
    expect(decodeCover("")).toBeNull();
    expect(decodeCover(null)).toBeNull();
    expect(decodeCover("linear-gradient(120deg, #000 0%, #fff 100%)")).toBeNull();
    expect(decodeCover("not a cover at all")).toBeNull();
  });
});

/* ---------------------------------------------------------------- render ---- */

const baseCrumbTrail: BreadcrumbItem[] = [crumb("root", "Home"), crumb("p1", "Roadmap")];

type RowProps = Parameters<typeof PageTitleRow>[0];

const baseProps: RowProps = {
  workspaceSlug: "ws",
  workspaceName: "Acme",
  pageId: "p1",
  title: "Roadmap",
  icon: { kind: "emoji", value: "🚀" },
  crumbs: baseCrumbTrail,
  locked: false,
  canEdit: true,
  favorite: false,
  following: false,
  scrolled: false,
  onTitleChange: () => {},
  onTitleBlur: () => {},
  onTitleKeyDown: () => {},
  onToggleIcon: () => {},
  onToggleFavorite: () => {},
  onToggleFollow: () => {},
  onCopyLink: () => {},
  onShare: () => {},
};

const render = (overrides: Partial<RowProps> = {}): string =>
  renderToStaticMarkup(createElement(PageTitleRow, { ...baseProps, ...overrides }));

describe("PageTitleRow render", () => {
  it("offers direct export and page activity in the local workspace", () => {
    const html = render({
      visibilityLabel: "Private",
      localInfo: { userId: "u", name: "Lin", avatarUrl: null, createdBy: "Lin", createdAt: "2026-07-01T12:00:00Z" },
      editedInfo: { updatedAt: "2026-09-01T12:00:00Z", lastEditedBy: "Lin" },
      onActivity: () => {},
    });
    expect(html).toContain("document-activity-trigger");
    expect(html).toContain('aria-label="Export"');
    expect(html).toContain('id="editor-tools-p1"');
    expect(html).not.toContain('aria-label="Copy link"');
    expect(html).not.toContain('aria-label="Share"');
    expect(html).not.toContain('document-visibility');
    expect(html).not.toContain('Private');
  });

  it("renders the normal state: sticky bar, breadcrumb, H1 title, actions", () => {
    const html = render();
    expect(html).toContain('data-testid="page-title-bar"');
    expect(html).toContain('aria-label="Breadcrumb"');
    expect(html).toContain('href="/w/ws"'); // workspace crumb
    expect(html).toContain('href="/w/ws/root"'); // ancestor crumb
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('aria-label="Page title"');
    expect(html).toContain("Roadmap");
    expect(html).toContain('aria-label="Follow page"');
    expect(html).toContain('aria-label="Add to favorites"');
    expect(html).toContain('aria-label="Copy link"');
    // Reserve the hairline without replacing the breadcrumb on scroll.
    expect(html).not.toContain('data-testid="sticky-title"');
    expect(html).toContain("border-transparent");
  });

  it("retains the same path, icon and current page button while scrolling", () => {
    const crumbs = [
      { ...crumb("root", "College"), icon: "🏫" },
      { ...crumb("course", "Course"), icon: "💻" },
      crumb("p1", "Roadmap"),
    ];
    const nav = (scrolled: boolean) => render({ crumbs, scrolled }).match(/<nav\b[^>]*>[\s\S]*?<\/nav>/)?.[0];
    const top = nav(false);
    expect(top).toContain("🏫");
    expect(top).toContain("💻");
    expect(top).toContain("🚀");
    expect(top).toContain('href="/w/ws/course"');
    expect(top).toContain('aria-current="page"');
    expect(top).toContain("Roadmap");
    expect(nav(true)).toEqual(top);
    const after = render({ crumbs, scrolled: true });
    expect(after).not.toContain('data-testid="sticky-title"');
    expect(after).toContain("border-b border-border");
  });

  it("does not invent default file icons for unillustrated pages", () => {
    const html = render({ icon: { kind: "none", value: "" }, scrolled: true });
    const nav = html.match(/<nav\b[^>]*>[\s\S]*?<\/nav>/)?.[0];
    expect(nav).toContain("Roadmap");
    expect(nav).not.toContain("page-glyph");
  });

  it("renders the empty state: New page placeholder + add-icon affordance", () => {
    const html = render({
      title: "",
      icon: { kind: "none", value: "" },
      crumbs: [],
      scrolled: true,
    });
    expect(html).toContain('placeholder="New page"');
    expect(html).toContain('aria-label="Add icon"');
    // The current title falls back to "Untitled" when the page has no title.
    expect(html).toContain("Untitled");
    expect(html).not.toContain('data-testid="breadcrumb-overflow"');
  });

  it("uses the database placeholder for the field and breadcrumb, not a page title", () => {
    const empty = render({ title: "", database: true, locale: "zh" });
    expect(empty).toContain('placeholder="新建数据库"');
    expect(empty).toMatch(/aria-current="page"[^>]*>[\s\S]*?新建数据库/);
    expect(empty).not.toContain('placeholder="新建页面"');
    const named = render({ title: "New database", database: true, locale: "zh" });
    expect(named).toMatch(/<textarea[^>]*>New database<\/textarea>/);
    expect(render({ title: "", database: true, locale: "fr" })).toContain('placeholder="Nouvelle base"');
  });

  it("keeps IME text in the title field while the breadcrumb and print heading stay committed", () => {
    const html = render({ title: "样地", fieldValue: "样地guan", locale: "zh" });
    expect(html).toMatch(/<textarea[^>]*>样地guan<\/textarea>/);
    expect(html).toContain('data-print-title="样地"');
    expect(html).toMatch(/aria-current="page"[^>]*>[\s\S]*?>样地<\/span>/);
    expect(html.match(/样地guan/g)).toHaveLength(1);
    const empty = render({ title: "", fieldValue: "ping", locale: "zh" });
    expect(empty).toMatch(/aria-current="page"[^>]*>[\s\S]*?>无标题<\/span>/);
    expect(empty).toMatch(/<textarea[^>]*>ping<\/textarea>/);
  });

  it("localizes only the fallback in the current breadcrumb", () => {
    const current = (title: string) => render({ title, locale: "zh" })
      .match(/<button[^>]*aria-current="page"[^>]*>[\s\S]*?<\/button>/)?.[0];
    expect(current("")).toContain("无标题");
    expect(current("  ")).toContain("无标题");
    expect(current("Untitled")).toContain("Untitled");
    expect(current("笔记")).toContain("笔记");
  });

  it("folds a long breadcrumb trail into the shared popover overflow menu", () => {
    const crumbs = ["a", "b", "c", "d", "e"].map((id) => crumb(id));
    const html = render({ crumbs, pageId: "e", breadcrumbWidth: 70 });
    expect(html).toContain('data-testid="breadcrumb-overflow"');
    // Radix owns the trigger contract; the collapsed crumbs render in the
    // portalled content only once the popover opens.
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-label="Show 3 more pages"');
    expect(html.indexOf('data-testid="breadcrumb-overflow"')).toBeLessThan(html.indexOf('aria-current="page"'));
    expect(html.match(/<summary\b/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Editing controls"');
  });

  it("marks a locked page and a favourited star", () => {
    const html = render({ locked: true, favorite: true, following: true });
    expect(html).toContain('aria-label="Page locked"');
    expect(html).toContain('aria-label="Remove from favorites"');
    expect(html).toContain('aria-pressed="true"');
  });

  it("gives the title its own bidi direction", () => {
    const arabic = "\u0645\u0631\u062D\u0628\u0627"; // مرحبا
    const rtl = render({ title: arabic, scrolled: true });
    // The field, printed heading and current breadcrumb each follow the content.
    expect(rtl).toMatch(/<textarea\b[^>]*dir="rtl"/);
    expect(rtl).toMatch(/<h1\b[^>]*data-print-title=[^>]*dir="rtl"/);
    expect(rtl).toMatch(/aria-current="page"[^>]*>[\s\S]*?<span\b[^>]*dir="rtl"/);
    expect(rtl).toContain("dir-rtl");
    // An empty title stays auto so it inherits the document direction rather
    // than forcing LTR inside an Arabic layout.
    const empty = render({ title: "", scrolled: true });
    expect(empty).toContain('dir="auto"');
  });
});

describe("fitDocumentTrail", () => {
  const chain = [crumb("root", "Long workspace root"), crumb("db", "Tasks"), crumb("row", "Trip")];
  it("places the overflow before the immediate parent in a narrow header", () => {
    const result = fitDocumentTrail(chain, 200);
    expect(result.visible.map(item => item.id)).toEqual(["db", "row"]);
    expect(result.overflow.map(item => item.id)).toEqual(["root"]);
    expect(result.at).toBe(0);
  });
  it("includes both icon and gap in the available width", () => {
    const items = [crumb("parent", "Group"), crumb("page", "Notes")];
    expect(fitDocumentTrail(items, 150).overflow).toEqual([]);
    const withIcons = items.map(item => ({ ...item, icon: "🧩" }));
    expect(fitDocumentTrail(withIcons, 150).overflow).toEqual([withIcons[0]]);
    expect(fitDocumentTrail(withIcons, 187).visible).toEqual(withIcons);
  });
  it("keeps the leaf alone when space is extremely tight", () => {
    expect(fitDocumentTrail(chain, 10).visible.map(item => item.id)).toEqual(["row"]);
  });
  it("does not hide anything on a wide screen", () => {
    expect(fitDocumentTrail(chain, 580).visible).toEqual(chain);
    expect(fitDocumentTrail([], 500).visible).toEqual([]);
  });
});
