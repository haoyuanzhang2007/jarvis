import type { RichNode } from "@/lib/blocks";
import { DEFAULT_CALLOUT_ICON, isCalloutIcon } from "@/lib/callout-icons";
import { TAG_SEQUENCE } from "@/lib/palette";
import { sanitizeHref } from "@/lib/validation";
import { asObject, check, str, type Args } from "./common";

export const tones = ["default", ...TAG_SEQUENCE.filter((t) => t !== "teal")];
const paintable = new Set([
  "paragraph",
  "heading",
  "blockquote",
  "codeBlock",
  "bulletList",
  "orderedList",
  "taskList",
  "toggle",
]);
const textBlocks = new Set(["paragraph", "heading"]);
const markNames = ["bold", "italic", "underline", "strike"] as const;

function tone(value: unknown) {
  check(
    typeof value === "string" && tones.includes(value),
    "Choose a palette color or default.",
  );
  return value === "default" ? null : value;
}
export function calloutIcon(value: unknown) {
  if (value === undefined) return DEFAULT_CALLOUT_ICON;
  check(
    isCalloutIcon(value),
    "Choose a built-in callout emoji, such as 💡, or omit emoji.",
  );
  return value;
}
export function columnWidths(value: unknown, count: number) {
  if (value === undefined) return Array<number>(count).fill(1);
  check(
    Array.isArray(value) &&
      value.length === count &&
      value.every(
        (n) =>
          typeof n === "number" && n > 0 && Number.isFinite(n) && n <= 10000,
      ),
    "Provide one positive width per column.",
  );
  const sum = value.reduce((a: number, b: number) => a + b, 0);
  check(
    value.every((n) => n / sum >= 0.06),
    "Each column must receive at least 6 percent of the total.",
  );
  return value.map((n) => Math.round(((n * count) / sum) * 10000) / 10000);
}

function restyle(node: RichNode, args: Args) {
  const old = node.marks ?? [];
  check(
    !old.some((m) => m.type === "code"),
    "Can't apply marks inside inline code.",
  );
  const byName = new Map(old.map((m) => [m.type, m]));
  for (const key of markNames) {
    if (!(key in args)) continue;
    check(typeof args[key] === "boolean");
    if (args[key]) byName.set(key, { type: key });
    else byName.delete(key);
  }
  for (const [key, name, token] of [
    ["color", "textStyle", "fg"],
    ["highlight", "highlight", "bg"],
  ] as const) {
    if (!(key in args)) continue;
    const chosen = tone(args[key]);
    const attrs = { ...byName.get(name)?.attrs };
    if (chosen) attrs.color = `var(--tag-${chosen}-${token})`;
    else delete attrs.color;
    if (chosen || (name === "textStyle" && Object.keys(attrs).length))
      byName.set(name, { type: name, attrs });
    else byName.delete(name);
  }
  if ("link" in args) {
    if (args.link === "") byName.delete("link");
    else {
      const href = sanitizeHref(args.link);
      check(href, "Invalid link.");
      byName.set("link", { type: "link", attrs: { href } });
    }
  }
  const next = { ...node };
  if (byName.size) next.marks = Array.from(byName.values());
  else delete next.marks;
  return next;
}

/** Match across adjacent marked leaves, never across mentions, hard breaks,
 * code blocks or paragraph boundaries. Retain every unrelated mark and atom. */
