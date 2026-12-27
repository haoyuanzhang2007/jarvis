/** A chooser preview may carry short runs of plain text, never document HTML,
 * stored URLs, the raw attributes of an embed or data from a linked page. */
export type PreviewLine = {
  kind: "heading" | "text" | "bullet" | "quote" | "code" | "attachment";
  text: string;
  /** Only page cards resolve these IDs, against the viewer's existing tree. */
  pageId?: string;
  equations?: string[];
};

const attachments = new Map([
  ["image", "Image"], ["audio", "Audio"], ["video", "Video"], ["file", "File"],
  ["pdf", "PDF"], ["embed", "Embed"], ["htmlEmbed", "Embed"], ["visual", "Interactive block"],
  ["linkedDatabase", "Database"], ["interactiveVisual", "Interactive block"],
  ["bookmark", "Bookmark"], ["meetingNotes", "Meeting notes"], ["blockMath", "Equation"],
  ["table", "Table"], ["database", "Database"], ["horizontalRule", "Divider"],
]);

export function searchPreviewLines(doc: unknown, format: "search" | "page" = "search"): PreviewLine[] {
  const card = format === "page";
  const limit = card ? 4 : 18;
  const lines: PreviewLine[] = [];
  let budget = card ? 640 : 1600;
  let formulaBudget = 12;
  let visited = 0;
  function walk(node: unknown, depth: number, target?: PreviewLine) {
    if (!node || typeof node !== "object" || depth > 10 || ++visited > 450 || budget <= 0) return;
    const { type, content, text } = node as { type?: string; content?: unknown; text?: unknown };
    if (!type || typeof type !== "string") return;
    if (card && type === "paragraph" && !target && Array.isArray(content) && content.length === 1) {
      const link = content[0];
      const id = link?.attrs?.id;
      if (link?.type === "mention" && link.attrs?.type === "page" &&
          typeof id === "string" && /^[\w-]{1,150}$/.test(id)) {
        lines.push({ kind: "text", text: "", pageId: id });
        return;
      }
    }
    if (card && (type === "inlineMath" || type === "blockMath")) {
      const latex = (node as { attrs?: { latex?: unknown } }).attrs?.latex;
      if (formulaBudget > 0 && typeof latex === "string" && latex.length <= Math.min(180, budget) && latex.trim()) {
        formulaBudget--;
        const line = target ?? { kind: "text", text: "" };
        (line.equations ??= []).push(latex);
        line.text += "\uFFFC";
        budget -= latex.length;
        if (!target) lines.push(line);
        return;
      }
      if (target) target.text += "…";
    }
    if (target && (type === "text" || type === "hardBreak")) {
      const part = type === "hardBreak" ? " " : typeof text === "string" ? text : "";
      const room = Math.min(380 - target.text.length, budget);
      if (room > 0) {
        const span = part.slice(0, room);
        target.text += card ? span.replaceAll("\uFFFC", " ") : span;
        budget -= Math.min(part.length, room);
      }
      return;
    }
    const label = attachments.get(type);
    if (label) {
      if (!target && lines.length < limit) lines.push({ kind: "attachment", text: label });
      return;
    }
    if (!Array.isArray(content)) return;
    const kind = type === "heading" ? "heading" : type === "codeBlock" ? "code" :
      type === "blockquote" || type === "callout" ? "quote" :
      type === "listItem" || type === "taskItem" ? "bullet" :
      type === "paragraph" ? "text" : null;
    const line: PreviewLine | undefined = target ?? (kind ? { kind, text: "" } : undefined);
    for (const child of content) {
      if (lines.length >= limit || visited >= 450 || budget <= 0 || (line && line.text.length >= 380)) break;
      walk(child, depth + 1, line);
    }
    if (!target && line?.text.trim()) {
      line.text = line.text.trim();
      lines.push(line);
    }
    if (target && type === "paragraph" && target.text.length < 380) target.text += " ";
  }
  walk(doc, 0);
  return lines;
}

/** Group visits by local calendar days, including short or long DST days. */
export function visitPeriod(at: number, now: Date) {
  if (!Number.isFinite(at) || at <= 0) return "Suggested";
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const days = (day(now) - day(new Date(at))) / 86400000;
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? "Past week" :
    days < 30 ? "Past 30 days" : "Older";
}

export const defaultFindDisplay = { preview: true, filters: true, snippets: true, recent: true };

export function findDisplayPrefs(raw: string | null) {
  const prefs = { ...defaultFindDisplay };
  try {
    const saved = JSON.parse(raw ?? "{}");
    for (const key of Object.keys(prefs) as (keyof typeof prefs)[]) {
      if (typeof saved?.[key] === "boolean") prefs[key] = saved[key];
    }
  } catch { /* Ignore a partial preference write. */ }
  return prefs;
}
