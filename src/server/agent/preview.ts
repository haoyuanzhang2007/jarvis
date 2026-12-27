import type { AgentChange } from "@/lib/agent-changes";
import { docToMarkdown } from "@/lib/blocks";

type PageText = { title: string; content: unknown };

/** Turn rich text into a readable change, keeping the markup when the marks
 * themselves changed. Files retain all literal Markdown characters. */
export function pagePreview(before: PageText | undefined, after: PageText) {
  const text = (page: PageText | undefined, inlineMarks = false) =>
    page ? [page.title, docToMarkdown(page.content, { inlineMarks })].filter(Boolean).join("\n\n") : "";
  return changePreview(text(before), text(after)) ?? changePreview(text(before, true), text(after, true));
}


const lead = (s: string, i: number) => s.charCodeAt(i) >= 0xd800 && s.charCodeAt(i) <= 0xdbff;
const trail = (s: string, i: number) => s.charCodeAt(i) >= 0xdc00 && s.charCodeAt(i) <= 0xdfff;
const partialWord = (text: string, i: number) => i > 0 && i < text.length &&
  /[a-zA-Z0-9_]/.test(text[i - 1]) && /[a-zA-Z0-9_]/.test(text[i]);

// Bound each excerpt independently. Keep both ends of long changes and never
// put an unpaired surrogate into Postgres JSON or the streamed receipt.
function clip(text: string) {
  if (text.length <= 1200) return text;
  const left = lead(text, 849) ? 849 : 850;
  const right = trail(text, text.length - 330) ? text.length - 329 : text.length - 330;
  return text.slice(0, left) + "\n…\n" + text.slice(right);
}

/** Each side of a settings or batch edit must include the full row label.
 * Inline prefix/suffix folding would separate the first value from its row. */
export function linesPreview(before: string, after: string): AgentChange["preview"] {
  if (before === after) return;
  return { before: clip(before), after: clip(after),
    ...(Math.max(before.length, after.length) > 1200 ? { truncated: true } : {}) };
}

/** Common text is shown once, in muted type. A pure addition has no deletion. */
export function changePreview(before: string, after: string): AgentChange["preview"] {
  if (before === after) return;
  let start = 0;
  const n = Math.min(before.length, after.length);
  while (start < n && before[start] === after[start]) start++;
  if (trail(before, start) || trail(after, start)) start--;
  let end = 0;
  while (end < n - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  if (trail(before, before.length - end) || trail(after, after.length - end)) end--;

  // Highlight a whole changed word for Latin text. Do not expand a one-word
  // edit into a 10,000-character token, or split adjacent CJK characters.
  for (let i = 0; i < 25 && start > 0 && partialWord(before, start) && partialWord(after, start); ++i) start--;
  for (let i = 0; i < 25 && end > 0 && partialWord(before, before.length - end) && partialWord(after, after.length - end); ++i) end--;

  const removed = before.slice(start, before.length - end);
  const inserted = after.slice(start, after.length - end);
  const append = !removed && !end && /^\r?\n/.test(inserted);
  const prepend = !removed && !start && /\n$/.test(inserted);
  const boundary = Math.max(0, start - 72);
  const prefix = before.slice(boundary + (trail(before, boundary) ? 1 : 0), start);
  const limit = before.length - end + Math.min(end, 72);
  const suffix = before.slice(before.length - end, limit - (lead(before, limit - 1) ? 1 : 0));
  const leading = append ? "" : prefix.slice(prefix.lastIndexOf("\n") + 1);
  const trailing = prepend ? "" : suffix.split(/\r?\n/, 1)[0];
  return {
    before: clip(removed),
    after: clip(append || prepend ? inserted.replace(/^(?:\r?\n)+|(?:\r?\n)+$/g, "") || inserted : inserted),
    ...(leading && { leading: (boundary && !prefix.includes("\n") ? "…" : "") + leading }),
    ...(trailing && { trailing: trailing + (end > 72 && !suffix.includes("\n") ? "…" : "") }),
    truncated: Math.max(removed.length, inserted.length) > 1200,
  };
}

