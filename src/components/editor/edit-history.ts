import { closeHistory } from "@tiptap/pm/history";
import type { Transaction } from "@tiptap/pm/state";
import { ReplaceAroundStep } from "@tiptap/pm/transform";

const separate = "jarvis:separate-edit";

/** A conversion, like a paste, is one intentional edit. */
export function separateEdit(tr: Transaction) {
  return closeHistory(tr).setMeta(separate, true);
}

/** Tiptap command for an insertion that replaces the user's typed query. */
export function separateInsertion({ tr }: { tr: Transaction }) {
  separateEdit(tr);
  return true;
}

// Tiptap's checkbox node view uses setNodeMarkup directly. It bypasses
// the keyboard command and otherwise groups a click with the preceding
// list conversion or another click on that row.
function clickedTask(tr: Transaction) {
  const [step] = tr.steps;
  if (tr.steps.length !== 1 || !(step instanceof ReplaceAroundStep)) return false;
  const old = tr.before.nodeAt(step.from);
  if (old?.type.name !== "taskItem") return false;
  const next = tr.doc.nodeAt(step.from);
  return next?.type === old.type && next.attrs.checked !== old.attrs.checked;
}

/** closeHistory only separates an operation from what came *before* it.
 * Reserve the second boundary for the next actual edit. Focus, selection
 * and asynchronous preview transactions must not consume that boundary.
 * Called for root dispatches only so IDs, paste rules and trailing paragraphs
 * appended by ProseMirror stay in their originating undo event. */
export function groupInput(tr: Transaction, previous: boolean) {
  if (!tr.docChanged || tr.getMeta("addToHistory") === false) return previous;
  const action = tr.getMeta("uiEvent");
  const discrete = tr.getMeta(separate) === true || tr.getMeta("paste") === true ||
    action === "paste" || action === "cut" || action === "drop" || clickedTask(tr);
  if (discrete || previous) closeHistory(tr);
  return discrete;
}
