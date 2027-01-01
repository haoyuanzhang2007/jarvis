import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BookmarkCardSurface } from "./bookmark";

/**
 * ds05 — bookmark card. The Tiptap node view is split into the presentational
 * `BookmarkCardSurface`, so the loading skeleton, the error ink and the loaded
 * card can all be rendered with `renderToStaticMarkup` from the node test
 * environment (no DOM).
 */

const renderCard = (props: Parameters<typeof BookmarkCardSurface>[0] = {}): string =>
  renderToStaticMarkup(createElement(BookmarkCardSurface, props));

describe("BookmarkCardSurface — loading", () => {
  it("renders a layout-shaped skeleton", () => {
    const html = renderCard({ state: "loading" });
    expect(html).toContain('data-bookmark-state="loading"');
    expect(html).toContain('aria-busy="true"');
    // The shared Skeleton fill + card frame (so nothing shifts on load).
    expect(html).toContain("notion-skeleton");
    expect(html).toContain('data-skeleton="card"');
    expect(html).not.toContain("latent-bookmark-card");
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });
});

describe("BookmarkCardSurface — ready", () => {
  it("places the site icon above the title and keeps the full address without a cover", () => {
    const url = "https://jobs.example.org/open?id=8&campus=1";
    const html = renderCard({ title: "招聘", description: "招聘", url, icon: "/icon.svg" });
    expect(html).toMatch(/latent-bookmark-site.*latent-bookmark-favicon.*latent-bookmark-title.*招聘.*latent-bookmark-host.*open\?id=8&amp;campus=1/);
    expect(html).not.toContain("latent-bookmark-desc");
    expect(html).not.toContain("latent-bookmark-thumbnail");
  });
  it("announces a new preview without a spinner competing with the address", () => {
    const html = renderCard({ previewing: true, host: "jobs.example.org", url: "https://jobs.example.org/detail" });
    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(/latent-bookmark-title[^>]*>jobs\.example\.org</);
    expect(html).not.toContain("lucide-loader-circle");
  });
  it("keeps plain sites free of synthetic artwork and duplicate text", () => {
    const card = renderCard({ title: "Example Domain", url: "https://example.org/",
      description: "A short introduction to this website." });
    expect(card).toMatch(/latent-bookmark-site[^>]*><\/span>/);
    expect(card).not.toMatch(/lucide-globe|latent-bookmark-favicon|latent-bookmark-thumbnail/);
    expect(card).toMatch(/Example Domain.*latent-bookmark-desc.*A short introduction.*latent-bookmark-host/);
    const loading = renderCard({ refreshing: true, title: "Example Domain", url: "https://example.org/" });
    expect(loading).toContain('aria-busy="true"');
    expect(loading).toMatch(/latent-bookmark-host.*lucide-loader-circle/);
  });

  it("renders the token-based link card with its hover treatment", () => {
    const html = renderCard({
      url: "https://example.com/article",
      title: "Example article",
      description: "A short summary",
      image: "https://cdn.example.com/thumb.png",
      icon: "https://example.com/favicon.ico",
      host: "example.com",
    });
    expect(html).toContain('data-bookmark-state="ready"');
    expect(html).toContain("latent-bookmark-card");
    // Chrome comes from tokens: border / surface / radius.
    expect(html).toContain("border-border");
    expect(html).toContain("bg-surface");
    expect(html).toContain("rounded-card");
    // Hover/press settle through the utilities, never a size change.
    expect(html).toContain("u-surface");
    expect(html).toContain("u-interactive");
    expect(html).toContain("hover:bg-surface-2");
    // The structural hooks the e2e selectors rely on stay put.
    expect(html).toContain("latent-bookmark-link");
    expect(html).toContain("latent-bookmark-title");
    expect(html).toContain("latent-bookmark-image");
    expect(html).toContain("latent-bookmark-actions");
    expect(html).toContain('aria-label="Edit link"');
    expect(html).toContain('aria-label="Remove"');
    expect(html).toContain("Example article");
    expect(html).toContain("example.com");
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });

  it("frames a provider embed with the overlay/surface tokens", () => {
    const html = renderCard({
      url: "https://example.com/article",
      host: "example.com",
      embedUrl: "https://www.youtube.com/embed/abc",
    });
    expect(html).toContain("latent-bookmark-embed");
    expect(html).toContain("bg-overlay");
    expect(html).toContain('sandbox="allow-scripts allow-same-origin"');
    expect(html).toContain('loading="lazy"');
  });
});

describe("BookmarkCardSurface — error", () => {
  it("renders inline danger ink", () => {
    const html = renderCard({ state: "error", error: "Enter a valid web address." });
    expect(html).toContain('data-bookmark-state="error"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("text-danger");
    expect(html).toContain("Enter a valid web address.");
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });

  it("falls back to a message when none is given", () => {
    const html = renderCard({ state: "error" });
    expect(html).toContain("Couldn&#x27;t load this link.");
  });
});

describe("tokens-only guard", () => {
  const source = readFileSync(new URL("./bookmark.tsx", import.meta.url), "utf8");
  // Mirror `scripts/check-design-system.mjs`: comment lines (which may quote a
  // URL fragment like `owner/repo#123`) are not code.
  const code = source
    .split(/\r?\n/)
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join("\n");

  it("carries no raw hex and no legacy palette class", () => {
    expect(code).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(code).not.toMatch(
      /\b(?:bg|text|border|ring)-(?:red|blue|green|amber|orange|yellow|purple|pink|teal|emerald|slate|gray|zinc|neutral)-\d{2,3}\b/,
    );
  });
});
