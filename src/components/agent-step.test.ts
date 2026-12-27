import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { AgentStep } from "@/lib/agent-progress";
import { AgentStepRow } from "./agent-step";

const html = (step: AgentStep, live = false, zh = true) =>
  renderToStaticMarkup(
    createElement(AgentStepRow, { step, live, zh, slug: "demo" }),
  );

it("distinguishes public commentary, summary headings and plain text without loading resources", () => {
  const summary = html({
    kind: "summary",
    id: "0",
    text: "## 整理笔记\n### 练习\n比较 **两份** 资料。\n<img src='https://example.com'>",
  });
  expect(summary).toContain("思考摘要");
  expect(summary).toContain("<h4>整理笔记</h4><h5>练习</h5>");
  expect(summary).toContain("<b>两份</b>");
  expect(summary).not.toContain("<img");
  const update = html({
    kind: "update",
    id: "1",
    text: "**比对目录**\n已完成。",
  });
  expect(update).toContain("进度说明");
  expect(update).toContain("<h4>比对目录</h4>");
  expect(update).not.toContain("思考摘要");
});

it("mentions the actual tool, target, returned batch and elapsed time", () => {
  const row = html({
    kind: "tool",
    name: "query_database_rows",
    state: "done",
    pageId: "db",
    viewId: "view",
    label: "作业清单",
    measure: { unit: "rows", count: 10, total: 30 },
    elapsedMs: 1543,
  });
  for (const part of [
    "/w/demo/db?v=view",
    "已查询记录",
    "作业清单",
    "query_database_rows",
    "10 / 30 行",
    "1.5 秒",
  ]) {
    expect(row).toContain(part);
  }
});

it("distinguishes errors, no changes and interrupted work from an active call", () => {
  const tool = { kind: "tool", name: "edit_page", state: "started" } as const;
  expect(html(tool, true)).toContain("正在编辑页面");
  expect(html(tool)).toContain("已停止编辑页面");
  expect(html({ ...tool, state: "error" })).toContain("未能编辑页面");
  const unchanged = html({ ...tool, state: "done", unchanged: true });
  expect(unchanged).toContain("无改动");
  expect(unchanged).not.toContain("已编辑页面");
  expect(html({ ...tool, state: "done", verb: "rename" })).toContain(
    "已重命名",
  );
});
