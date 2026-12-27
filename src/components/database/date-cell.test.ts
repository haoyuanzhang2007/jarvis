import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DatePanel } from "../ui/date-panel";
import { DateCell } from "./date-cell";
import type { DBProperty } from "./database-types";

describe("DateCell", () => {
  const base = {
    property: { id: "due", name: "Due", type: "DATE", config: null } as DBProperty,
    value: { start: "2026-01-02" },
    editable: true,
    errorMessage: "",
    locale: "en",
    editing: false,
    onEditingChange: () => {},
    onChange: () => {},
  };

  it("offers the calendar trigger for a legacy single-date cell", () => {
    const html = renderToStaticMarkup(createElement(DateCell, base));
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-label="Due"');
    expect(html).toContain("January 2, 2026");
  });

  it("renders both date bounds, range, time and clear controls in the popup", () => {
    const html = renderToStaticMarkup(createElement(DatePanel, {
      name: "Due", locale: "en", defaults: { allowRange: true },
      value: { start: "2026-01-02", end: "2026-01-03", allDay: true },
      now: new Date("2026-01-02T12:00:00Z"), onClear: () => {}, onCommit: () => {},
    }));
    expect(html.match(/type="text"/g)).toHaveLength(2);
    for (const label of ["End date", "Include time", "Clear", "Done", "January 2026"]) {
      expect(html).toContain(label);
    }
    expect(html).toContain('aria-label="Due End date"');
    expect(html).toContain('role="grid"');
    expect(html).toContain('data-range-start="true"');
    expect(html).toContain('data-range-end="true"');
  });

  it("respects disabled ranges and hides database options for an inline date", () => {
    const props = { name: "Due", locale: "en", value: null,
      now: new Date("2026-01-02T12:00:00Z"), onCommit: () => {} };
    const single = renderToStaticMarkup(createElement(DatePanel, {
      ...props, defaults: { allowRange: false },
    }));
    expect(single).not.toContain("End date");
    expect(single).toContain("Include time");
    const inline = renderToStaticMarkup(createElement(DatePanel, { ...props, dayOnly: true }));
    expect(inline).not.toContain('role="switch"');
    expect(inline).toContain('role="grid"');
  });

  it("shows a read-only range as text, not an editor", () => {
    const html = renderToStaticMarkup(
      createElement(DateCell, {
        ...base,
        property: {
          id: "due",
          name: "Due",
          type: "DATE",
          config: { date: { allowRange: true } },
        } as DBProperty,
        value: { start: "2026-01-02", end: "2026-01-03" },
        editable: false,
      }),
    );
    expect(html).not.toContain("<input");
    expect(html).toContain('aria-label="Due"');
  });
});
