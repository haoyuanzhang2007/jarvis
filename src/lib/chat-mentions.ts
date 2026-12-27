/** Only identifiers cross the context boundary. The server resolves titles and content. */
export const MAX_CHAT_PAGES = 5;
export function chatPageIds(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const ids = new Set<string>();
  for (const id of input) {
    if (typeof id === "string" && /^[\w-]{1,64}$/.test(id)) ids.add(id);
    if (ids.size >= MAX_CHAT_PAGES) break;
  }
  return Array.from(ids);
}

export type ChatMention = { from: number; to: number; query: string };

/** Keep the menu attached to the same token as the user edits mid-draft.
 * Do not reopen a completed mention merely because its text is still there. */
export function chatMentionAt(
  value: string, start: number, end: number, previous: ChatMention | null,
): ChatMention | null {
  if (start !== end || start < 1 || start > value.length) return null;
  const left = value.slice(0, start);
  const match = /(?:^|[\s(（，。:：\p{Script=Han}])[@＠]([^\n\t@＠]{0,80})$/u.exec(left);
  if (!match || /^\s/.test(match[1])) return null;
  const from = start - match[1].length - 1;
  if (match[1] && previous?.from !== from) return null;
  return { from, to: start, query: match[1] };
}

export function insertChatMention(text: string, range: ChatMention, label: string) {
  const name = label.trim().replace(/\s+/g, " ");
  const tail = text.slice(range.to);
  const replacement = "@" + name + (/^\s/.test(tail) ? "" : " ");
  return {
    text: text.slice(0, range.from) + replacement + tail,
    caret: range.from + replacement.length,
  };
}

export type ChatDraft = { text: string; sources: string[]; skillId?:string };


/** Never reuse the cached page text when regenerating an old question. */
export function storedChatPageIds(meta: unknown): string[] {
  if (!meta || typeof meta !== "object" || !("selectedPages" in meta) ||
      !Array.isArray(meta.selectedPages)) return [];
  return chatPageIds(meta.selectedPages.map(page =>
    page && typeof page === "object" && "id" in page ? page.id : null));
}
