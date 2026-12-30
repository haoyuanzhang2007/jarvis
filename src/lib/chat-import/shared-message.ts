import type { RichNode } from "../blocks";
import { markdownToTipTap } from "../markdown";

// A pipe within a code span or formula belongs to the cell, even when the
// exported Markdown omitted the GFM escape. Leave real separators intact.
function tableLine(line: string) {
  return line.replace(
    /`[^`\n]+`|\\\(.{1,4096}?\\\)|\$(?!\d+(?:[.,]\d+)?\s)[^\s$][^$]{0,1200}?\$(?![\w$])/g,
    (span) => span.replace(/(?<!\\)\|/g, "\\|"),
  );
}

const tableSeparator = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

// Parse the final answer only. Split block formulas before Markdown can
// interpret a minus sign, blank line or matrix alignment as a new block.
export function sharedMessage(source: string, depth = 0): RichNode[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const nodes: RichNode[] = [];
  let pending: string[] = [];
  function flush() {
    if (pending.length) nodes.push(...markdownToTipTap(pending.join("\n")));
    pending = [];
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      flush();
      const [, delimiter, info] = fence;
      const start = i++;
      while (i < lines.length) {
        const close = lines[i].trim();
        if (close.startsWith(delimiter) && /^(`+|~+)$/.test(close)) break;
        i++;
      }
      const block = lines.slice(start, i + 1);
      // ChatGPT sometimes includes a filename or a second info token.
      // Keep the language and exact source, including intentional blank lines.
      const language = /^[\w.+#-]+/.exec(info.trim())?.[0] ?? "";
      if (!/^[\w.+#-]*\s*(?:\{[^}]*\})?$/.test(info.trim()))
        block[0] = delimiter + language;
      nodes.push(...markdownToTipTap(block.join("\n")));
      continue;
    }
    const first = line.trim();
    if (first === "\\[" || first === "$$") {
      const end = first === "$$" ? "$$" : "\\]";
      let j = i + 1,
        length = 0;
      while (j < lines.length && length < 8192 && lines[j].trim() !== end) {
        if (/^\s*(`{3,}|~{3,})/.test(lines[j])) break;
        length += lines[j++].length + 1;
      }
      if (lines[j]?.trim() === end && length <= 8192) {
        const latex = lines
          .slice(i + 1, j)
          .join("\n")
          .trim();
        if (latex) {
          flush();
          nodes.push({ type: "blockMath", attrs: { latex } });
          i = j;
          continue;
        }
      }
    }
    if (line.includes("|") && tableSeparator.test(lines[i + 1] ?? "")) {
      pending.push(tableLine(line), lines[++i]);
      while (lines[i + 1]?.includes("|")) pending.push(tableLine(lines[++i]));
      continue;
    }
    if (depth < 8 && /^\s*>/.test(line)) {
      flush();
      const quote = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        quote.push(lines[i++].replace(/^\s*> ?/, ""));
      }
      i--;
      const content = sharedMessage(quote.join("\n"), depth + 1);
      if (content.length) nodes.push({ type: "blockquote", content });
      continue;
    }
    pending.push(line);
  }
  flush();
  return nodes;
}
