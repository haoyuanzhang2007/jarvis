import type { Suggestion } from "./suggestions";
import { commonPrefix, commonSuffix, diffText, type DiffSegment } from "./text-diff";

/** Offsets in the edited block's UTF-16 text. Removed characters are widgets
 * and never become editor content, copied text or a comment offset. */
export function reviewRuns(item: Suggestion): DiffSegment[] {
  const before = item.kind === "insert" ? "" : item.before?.text ?? "";
  const after = item.after?.text ?? "";
  const start = commonPrefix(before, after);
  const end = commonSuffix(before, after, start);
  // Bound the diff's edit graph on large paste/replace operations.
  if (before.length + after.length - 2 * (start + end) < 384) return diffText(before, after);
  const parts: DiffSegment[] = [
    { op: "equal", text: before.slice(0, start) },
    { op: "delete", text: before.slice(start, before.length - end) },
    { op: "insert", text: after.slice(start, after.length - end) },
    { op: "equal", text: after.slice(after.length - end) },
  ];
  return parts.filter(run => run.text);
}

export type Decision = "accepted" | "rejected" | "withdrawn";
export type ReviewSummary = {
  key: string;
  blockId: string;
  added: string;
  removed: string;
  kind: "text" | "format" | "insert" | "delete";
  decision?: Decision;
};

function brief(value: string) {
  return value.length <= 760 ? value : value.slice(0, /[\ud800-\udbff]/.test(value[759]) ? 759 : 760) + "…";
}

export function describeReview(item: Suggestion): ReviewSummary {
  const runs = reviewRuns(item);
  const extract = (op: "insert" | "delete") => brief(
    runs.filter(run => run.op === op).map(run => run.text).join(" … "),
  );
  const added = extract("insert");
  const removed = extract("delete");
  return {
    key: item.id, blockId: item.blockId, added, removed,
    kind: added || removed ? "text" : item.kind === "replace" ? "format" : item.kind,
  };
}

export function reviewText(edit: ReviewSummary, zh: boolean) {
  if (edit.kind === "insert") return zh ? "添加区块" : "Add a block";
  if (edit.kind === "delete") return zh ? "删除区块" : "Delete a block";
  if (edit.kind === "format") return zh ? "调整格式或区块内容" : "Change formatting or block content";
  if (!edit.removed) return (zh ? "添加“" : "Add “") + edit.added + "”";
  if (!edit.added) return (zh ? "删除“" : "Delete “") + edit.removed + "”";
  return (zh ? "将“" : "Replace “") + edit.removed + (zh ? "”替换为“" : "” with “") + edit.added + "”";
}

export function readReview(input: unknown): ReviewSummary | undefined {
  if (!input || typeof input !== "object") return;
  const { key, blockId, added, removed, kind, decision } = input as Record<string,unknown>;
  if (typeof key !== "string" || typeof blockId !== "string" || !blockId || blockId.length > 120 ||
      !["insert:", "replace:", "delete:"].some(prefix => key === prefix + blockId) ||
      (kind !== "insert" && kind !== "delete" && kind !== "format" && kind !== "text") ||
      typeof added !== "string" || added.length > 761 ||
      typeof removed !== "string" || removed.length > 761 ||
      !(decision === undefined || decision === "accepted" || decision === "rejected" || decision === "withdrawn")) return;
  return { key, blockId, added, removed, kind, ...(decision ? { decision } : {}) };
}
