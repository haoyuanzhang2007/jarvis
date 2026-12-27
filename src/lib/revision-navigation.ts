import type { HistoryEntry, RevisionPreview } from "./revision-preview";

export type RevisionGrouping = 1 | 15 | 60 | "bookmarks";
export type RevisionGroup = {
  first: HistoryEntry;
  /** Before-image of the oldest edit. Gives the entire group's diff. */
  end: string | null;
  children: HistoryEntry[];
};

/** Entries arrive newest first. Never merge across authors, tasks, restores
 * or a named checkpoint, even when two edits land in the same minute. */
export function groupRevisions(
  entries: HistoryEntry[],
  grouping: RevisionGrouping,
) {
  const groups: RevisionGroup[] = [];
  for (const entry of entries) {
    if (grouping === "bookmarks" && !entry.label) continue;
    const prior = groups.at(-1);
    if (
      grouping !== "bookmarks" &&
      prior &&
      !entry.label &&
      !prior.first.label &&
      (entry.kind === "person" || entry.kind === "agent") &&
      prior.first.kind === entry.kind &&
      prior.first.author === entry.author &&
      prior.first.threadId === entry.threadId &&
      prior.first.model === entry.model &&
      Math.abs(
        Date.parse(prior.first.createdAt) - Date.parse(entry.createdAt),
      ) <
        grouping * 60_000
    ) {
      prior.end = entry.previousId;
      prior.children.push(entry);
    } else groups.push({ first: entry, end: entry.previousId, children: [] });
  }
  return groups;
}

export function groupOf(groups: RevisionGroup[], id: string | null) {
  return groups.find(
    (g) => g.first.id === id || g.children.some((e) => e.id === id),
  );
}

/** Only targets present in the size-bounded projection can be navigated.
 * A negative index refers to the page title, never to an editor node. */
export function revisionChanges(doc: RevisionPreview | undefined) {
  const targets: number[] = [];
  if (!doc) return targets;
  if (doc.heading.some((p) => p.op !== "equal")) targets.push(-1);
  doc.blocks.forEach((block, index) => {
    if (block.kind !== "unchanged") targets.push(index);
  });
  return targets;
}

const nouns: Record<string, [string, string]> = {
  paragraph: ["a text block", "文本块"],
  bulletList: ["a bulleted list", "无序列表"],
  orderedList: ["a numbered list", "有序列表"],
  taskList: ["a to-do list", "待办列表"],
  blockquote: ["a quote", "引用"],
  toggle: ["a toggle", "折叠块"],
  table: ["a table", "表格"],
  horizontalRule: ["a divider", "分割线"],
  tableOfContents: ["a table of contents", "目录"],
  codeBlock: ["a code block", "代码块"],
  image: ["an image", "图片"],
  meetingNotes: ["meeting notes", "会议记录"],
  interactiveVisual: ["an interactive visual", "交互图"],
  linkedDatabase: ["a database", "数据库"],
  callout: ["a callout", "提示块"],
};

export function revisionChangeLabel(
  doc: RevisionPreview,
  index: number,
  zh: boolean,
) {
  if (index === -1) return zh ? "修改了页面标题" : "edited the page title";
  const block = doc.blocks[index];
  const verb = {
    added: ["added", "添加了"],
    removed: ["deleted", "删除了"],
    moved: ["moved", "移动了"],
    changed: ["edited", "修改了"],
    unchanged: ["edited", "修改了"],
  }[block.kind][zh ? 1 : 0];
  const noun =
    block.type === "heading"
      ? (zh ? "标题 " : "a heading ") + (block.level || 1)
      : (Object.hasOwn(nouns, block.type)
          ? nouns[block.type]
          : ["a block", "区块"])[zh ? 1 : 0];
  return verb + (zh ? "" : " ") + noun;
}