function formatText(nodes: RichNode[], args: Args) {
  const find = str(args.find);
  check(
    !("find" in args) || (find.length > 0 && !/[\n\r]/.test(find)),
    "Use the exact phrase on a single line.",
  );
  let matches = 0;
  let touched = 0;
  function styleRun(run: RichNode[]) {
    const source = run.map((n) => n.text).join("");
    if (!source) return run;
    const spans: [number, number][] = [];
    if (find) {
      for (
        let i = source.indexOf(find);
        i >= 0;
        i = source.indexOf(find, i + find.length)
      ) {
        check(++matches <= 5000, "Narrow the text selection.");
        check(
          matches === 1 || args.all === true,
          "Multiple matches. Narrow the phrase or request all=true.",
        );
        spans.push([i, i + find.length]);
      }
    } else spans.push([0, source.length]);
    if (!spans.length) return run;
    const out: RichNode[] = [];
    let pos = 0,
      cursor = 0;
    for (const node of run) {
      const text = node.text ?? "";
      const end = pos + text.length;
      let consumed = 0;
      while (cursor < spans.length && spans[cursor][0] < end) {
        const [left, right] = spans[cursor];
        const a = Math.max(0, left - pos),
          b = Math.min(text.length, right - pos);
        if (a > consumed) out.push({ ...node, text: text.slice(consumed, a) });
        if (b > a) {
          check(++touched <= 10000, "Narrow the text selection.");
          out.push(restyle({ ...node, text: text.slice(a, b) }, args));
        }
        consumed = b;
        if (right > end) break;
        cursor++;
      }
      if (consumed < text.length)
        out.push(consumed ? { ...node, text: text.slice(consumed) } : node);
      pos = end;
    }
    return out;
  }
  function walk(node: RichNode) {
    if (!node.content || node.type === "codeBlock") return;
    const result: RichNode[] = [];
    let run: RichNode[] = [];
    function flush() {
      if (run.length) result.push(...styleRun(run));
      run = [];
    }
    for (const child of node.content) {
      if (child.type === "text") run.push(child);
      else {
        flush();
        walk(child);
        result.push(child);
      }
    }
    flush();
    node.content = result;
  }
  nodes.forEach(walk);
  check(
    touched,
    "No matching rich text found. Use the exact plain text from read_page.",
  );
}

function columns(range: RichNode[], args: Args) {
  const sizes = args.columnSizes;
  const count =
    args.columns ??
    (Array.isArray(sizes)
      ? sizes.length
      : Array.isArray(args.widths)
        ? args.widths.length
        : 2);
  check(
    typeof count === "number" &&
      Number.isInteger(count) &&
      count >= 2 &&
      count <= 5,
    "Use 2 to 5 columns.",
  );
  const widths = columnWidths(args.widths, count);
  let sizesByColumn: number[];
  if (sizes !== undefined) {
    check(
      Array.isArray(sizes) &&
        sizes.length === count &&
        sizes.every((n) => Number.isSafeInteger(n) && n >= 0) &&
        sizes.reduce((a: number, b: number) => a + b, 0) === range.length,
      "columnSizes must account for every block in order.",
    );
    sizesByColumn = sizes;
  } else
    sizesByColumn = Array.from(
      { length: count },
      (_, i) =>
        Math.floor(range.length / count) + Number(i < range.length % count),
    );
  let offset = 0;
  return sizesByColumn.map((size, i) => {
    const blocks = range.slice(offset, offset + size);
    offset += size;
    return {
      type: "column",
      attrs: { width: widths[i] },
      content: size ? blocks : [{ type: "paragraph" }],
    };
  });
}

function unwrap(node: RichNode) {
  const body = node.content ?? [];
  check(body.length, "This block is empty.");
  if (node.type === "columns") {
    check(
      body.every((n) => n.type === "column" && n.content?.length),
      "Invalid columns.",
    );
    return body.flatMap((n) => n.content ?? []);
  }
  check(
    ["indentGroup", "callout", "toggle", "blockquote"].includes(str(node.type)),
    "Only nested groups, columns, quotes, callouts and toggles can be unwrapped.",
  );
  if (node.type === "toggle" && !node.attrs?.titleFirst && node.attrs?.summary)
    return [
      {
        type: "paragraph",
        content: [{ type: "text", text: String(node.attrs.summary) }],
      },
      ...body,
    ];
  return body;
}

