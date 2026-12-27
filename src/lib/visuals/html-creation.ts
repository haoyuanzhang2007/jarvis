import { MAX_SOURCE, makeVisual } from "./spec";

export const htmlPresets = [
  [
    "Slides",
    "幻灯片",
    "分页展示，支持上一页、下一页和键盘翻页",
    "slides with previous, next and keyboard controls",
  ],
  [
    "Dashboard",
    "仪表盘",
    "用真实数据做可筛选的仪表盘，无数据时清楚标注示例",
    "a filterable dashboard using real figures, labeling any sample data",
  ],
  [
    "Report",
    "报告",
    "有关键结论、证据、可交互图表的报告",
    "a report with conclusions, evidence and interactive charts",
  ],
  [
    "Explainer",
    "互动讲解",
    "分步图解，带可调整的参数和结果反馈",
    "a step-by-step illustrated explanation with adjustable inputs and feedback",
  ],
  [
    "Prototype",
    "原型",
    "可以点击操作、演示核心流程的产品原型",
    "a clickable prototype of the core product flow",
  ],
  [
    "Game",
    "游戏",
    "规则清晰、可重玩的原创小游戏",
    "an original replayable mini-game with clear rules",
  ],
] as const;
export type HtmlPreset = (typeof htmlPresets)[number];

export function htmlCreationPrompt(
  zh: boolean,
  idea: string,
  preset?: HtmlPreset,
) {
  const request = [preset?.[zh ? 2 : 3], idea.trim()]
    .filter(Boolean)
    .join(zh ? "。" : "\n");
  return zh
    ? "结合当前页面的内容，创建交互式 HTML。" +
        request +
        "\n用 edit_selection 将选中的空 HTML 区块替换为单个 html-live 围栏，不改动其他内容。请内嵌 CSS 和脚本，适配窄屏，提供真实可操作的控件。禁止外部资源和网络请求。"
    : "Create interactive HTML based on this page. " +
        request +
        "\nUse edit_selection to replace the selected empty HTML block with one html-live fence. Leave other content intact. Use inline CSS and JavaScript, working controls and responsive layout. No external resources or network requests.";
}

export async function htmlUpload(file: File, zh: boolean) {
  if (!/\.html?$/i.test(file.name))
    throw new Error(
      zh ? "请选择 .html 或 .htm 文件。" : "Choose an .html or .htm file.",
    );
  const limit = zh
    ? "请使用 16 万字符以内的 HTML 文件。"
    : "Use an HTML file with up to 160,000 characters.";
  if (file.size > MAX_SOURCE * 4) throw new Error(limit);
  const source = await file.text();
  if (source.length > MAX_SOURCE) throw new Error(limit);
  if (!source.trim() || source.includes("\0"))
    throw new Error(
      zh
        ? "文件为空或不是有效的 HTML 文本。"
        : "This file is empty or contains binary data.",
    );
  return makeVisual("html", source, file.name.replace(/\.html?$/i, ""));
}
