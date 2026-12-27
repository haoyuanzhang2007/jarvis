import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getCurrentUser } from "@/lib/auth";
import RootLayout from "./layout";

vi.mock("@/lib/auth", () => ({
  getCurrentUser: vi.fn(),
}));

// Vitest does not run the Next PostCSS pipeline; stub the stylesheet import.
vi.mock("katex/dist/katex.min.css", () => ({}));
vi.mock("./equations.css", () => ({}));
vi.mock("./globals.css", () => ({}));
vi.mock("./database.css", () => ({}));
vi.mock("./chart.css", () => ({}));
vi.mock("./form.css", () => ({}));
vi.mock("./map.css", () => ({}));
vi.mock("./schedule.css", () => ({}));
vi.mock("./page-decoration.css", () => ({}));
vi.mock("./workspace-tools.css", () => ({}));
vi.mock("./workspace.css", () => ({}));
vi.mock("./page-activity.css", () => ({}));
vi.mock("./personal-settings.css", () => ({}));
vi.mock("./preset-settings.css", () => ({}));
vi.mock("./desktop-print.css", () => ({}));
vi.mock("./sidebar.css", () => ({}));
vi.mock("./meeting-center.css", () => ({}));
vi.mock("./inline-date.css", () => ({}));
vi.mock("./inline-emoji.css", () => ({}));
vi.mock("./code-block.css", () => ({}));
vi.mock("./simple-table.css", () => ({}));
vi.mock("./article-lists.css", () => ({}));
vi.mock("./inbox.css", () => ({}));
vi.mock("./finder.css", () => ({}));
vi.mock("./discussions.css", () => ({}));
vi.mock("./page-outline.css", () => ({}));
vi.mock("./presentation.css", () => ({}));
vi.mock("./assistant.css", () => ({}));
vi.mock("./jarvis.css", () => ({}));
vi.mock("../../src-tauri/dist/launch.css", () => ({}));
vi.mock("./agent-suggestions.css", () => ({}));
vi.mock("./visuals.css",()=>({}));
vi.mock("./skills.css", () => ({}));
vi.mock("./media-blocks.css", () => ({}));
vi.mock("./x-post.css", () => ({}));
vi.mock("@xyflow/react/dist/style.css", () => ({}));

// UI chrome is irrelevant to the document-shell contract (check:a11y audits
// html lang/dir, skip link, landmarks) — pass children through, skip the rest.
vi.mock("@/components/theme-provider", async () => {
  const { createElement: h } = await import("react");
  return {
    ThemeProvider: ({ children }: { children?: ReactNode }) => h("div", null, children ?? null),
  };
});
vi.mock("@/components/ui/tooltip", async () => {
  const { createElement: h } = await import("react");
  return {
    TooltipProvider: ({ children }: { children?: ReactNode }) => h("div", null, children ?? null),
  };
});
vi.mock("@/components/action-error-guard", () => ({
  ActionErrorGuard: () => null,
}));
vi.mock("@/components/ui/toaster", () => ({
  Toaster: () => null,
}));

// Structural contract copied from scripts/check-a11y.mjs — the audit the app
// must satisfy even while the database is unreachable (B46 failure mode:
// root-layout getCurrentUser() threw P1001 and Next served a bare document).
const hasLangDir = (html: string) =>
  /<html[^>]+lang="[a-z-]+"/i.test(html) && /<html[^>]+dir="(ltr|rtl)"/i.test(html);
const hasSkipLink = (html: string) => /<a[^>]+href="#main"/i.test(html);

describe("root layout shell when the session lookup fails (DB outage)", () => {
  beforeEach(() => {
    vi.mocked(getCurrentUser).mockReset();
  });

  it("still renders lang/dir and the skip link when getCurrentUser rejects", async () => {
    vi.mocked(getCurrentUser).mockRejectedValue(
      new Error("P1001: Can't reach database server at `localhost:5433`"),
    );
    const tree = await RootLayout({ children: createElement("div", null, "content") });
    const html = renderToStaticMarkup(tree);
    expect(hasLangDir(html)).toBe(true);
    expect(hasSkipLink(html)).toBe(true);
    expect(html).toContain("content");
  });

  it("keeps the user locale direction on the happy path", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue({
      id: "u1",
      email: "demo@example.test",
      name: "Demo",
      avatarUrl: null,
      theme: "light",
      locale: "ar",
    });
    const tree = await RootLayout({ children: createElement("div", null, "content") });
    const html = renderToStaticMarkup(tree);
    expect(hasLangDir(html)).toBe(true);
    expect(html).toContain('dir="rtl"');
  });
});

// The mode is the one fact about the deployment only the *server* knows, and it
// has to reach the document: the shell navigates its window from its own page to
// the served app, so a global object injected before the navigation is gone by
// the time the app runs (`isDesktop()` answered false inside the installed app).
describe("the mode the server renders into the document", () => {
  beforeEach(() => {
    vi.mocked(getCurrentUser).mockReset();
    vi.mocked(getCurrentUser).mockResolvedValue(null);
  });

  afterEach(() => {
    delete process.env.LATENT_RUNTIME;
    delete process.env.LATENT_STANDALONE;
  });

  const documentShell = async () =>
    renderToStaticMarkup(
      await RootLayout({ children: createElement("div", null, "content") }),
    );

  it("marks the hosted site as the site", async () => {
    expect(await documentShell()).toContain('data-latent-runtime="site"');
  });

  it("marks the desktop app's own server as the app", async () => {
    // The shell sets this for its child process (`src-tauri/src/sidecar.rs`).
    process.env.LATENT_RUNTIME = "desktop";
    expect(await documentShell()).toContain('data-latent-runtime="desktop"');
  });

  it("marks the desktop build as the app even when the shell did not say so", async () => {
    // `scripts/desktop/prepare.mjs` bakes this into the payload.
    process.env.LATENT_STANDALONE = "1";
    expect(await documentShell()).toContain('data-latent-runtime="desktop"');
  });
});
