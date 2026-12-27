import type { RichNode } from "@/lib/blocks";
import { prosemirrorToText } from "@/lib/blocks";
import { asObject, str, type Args } from "./common";
import { locate, sameLevel } from "./child-blocks";
import { blockFormat } from "./layout";
import { linesPreview } from "./preview";

const labels: Record<string, [string, string]> = {
  indentGroup: ["Nested blocks", "嵌套块"],
  heading: ["Heading", "标题"],
  toggleHeading: ["Toggle heading", "折叠标题"],
  paragraph: ["Text", "文本"],
  columns: ["Columns", "分栏"],
  callout: ["Callout", "标注"],
  blockquote: ["Quote", "引用"],
  toggle: ["Toggle", "折叠列表"],
  bold: ["Bold", "加粗"],
  italic: ["Italic", "斜体"],
  underline: ["Underline", "下划线"],
  strike: ["Strikethrough", "删除线"],
  link: ["Link", "链接"],
  code: ["Code", "代码"],
  left: ["Left", "左对齐"],
  center: ["Centered", "居中"],
  right: ["Right", "右对齐"],
  justify: ["Justified", "两端对齐"],
  background: ["Background", "背景"],
  color: ["Text", "文字"],
  highlight: ["Highlight", "高亮"],
  gray: ["Gray", "灰色"],
  brown: ["Brown", "棕色"],
  orange: ["Orange", "橙色"],
  yellow: ["Yellow", "黄色"],
  green: ["Green", "绿色"],
  blue: ["Blue", "蓝色"],
  purple: ["Purple", "紫色"],
  pink: ["Pink", "粉色"],
  red: ["Red", "红色"],
};
const translate = (key: string, zh: boolean) =>
  labels[key]?.[zh ? 1 : 0] ?? key;
function describe(node: RichNode, zh: boolean) {
  const format = blockFormat(node);
  const tags = [
    translate(format.toggleHeading ? "toggleHeading" : str(node.type), zh),
  ];
  if (node.type === "heading") tags[0] += " " + String(node.attrs?.level ?? 1);
  if (node.type === "callout") tags[0] = str(node.attrs?.emoji) + " " + tags[0];
  if (format.open !== undefined)
    tags[0] = (format.open ? "▾ " : "▸ ") + tags[0];
  if (format.columns) {
    const total = format.columns.reduce((sum, col) => sum + col.width, 0) || 1;
    tags.push(
      format.columns
        .map((col) => Math.round((col.width * 100) / total) + "%")
        .join(" / "),
    );
  }
  if (format.background)
    tags.push(
      translate(str(format.background), zh) + " " + translate("background", zh),
    );
  if (format.align) tags.push(translate(format.align, zh));
  for (const style of format.styles ?? []) {
    const [kind, tone] = style.split("=");
    tags.push(
      tone
        ? translate(tone, zh) + " " + translate(kind, zh)
        : translate(kind, zh),
    );
  }
  const body = prosemirrorToText({ content: [node] })
    .split("\n")
    .filter(Boolean)
    .slice(0, 3)
    .join(" · ");
  return tags.join(" · ") + (body ? "\n" + body : "");
}

/** Preview formatting that has no visible Markdown diff. Localize only
 * generated labels, never names, page text or the phrase being edited. */
export function formatPreview(before: unknown, after: unknown, args: Args) {
  const beforeNodes = asObject(before).content;
  let target = asObject(after).content;
  if (!Array.isArray(beforeNodes) || !Array.isArray(target)) return;
  let source: RichNode[] = beforeNodes;
  let start: number, end: number;
  try {
    const selected = locate(source, str(args.blockId));
    start = selected.at;
    end = sameLevel(source, selected, args.lastBlockId);
    source = selected.nodes;
    for (const at of selected.path) {
      if (!Array.isArray(target)) return;
      target = target[at]?.content;
    }
  } catch {
    return;
  }
  if (!Array.isArray(target)) return;
  if (start < 0 || end < start) return;
  if (args.action === "indent" && start > 0) start--;
  const sample = (nodes: RichNode[], n: number, zh: boolean) =>
    nodes
      .slice(start, start + Math.min(n, 4))
      .map((x) => describe(x, zh))
      .join("\n") + (n > 4 ? "\n…" : "");
  const count = end - start + 1;
  const changes = (zh: boolean) =>
    linesPreview(
      sample(source, count, zh),
      sample(target, count + target.length - source.length, zh),
    );
  const en = changes(false),
    zh = changes(true);
  if (en && zh) return { ...en, zh: { before: zh.before, after: zh.after } };
}
