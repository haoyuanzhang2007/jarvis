import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const view = readFileSync("src/components/database/database-view.tsx", "utf8");
const renderers = readFileSync("src/components/database/view-renderers.tsx", "utf8");
const content = readFileSync("src/components/database/view-content.ts", "utf8");
const gallery = readFileSync("src/components/database/gallery-view.tsx", "utf8");

describe("database lazy surfaces", () => {
  it("does not statically import chart, timeline, calendar, form, or property options", () => {
    expect(view).not.toMatch(/import\s*\{[^}]*\b(ChartView|TimelineView|CalendarView|FormView)\b[^}]*\}/);
    expect(view).not.toMatch(/import\s*\{[^}]*\bPropertyOptionsEditor\b[^}]*\}/);
  });

  it("does not re-export CalendarView from the eager renderer modules", () => {
    expect(renderers).not.toMatch(/export\s*\{\s*CalendarView\s*\}/);
    expect(gallery).not.toMatch(/export\s*\{\s*CalendarView\s*\}/);
  });

  it("keeps view code behind lazy imports and a stable fallback while switching", () => {
    for (const renderer of ["timeline-chart-views", "form-view", "form-builder", "map-view", "database-canvas", "feed-view"]) {
      expect(content).toContain('import("./' + renderer + '")');
      expect(content).not.toContain('from "./' + renderer + '"');
    }
    expect(content).toMatch(/LazyCalendarView\s*=\s*lazy\(/);
    expect(content).toMatch(/LazyFormView\s*=\s*lazy\(/);
    const views = view.match(/<Suspense fallback=\{<ViewFallback \/>\}>([\s\S]*?)<\/Suspense>/)?.[1];
    expect(views).toContain("<LazyCalendarView");
    expect(views).toContain("<LazyFormView");
    expect(views).toContain("<BoardView");
  });
});
