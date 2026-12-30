import { getSchema } from "@tiptap/core";
import { history, undoDepth } from "@tiptap/pm/history";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";
import { dismissTrigger, dismissedTriggerPlugin, triggerDismissed } from "./dismissed-trigger";

const schema = getSchema([StarterKit]);

function editor(text: string) {
  let state = EditorState.create({
    doc: schema.node("doc", null, [schema.node("paragraph", null, [schema.text(text)])]),
    plugins: [history(), dismissedTriggerPlugin()],
  });
  return {
    get state() { return state; },
    dispatch(tr: Transaction) { state = state.apply(tr); },
  };
}

describe("dismissing an inline menu", () => {
  it.each(["/", "／", "@", "＠", ":", "：", "[[", "【【", "［［", "+", "＋"])(
    "follows a literal %s across edits but not across a new trigger at the same offset", marker => {
      const view = editor(marker + "ab");
      const doc = view.state.doc;
      dismissTrigger(view, 1);
      expect(view.state.doc).toBe(doc);
      expect(undoDepth(view.state)).toBe(0);
      view.dispatch(view.state.tr.delete(1 + marker.length, 3 + marker.length));
      expect(triggerDismissed(view.state, 1)).toBe(true);
      view.dispatch(view.state.tr.insertText("字", 1 + marker.length));
      view.dispatch(view.state.tr.insertText("🌱 ", 1));
      expect(triggerDismissed(view.state, 4)).toBe(true);
      expect(triggerDismissed(view.state, 1)).toBe(false);
      view.dispatch(view.state.tr.delete(4, 4 + marker.length));
      view.dispatch(view.state.tr.insertText(marker, 4));
      expect(triggerDismissed(view.state, 4)).toBe(false);
    },
  );

  it("forgets paired brackets if either bracket changes", () => {
    const view = editor("[[ref");
    dismissTrigger(view, 1);
    view.dispatch(view.state.tr.insertText("[", 2, 3));
    expect(triggerDismissed(view.state, 1)).toBe(false);
  });

  it("keeps independent editors and ordinary text unaffected", () => {
    const first = editor("/tab");
    dismissTrigger(first, 1);
    expect(triggerDismissed(editor("/tab").state, 1)).toBe(false);
    dismissTrigger(first, 2);
    expect(triggerDismissed(first.state, 2)).toBe(false);
  });
});