function asParagraph(node: RichNode) {
  check(
    textBlocks.has(str(node.type)),
    "A title must be a paragraph or heading.",
  );
  const attrs = { ...node.attrs };
  delete attrs.level;
  delete attrs.toggleHeading;
  return { ...node, type: "paragraph", attrs };
}

function wrap(range: RichNode[], args: Args): RichNode {
  const id = range[0].attrs?.id;
  // A wrapper occupies the first block's place. Move that anchor rather
  // than duplicating it, so a block link reaches the same section.
  if (id) {
    range[0].attrs = { ...range[0].attrs };
    delete range[0].attrs.id;
  }
  switch (args.action) {
    case "columns":
      return { type: "columns", attrs: { id }, content: columns(range, args) };
    case "callout":
      return {
        type: "callout",
        attrs: { id, emoji: calloutIcon(args.emoji) },
        content: range,
      };
    case "quote":
      return { type: "blockquote", attrs: { id }, content: range };
    case "toggle": {
      check(args.open === undefined || typeof args.open === "boolean");
      if (args.summary !== undefined) {
        const title = str(args.summary);
        check(
          title.trim() && title.length <= 500 && !/[\r\n]/.test(title),
          "Use a short title on one line.",
        );
        range.unshift({
          type: "paragraph",
          content: [{ type: "text", text: title }],
        });
      } else range[0] = asParagraph(range[0]);
      return {
        type: "toggle",
        attrs: { id, open: args.open !== false, titleFirst: true },
        content: range,
      };
    }
    default:
      check(false, "Invalid layout operation.");
  }
}

/** Only wrap existing blocks. Never rebuild unrelated nested data from
 * model-supplied markup. The caller owns a fresh copy of the document. */
export function arrange(
  nodes: RichNode[],
  first: number,
  last: number,
  args: Args,
) {
  check(
    last >= first && last - first < 200,
    "Use a forward range of 1 to 200 consecutive blocks.",
  );
  const range = nodes.slice(first, last + 1);
  const block = range[0];
  check(block);
  const action = str(args.action);
  switch (action) {
    case "columns":
    case "callout":
    case "toggle":
    case "quote": {
      const wrapper = wrap(range, args);
      nodes.splice(first, last - first + 1, wrapper);
      break;
    }
    case "indent": {
      const previous = nodes[first - 1];
      check(
        previous &&
          ["paragraph", "heading", "indentGroup", "toggle"].includes(
            previous.type ?? "",
          ),
        "Select blocks after the parent text, toggle or nested group.",
      );
      if (previous.type === "indentGroup" || previous.type === "toggle") {
        check(previous.content?.length, "Choose a populated parent.");
        if (previous.type === "toggle")
          previous.attrs = { ...previous.attrs, open: true };
        previous.content.push(...range);
        nodes.splice(first, range.length);
      } else {
        check(previous.content?.length, "Choose a populated parent.");
        const title = { ...previous, attrs: { ...previous.attrs, id: null } };
        nodes.splice(first - 1, range.length + 1, {
          type: "indentGroup",
          attrs: { id: previous.attrs?.id },
          content: [title, ...range],
        });
      }
      break;
    }
    case "outdent":
    case "unwrap": {
      if (action === "outdent")
        check(
          range.every((node) => node.type === "indentGroup"),
          "Select a nested parent to lift its children.",
        );
      const flat = range.flatMap((outer) => {
        const inner = unwrap(outer);
        // Preserve an existing inner anchor where the wrapper has no id.
        if (outer.attrs?.id && !inner[0].attrs?.id)
          inner[0].attrs = { ...inner[0].attrs, id: outer.attrs.id };
        return inner;
      });
      nodes.splice(first, range.length, ...flat);
      break;
    }
    case "heading":
    case "toggle_heading":
    case "paragraph": {
      const level = args.level ?? 1;
      check(
        level === 1 || level === 2 || level === 3,
        "Use a heading level from 1 to 3.",
      );
      nodes.splice(
        first,
        range.length,
        ...range.map((item) => {
          const p = asParagraph(item);
          if (action === "paragraph") return p;
          return {
            ...p,
            type: "heading",
            attrs: {
              ...p.attrs,
              level,
              toggleHeading: action === "toggle_heading" ? true : null,
            },
          };
        }),
      );
      break;
    }
    case "set_open": {
      check(
        typeof args.open === "boolean" &&
          range.every((n) => n.type === "toggle"),
        "Supply open and select toggle lists.",
      );
      for (const n of range) n.attrs = { ...n.attrs, open: args.open };
      break;
    }
    case "resize_columns": {
      check(
        first === last &&
          block.type === "columns" &&
          block.content?.length &&
          args.widths !== undefined,
        "Choose one columns block and give its widths.",
      );
      const widths = columnWidths(args.widths, block.content.length);
      block.content.forEach((col, i) => {
        col.attrs = { ...col.attrs, width: widths[i] };
      });
      break;
    }
    case "style": {
      if ("background" in args) {
        check(
          !("find" in args),
          "Use highlight for selected text. Background applies to whole blocks.",
        );
        const background = tone(args.background);
        for (const n of range) {
          check(
            paintable.has(str(n.type)),
            "This block doesn't support a background.",
          );
          n.attrs = { ...n.attrs, blockColor: background };
        }
      }
      if ("align" in args) {
        check(
          ["left", "center", "right", "justify", "default"].includes(
            str(args.align),
          ),
        );
        for (const n of range) {
          check(
            textBlocks.has(str(n.type)),
            "Only headings and paragraphs can be aligned.",
          );
          n.attrs = {
            ...n.attrs,
            textAlign: args.align === "default" ? null : args.align,
          };
        }
      }
      const inline = [...markNames, "color", "link", "highlight"].some(
        (key) => key in args,
      );
      check(
        inline || "align" in args || "background" in args,
        "Supply a style to apply.",
      );
      if (inline) formatText(range, args);
      break;
    }
    default:
      check(false, "Invalid formatting action.");
  }
}

