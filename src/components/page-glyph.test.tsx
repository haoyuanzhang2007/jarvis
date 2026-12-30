import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PageGlyph } from "./page-glyph";

it.each(["🇬🇧", "🇨🇳", "👨‍💻", "👍🏽"])("keeps %s in one system text run", (icon) => {
  const html = renderToStaticMarkup(<PageGlyph icon={icon} />);
  expect(html).toContain("aria-hidden=\"true\"");
  expect(html).toContain("<svg");
  expect(html).toContain(">" + icon + "</text>");
  expect(html).not.toContain("href=");
});

it("leaves ordinary emoji, pictures and fallback symbols on their own paths", () => {
  expect(renderToStaticMarkup(<PageGlyph icon="🎓" />)).toContain(">🎓</span>");
  expect(renderToStaticMarkup(<PageGlyph icon="/api/files/ws/a.jpg" />)).toContain("background-image:");
  expect(renderToStaticMarkup(<PageGlyph type="DATABASE" />)).toContain("lucide-database");
});
