import type { RichNode } from "@/lib/blocks";
import { MAX_PAGE_CONTENT_BYTES } from "@/lib/validation";
import { z } from "zod";
import { check } from "./common";
import { locate } from "./child-blocks";

// A single atomic edit can touch many disjoint paragraphs. Every match
// refers to the original snapshot. One replacement cannot silently change
// the search space of the next, including when swapping two terms.
const changes = z
  .array(
    z
      .object({
        blockId: z.string().min(1).max(512).optional(),
        find: z.string().min(1).max(20_000),
        text: z.string().max(50_000),
        all: z.boolean().optional(),
      })
      .strict(),
  )
  .min(1)
  .max(64);
type Target = z.infer<typeof changes>[number] & {
  matches: number;
  index: number;
};
type Span = { start: number; end: number; text: string };

/** Positions are plain-text offsets within the top-level block. They are
 * recorded from a validated snapshot, never accepted as tool arguments. */
export type PassagePosition = { root: number; from: number };
export type OnMatch = (
  index: number,
  location: PassagePosition,
  edit: { find: string; text: string },
) => void;
type Coordinates = {
  onMatch?: OnMatch;
  expected?: readonly PassagePosition[];
};

export function revisePassages(
  nodes: RichNode[],
  input: unknown,
  coordinates?: Coordinates,
) {
  const parsed = changes.safeParse(input);
  check(
    parsed.success,
    "Give 1–64 passages as {find, text} with optional blockId and all.",
  );
  if (coordinates?.expected)
    check(
      coordinates.expected.length === parsed.data.length,
      "Missing passage positions.",
    );
  const global: Target[] = [],
    scoped = new Map<RichNode, Target[]>();
  const targets = parsed.data.map((entry, i) => {
    const target = { ...entry, matches: 0, index: i + 1 };
    check(
      !/[\r\n]/.test(entry.find + entry.text),
      "Use one line per passage. For paragraphs use replace_block.",
    );
    check(
      !/[\uD800-\uDFFF]/u.test(entry.find + entry.text),
      "Invalid character boundary.",
    );
    if (!entry.blockId) global.push(target);
    else {
      const { node } = locate(nodes, entry.blockId);
      scoped.set(node, [...(scoped.get(node) ?? []), target]);
    }
    return target;
  });
  let budget = MAX_PAGE_CONTENT_BYTES,
    total = 0;
  let root = 0,
    offset = 0;
  function replaceRun(run: RichNode[], active: Target[]) {
    if (!active.length && !coordinates) return run;
    const text = run.map((part) => part.text).join("");
    const baseOffset = offset;
    offset += text.length;
    if (!active.length) return run;
    const spans: Span[] = [];
    for (const target of active) {
      const expected = coordinates?.expected?.[target.index - 1];
      if (expected && expected.root !== root) continue;
      // A prior accepted suggestion may have introduced a second copy of
      // this phrase. Only the range in the original proposal is eligible.
      const start = expected
        ? expected.from - baseOffset
        : text.indexOf(target.find);
      if (expected && (start < 0 || !text.startsWith(target.find, start)))
        continue;
      for (
        let at = start;
        at >= 0;
        at = expected ? -1 : text.indexOf(target.find, at + target.find.length)
      ) {
        check(
          ++total <= 5_000,
          "Too many replacements. Select a smaller range.",
        );
        check(
          ++target.matches === 1 || target.all,
          "Multiple matches for passage " +
            target.index +
            ". Use a blockId or specify all=true.",
        );
        coordinates?.onMatch?.(
          target.index - 1,
          {
            root,
            from: baseOffset + at,
          },
          target,
        );
        budget -= target.text.length;
        check(budget >= 0, "The resulting page is too large.");
        spans.push({
          start: at,
          end: at + target.find.length,
          text: target.text,
        });
      }
    }
    if (!spans.length) return run;
    spans.sort((a, b) => a.start - b.start);
    for (let i = 1; i < spans.length; i++)
      check(
        spans[i - 1].end <= spans[i].start,
        "Overlapping passages. Combine them into one edit, then try again.",
      );
    // Preserve marks outside the span. A phrase spanning several marks
    // inherits the first leaf's marks, consistent with edit_selection.
    let base = 0,
      cursor = 0;
    return run.flatMap((part) => {
      const source = part.text ?? "";
      const end = base + source.length;
      let next = "",
        from = 0;
      while (cursor < spans.length && spans[cursor].start < end) {
        const span = spans[cursor];
        if (span.start >= base)
          next += source.slice(from, span.start - base) + span.text;
        from = Math.min(source.length, span.end - base);
        if (span.end > end) break;
        cursor++;
      }
      next += source.slice(from);
      base = end;
      return next ? [{ ...part, text: next }] : [];
    });
  }
  function walk(parent: RichNode, inherited: Target[]): RichNode {
    const local = scoped.get(parent);
    const active = local ? [...inherited, ...local] : inherited;
    if (
      parent.type === "toggle" &&
      !parent.attrs?.titleFirst &&
      typeof parent.attrs?.summary === "string"
    ) {
      const title = replaceRun(
        [{ type: "text", text: parent.attrs.summary }],
        active,
      );
      parent = {
        ...parent,
        attrs: { ...parent.attrs, summary: title[0]?.text ?? "" },
      };
    }
    if (!parent.content?.length) return parent;
    const parts: RichNode[] = [];
    let run: RichNode[] = [];
    for (const child of parent.content) {
      if (child.type === "text") run.push(child);
      else {
        if (run.length) parts.push(...replaceRun(run, active));
        run = [];
        parts.push(walk(child, active));
      }
    }
    if (run.length) parts.push(...replaceRun(run, active));
    const result: RichNode = { ...parent, content: parts };
    if (!parts.length) delete result.content;
    return result;
  }
  const updated = nodes.map((node, index) => {
    root = index;
    offset = 0;
    return walk(node, global);
  });
  for (const target of targets)
    check(
      target.matches,
      "Text not found for passage " +
        target.index +
        ". Read the current page and use the exact text.",
    );
  return updated;
}
