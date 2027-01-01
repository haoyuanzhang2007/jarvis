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

it("makes a verified continuation visible and distinguishes a missing summary from an actual one", () => {
  const feedback = { connectionMs: 12, continued: true, thinking: true as const };
  const noText = renderToStaticMarkup(<AgentTimeline zh steps={[]} feedback={feedback} />);
  expect(noText).toContain("已续接原会话");
  expect(noText).toContain("12 毫秒");
  expect(noText).toContain("未返回文字摘要");
  expect(noText).not.toContain("思考摘要");
  const returned = renderToStaticMarkup(<AgentTimeline zh feedback={feedback}
    steps={[{ kind: "summary", id: "a", text: "比较两张表" }]} />);
  expect(returned).toContain("思考摘要");
  expect(returned).toContain("比较两张表");
  expect(returned).not.toContain("未返回文字摘要");
  const old = renderToStaticMarkup(<AgentTimeline zh steps={[]} />);
  expect(old).not.toContain("已连接");
  expect(old).not.toContain("思考");
});

it("keeps a deliberate expansion and folds the default live log after saving", () => {
  const steps = [{ kind: "tool", name: "read_page", state: "done" }] as const;
  const saved = (keep: boolean) => renderToStaticMarkup(
    <AgentTimeline zh steps={[...steps]} finishLog={keep ? "keep" : "fold"} />
  );
  expect(saved(true)).toContain('aria-expanded="true"');
  expect(saved(true)).not.toContain("data-finish");
  expect(saved(false)).toContain('aria-expanded="false"');
  expect(saved(false)).toContain("data-finish");
});
