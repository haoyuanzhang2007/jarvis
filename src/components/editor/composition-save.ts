import type { Node as PMNode } from "@tiptap/pm/model";

// ProseMirror schedules its last composition cleanup at 20 ms. Leave one
// additional frame for WebKit to deliver a separate insertFromComposition.
const COMPOSITION_SETTLE_MS = 40;

// A composition can pause for much longer than the autosave delay. Keep the
// editor fully live but defer serialization, drafts and history together.
// ProseMirror documents share unchanged subtrees, so holding the baseline is
// cheaper than cloning the entire document on every candidate update.
export function compositionSave() {
  let baseline: PMNode | null = null;
  let latest: { doc: PMNode; write: () => void } | null = null;
  let ending: ReturnType<typeof setTimeout> | undefined;

  function flush() {
    if (ending === undefined) return;
    clearTimeout(ending);
    ending = undefined;
    const before = baseline;
    const after = latest;
    baseline = latest = null;
    if (before && after && !after.doc.eq(before)) after.write();
  }

  return {
    pending: () => baseline !== null,
    begin(doc: PMNode) {
      // A second syllable may start before the first timer fires.
      flush();
      baseline ??= doc;
    },
    update(doc: PMNode, write: () => void) {
      if (baseline) latest = { doc, write };
      else write();
    },
    end() {
      // WebKit can publish the final DOM mutation after compositionend. A
      // literal commit can also leave the text unchanged, with no last update.
      if (baseline && ending === undefined) ending = setTimeout(flush, COMPOSITION_SETTLE_MS);
    },
    flush,
    dispose() {
      // A completed edit must survive leaving a page in this same task. A
      // candidate with no compositionend is never a committed document.
      flush();
      baseline = latest = null;
    },
  };
}
