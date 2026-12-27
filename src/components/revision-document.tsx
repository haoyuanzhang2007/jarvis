"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  ChartNoAxesCombined,
  Image as ImageIcon,
  FileText,
  ArrowRightLeft,
  Mic,
  SquarePen,
} from "lucide-react";
import type {
  PreviewBlock,
  PreviewStyle,
  RevisionPreview,
} from "@/lib/revision-preview";
import type { TextDiff } from "@/lib/text-diff";

function Words({
  pieces,
  styles = [],
  highlight,
}: {
  pieces: TextDiff;
  styles?: PreviewStyle[];
  highlight: boolean;
}) {
  let offset = 0,
    style = 0;
  return (
    <>
      {pieces.map(({ op, text }, index) => {
        if (op === "delete")
          return highlight ? <del key={index}>{text}</del> : null;
        const children: ReactNode[] = [];
        let pos = offset;
        offset += text.length;
        while (style < styles.length && styles[style].start < offset) {
          const run = styles[style];
          if (run.end <= pos) {
            style++;
            continue;
          }
          if (run.start > pos)
            children.push(
              text.slice(
                pos - (offset - text.length),
                run.start - (offset - text.length),
              ),
            );
          const start = Math.max(pos, run.start);
          pos = Math.min(offset, run.end);
          children.push(
            <span
              className={run.marks.map((m) => "rev-" + m).join(" ")}
              key={style}
            >
              {text.slice(
                start - (offset - text.length),
                pos - (offset - text.length),
              )}
            </span>,
          );
          if (run.end <= offset) style++;
          else break;
        }
        if (pos < offset)
          children.push(text.slice(pos - (offset - text.length)));
        return op === "insert" && highlight ? (
          <ins key={index}>{children}</ins>
        ) : (
          <span key={index}>{children}</span>
        );
      })}
    </>
  );
}
const media = {
  image: ["Image", "图片", ImageIcon],
  animatedImage: ["Image", "图片", ImageIcon],
  pdfPreview: ["PDF", "PDF", FileText],
  file: ["File", "文件", FileText],
  video: ["Video", "视频", FileText],
  embed: ["Embed", "嵌入", FileText],
  interactiveVisual: ["Interactive visual", "交互图", ChartNoAxesCombined],
  umlDiagram: ["Diagram", "示意图", ChartNoAxesCombined],
  meetingNotes: ["Meeting notes", "会议记录", Mic],
} as const;
function Block({
  block,
  highlight,
  markup,
  focused,
  zh,
}: {
  block: PreviewBlock;
  highlight: boolean;
  markup: boolean;
  focused: boolean;
  zh: boolean;
}) {
  const { type, level, pieces, kind, styles, table } = block;
  const marks = highlight && (markup || kind === "removed");
  if (!highlight && kind === "removed") return null;
  const badge = Object.hasOwn(media, type)
    ? media[type as keyof typeof media]
    : null;
  const Icon = badge?.[2];
  const changed =
    highlight && kind === "changed" && pieces.every((p) => p.op === "equal");
  return (
    <div
      data-block={type}
      data-focused-change={focused || undefined}
      data-level={level}
      data-change={highlight ? kind : undefined}
      className="rev-block"
      dir="auto"
    >
      {Icon && badge && (
        <span className="rev-media">
          <Icon aria-hidden />
          {badge[zh ? 1 : 0]}
        </span>
      )}
      {table ? (
        <div className="rev-table">
          <table>
            <tbody>
              {table.map((row, r) =>
                !marks && row.every((cell) => cell.removed) ? null : (
                  <tr key={r}>
                    {row.map((cell, i) => {
                      if (cell.removed && !marks) return null;
                      const Tag = cell.header ? "th" : "td";
                      return (
                        <Tag
                          key={i}
                          colSpan={cell.colSpan}
                          rowSpan={cell.rowSpan}
                        >
                          <Words
                            pieces={cell.pieces}
                            styles={cell.styles}
                            highlight={marks}
                          />
                        </Tag>
                      );
                    })}
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <Words pieces={pieces} styles={styles} highlight={marks} />
      )}
      {changed && (
        <span className="rev-note">
          <SquarePen aria-hidden />
          {badge
            ? zh
              ? "内容有修改"
              : "Content changed"
            : zh
              ? "样式有修改"
              : "Formatting changed"}
        </span>
      )}
      {highlight && block.from !== undefined && (
        <span className="rev-note">
          <ArrowRightLeft aria-hidden />
          {zh
            ? "原为第 " + block.from + " 块"
            : "Moved from block " + block.from}
        </span>
      )}
    </div>
  );
}

export function RevisionDocument({
  data,
  zh,
  highlight,
  onlyChanges,
  focusIndex,
  markup = true,
}: {
  data: RevisionPreview;
  zh: boolean;
  highlight: boolean;
  onlyChanges: boolean;
  focusIndex?: number;
  markup?: boolean;
}) {
  const [count, setCount] = useState(180);
  const page = useRef<HTMLElement>(null);
  const focused =
    highlight && focusIndex !== undefined ? data.blocks[focusIndex] : undefined;
  const blocks =
    onlyChanges && highlight
      ? data.blocks.filter((item) => item.kind !== "unchanged")
      : data.blocks;
  // Include a distant selected change even when the preview was paginated.
  const visible = Math.max(count, focused ? blocks.indexOf(focused) + 1 : 0);
  useLayoutEffect(() => {
    const target = page.current?.querySelector<HTMLElement>(
      "[data-focused-change]",
    );
    const pane = page.current?.parentElement;
    if (!target || !pane) return;
    const bounds = target.getBoundingClientRect();
    const clip = pane.getBoundingClientRect();
    if (bounds.top >= clip.top + 10 && bounds.bottom <= clip.bottom - 76)
      return;
    const offset = Math.max(24, (clip.height - 76 - bounds.height) / 2);
    pane.scrollTop += bounds.top - clip.top - offset;
  }, [focusIndex, highlight, onlyChanges, markup]);
  const hasTitle = data.heading.some((p) => p.op !== "delete" && p.text);
  return (
    <article
      ref={page}
      className="rev-document"
      data-testid="version-inline-diff"
    >
      <h1
        dir="auto"
        data-focused-change={(highlight && focusIndex === -1) || undefined}
      >
        <Words pieces={data.heading} highlight={highlight && markup} />
        {!hasTitle && (
          <span className="rev-placeholder">{zh ? "无标题" : "Untitled"}</span>
        )}
      </h1>
      {blocks.slice(0, visible).map((block) => (
        <Block
          key={block.id}
          block={block}
          highlight={highlight}
          markup={markup}
          focused={block === focused}
          zh={zh}
        />
      ))}
      {onlyChanges && highlight && !data.modified && (
        <p className="rev-muted">
          {zh
            ? "两个版本的正文相同。"
            : "These versions have the same content."}
        </p>
      )}
      {blocks.length > visible ? (
        <button
          className="rev-button rev-more"
          onClick={() => setCount(visible + 250)}
        >
          {zh ? "继续显示" : "Show more"} · {visible} / {blocks.length}
        </button>
      ) : data.omitted ? (
        <p className="rev-muted">
          {zh
            ? "这是部分预览。恢复时会使用完整版本。"
            : "Preview shortened. Restore uses the full version."}
        </p>
      ) : null}
    </article>
  );
}
