// CommonMark readers hide these structural hints. The text between them
// remains ordinary, editable Markdown, including headings and fenced code.
const start = "<!-- latent:indent -->";
const end = "<!-- /latent:indent -->";
const empty = "<!-- latent:empty -->";
export function indentMarkdown(parts: string[]) {
  if (parts.length < 2) return parts[0] ?? "";
  return [start, ...parts.map((v) => v || empty), end].join("\n\n");
}

type Block = { type: string; content?: Block[] };
export function parseIndented<T extends Block>(
  markdown: string,
  parse: (raw: string) => T[],
  group: (children: T[]) => T,
  blank: () => T,
): T[] {
  if (!markdown.includes(start)) return parse(markdown);
  const levels: T[][] = [[]];
  let buffer: string[] = [],
    code = "";
  const flush = () => {
    if (buffer.length) levels.at(-1)!.push(...parse(buffer.join("\n")));
    buffer = [];
  };
  for (const text of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const fence = /^\s*(`{3,}|~{3,})/.exec(text)?.[1];
    if (code) {
      if (fence?.startsWith(code) && text.trim() === fence) code = "";
    } else if (fence) code = fence;
    else if (text === start) {
      if (levels.length >= 32) return parse(markdown);
      flush();
      levels.push([]);
      continue;
    } else if (text === end) {
      if (levels.length < 2) return parse(markdown);
      flush();
      const nodes = levels.pop()!;
      if (nodes.length < 2) return parse(markdown);
      levels.at(-1)!.push(group(nodes));
      continue;
    } else if (text === empty && levels.length > 1) {
      flush();
      levels.at(-1)!.push(blank());
      continue;
    }
    buffer.push(text);
  }
  if (levels.length !== 1) return parse(markdown);
  flush();
  return levels[0];
}