/** Strictly bounded metadata complements a paginated Markdown block. */
export function blockFormat(node: RichNode) {
  const a = asObject(node.attrs);
  const colors = new Set<string>();
  const flags = new Set<string>();
  function visit(n: RichNode) {
    for (const mark of n.marks ?? []) {
      if (
        ["bold", "italic", "underline", "strike", "code", "link"].includes(
          mark.type,
        )
      )
        flags.add(mark.type);
      if (mark.type === "textStyle" || mark.type === "highlight") {
        const match = /^var\(--tag-([a-z]{1,8})-(fg|bg)\)$/.exec(
          str(mark.attrs?.color),
        );
        if (match && tones.includes(match[1]))
          colors.add(
            (match[2] === "fg" ? "color" : "highlight") + "=" + match[1],
          );
      }
    }
    n.content?.forEach(visit);
  }
  visit(node);
  return {
    ...(node.type === "indentGroup"
      ? { childCount: (node.content?.length ?? 1) - 1 }
      : {}),
    ...(node.type === "toggle" ? { open: a.open !== false } : {}),
    ...(node.type === "columns"
      ? {
          columns: node.content?.slice(0, 5).map((c) => ({
            blocks: c.content?.length ?? 0,
            width: typeof c.attrs?.width === "number" ? c.attrs.width : 1,
          })),
        }
      : {}),
    ...(node.type === "heading" && a.toggleHeading
      ? { toggleHeading: true }
      : {}),
    ...(a.blockColor && tones.includes(str(a.blockColor))
      ? { background: a.blockColor }
      : {}),
    ...(a.textAlign ? { align: str(a.textAlign).slice(0, 10) } : {}),
    ...(flags.size || colors.size ? { styles: [...flags, ...colors] } : {}),
  };
}
