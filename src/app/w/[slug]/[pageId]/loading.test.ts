import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// The workspace loading boundary chooses this shape for a document.
import PageRouteLoading from "@/components/page-skeleton";

describe("PageRouteLoading skeleton", () => {
  const html = renderToStaticMarkup(createElement(PageRouteLoading));

  it("announces itself as a busy, polite region", () => {
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('aria-live="polite"');
  });

  it("paints every bar with the sanctioned token skeleton fill", () => {
    const bars = html.match(/notion-skeleton/g) ?? [];
    // breadcrumb (2) + title bar + icon — at least four, never a raw hex.
    expect(bars.length).toBeGreaterThanOrEqual(4);
    expect(html).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(html).toContain("animate-shimmer");
  });

  it("shapes the body as paragraph lines", () => {
    const paragraphs = html.match(/data-skeleton="text"/g) ?? [];
    expect(paragraphs.length).toBeGreaterThan(1);
    expect(html).toContain("Loading page");
  });
});
