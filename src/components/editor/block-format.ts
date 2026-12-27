import type { Command } from "@tiptap/core";
import type { BlockColorHue } from "./extensions/block-colors";

export const TOGGLE_LEVELS = [1, 2, 3] as const;

/** The selection, the slash menu and a block handle all share this operation.
 * Preserve stable block ids and marks across a heading-style change. */
export function formatHeading(
  level: 1 | 2 | 3 | 4 | 5 | 6,
  toggle = false,
): Command {
  return ({ tr, commands }) => {
    const heading = tr.doc.type.schema.nodes.heading;
    if (!heading) return false;
    const { $from } = tr.selection;
    if (
      $from.depth > 1 &&
      !$from
        .node(-1)
        .canReplaceWith($from.index(-1), $from.index(-1) + 1, heading)
    ) {
      commands.clearNodes();
    }
    tr.setBlockType(tr.selection.from, tr.selection.to, heading, (node) => ({
      ...node.attrs,
      level,
      toggleHeading: toggle ? true : null,
    }));
    return true;
  };
}

export const convertibleLabels = new Set([
  "Text",
  "Page",
  "Heading 1",
  "Heading 2",
  "Heading 3",
  "Bulleted list",
  "Numbered list",
  "To-do list",
  "Toggle",
  "Quote",
  "Callout",
  "Code",
  ...TOGGLE_LEVELS.map((n) => "Toggle heading " + n),
  "Heading 4",
  "Heading 5",
  "Heading 6",
]);

/** Color at a caret is a whole-block command. Select only this text block
 * inside lists/tables, then put the caret back in the same transaction.
 * On an empty block, preserve the stored mark for the first character. */
export function colorTextBlock(hue: BlockColorHue | null): Command {
  return ({ tr, commands }) => {
    const { from, $from } = tr.selection;
    if (!$from.parent.isTextblock) return false;
    const hasText = $from.parent.content.size > 0;
    if (!hue && $from.parent.attrs.blockColor) {
      tr.setNodeMarkup($from.before(), undefined, {
        ...$from.parent.attrs,
        blockColor: null,
      });
    }
    if (hasText)
      commands.setTextSelection({ from: $from.start(), to: $from.end() });
    if (hue) commands.setColor(`var(--tag-${hue}-fg)`);
    else {
      commands.unsetColor();
      commands.unsetHighlight();
    }
    if (hasText) commands.setTextSelection(from);
    return true;
  };
}
