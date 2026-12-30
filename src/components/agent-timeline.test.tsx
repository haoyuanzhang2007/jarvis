import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AgentTimeline } from "./agent-timeline";

it.each([true, false])(
  "formats progress math and leaves code and markup inert (live %s)",
  (live) => {
    const text =
      String.raw`**整理课程**
我会把页首的 \(7\) 门课移到 2026 Fall，计算 \(x^2\)。
<img src="x"> $5 and $8` + " `\\(7\\)`";
    const html = renderToStaticMarkup(
      <AgentTimeline
        zh
        live={live}
        steps={[{ kind: "update", text, id: "a" }]}
        stage={{ phase: "retrying", attempt: 3, at: 0 }}
      />,
    );
    expect(html).toContain("页首的 7 门课");
    expect(html).toContain('class="katex"');
    expect(html).toContain("<code>\\(7\\)</code>");
    expect(html).toContain("$5 and $8");
    expect(html).not.toContain("<img");
    expect(html.includes("第 3 次重试")).toBe(live);
  },
);
