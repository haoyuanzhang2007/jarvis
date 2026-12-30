/** UTF-16 offsets match both JS string slices and ProseMirror positions. */
export type TextLink = { start: number; end: number; text: string; href: string };

// Only infer web addresses with a visible protocol or www. Keep Chinese
// path/query text, while stopping at sentence punctuation, even without a space.
const candidate = /^(?:https?:\/\/|www\.)[^\s<>"'\x60\u0000-\u001f\u007f\ufffc，。！？；：、…“”‘’（）《》【】「」『』]+/i;

/** Balanced closing parentheses belong to the path, e.g. a Wikipedia title. */
export function trimLinkEnd(value: string) {
  let end = value.length;
  const excess = new Map<string, number>();
  while (end > 0) {
    const last = value[end - 1];
    if (".,;:!?".includes(last)) {
      end--;
      continue;
    }
    const pair = ")]}".indexOf(last);
    if (pair < 0) break;
    let count = excess.get(last);
    if (count === undefined) {
      const open = "([{".charAt(pair);
      count = 0;
      for (const char of value) {
        if (char === last) count++;
        else if (char === open) count--;
      }
    }
    if (count <= 0) break;
    excess.set(last, count - 1);
    end--;
  }
  return value.slice(0, end);
}

export function textLinkAt(input: string, start: number): TextLink | null {
  if (start && /[a-z0-9_@.\\]/i.test(input[start - 1])) return null;
  const match = candidate.exec(input.slice(start));
  if (!match || match[0].length > 4096 || match[0].includes("\\")) return null;
  const text = trimLinkEnd(match[0]);
  const www = /^www\./i.test(text);
  const href = www ? "https://" + text : text;
  if (!/^https?:\/\/[^/]/i.test(href)) return null;
  try {
    const url = new URL(href);
    if (url.username || url.password || url.hostname === "tauri.localhost") return null;
    if (www && !/^www\.[^.]+\..+/.test(url.hostname)) return null;
  } catch {
    return null;
  }
  return { start, end: start + text.length, text, href };
}

export function textLinks(input: string): TextLink[] {
  const links: TextLink[] = [];
  const prefix = /https?:\/\/|www\./gi;
  let match;
  while ((match = prefix.exec(input))) {
    const link = textLinkAt(input, match.index);
    if (link) {
      links.push(link);
      prefix.lastIndex = link.end;
    }
  }
  return links;
}
