import { describe, expect, it } from "vitest";
import { getSchema } from "@tiptap/core";
import { EditorState, type Plugin } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { InputRules } from "./input-rules";
import { SmartSuggestions, suggestionsPluginKey } from "./suggestions";
import { advancePausedBase, captureBlock, restoreBlock } from "./review-blocks";
import { createSuggestions } from "@/lib/suggestions";
import { describeReview, reviewRuns } from "@/lib/review-diff";

const schema = getSchema([StarterKit, InputRules]);
function para(id: string, text: string) {
  return schema.node("paragraph", { id }, text ? [schema.text(text)] : []);
}

function session() {
  const bold = schema.marks.bold.create();
  const linked = schema.marks.link.create({href:"https://example.org/"});
  const original = schema.node("paragraph", { id: "line" }, [schema.text("Peak", [bold]),schema.text(" height", [linked])]);
  const doc = schema.node("doc", null, [original, para("two", "location")]);
  const plugins = (SmartSuggestions.config.addProseMirrorPlugins as unknown as () => Plugin[])();
  const initial = EditorState.create({ schema, doc, plugins });
  const state = initial.apply(initial.tr.setMeta(suggestionsPluginKey, { type: "set", active: true }));
  return { original, state };
}

describe("inline edit review", () => {
  it("restores rich text, links, and original identity after pausing and editing elsewhere", () => {
    const { original, state } = session();
    const edit = state.apply(state.tr.insertText(" today", 1 + original.content.size));
    const paused = edit.apply(edit.tr.setMeta(suggestionsPluginKey, { type: "set", active: false }));
    const direct = paused.apply(paused.tr.insertText("At low tide: ", 1));
    const latest = direct.apply(direct.tr.insertText(" new", direct.doc.content.size - 1));
    const sessionState = suggestionsPluginKey.getState(latest)!;
    expect(sessionState.active).toBe(false);
    expect(sessionState.suggestions).toHaveLength(1);
    expect(describeReview(sessionState.suggestions[0])).toMatchObject({blockId:"line",added:" today",removed:""});
    const base = sessionState.base!;
    const restored = restoreBlock(schema, base[0])!;
    expect(restored.attrs.id).toBe("line");
    expect(restored.textContent).toBe("At low tide: Peak height");
    expect(restored.child(restored.childCount - 1).marks[0].attrs.href).toBe("https://example.org/");
    const start = restored.textContent.indexOf("Peak");
    expect(restored.rangeHasMark(start,start+4,schema.marks.bold)).toBe(true);
    expect(restoreBlock(schema, base[1])?.textContent).toBe("location new");
    const again = latest.apply(latest.tr.setMeta(suggestionsPluginKey, { type:"hydrate", base, paused:true }));
    const accepted = again.apply(again.tr.setMeta(suggestionsPluginKey,{ type:"accept", id:"replace:line" }));
    expect(suggestionsPluginKey.getState(accepted)?.base).toBeNull();
    expect(accepted.doc.firstChild?.textContent).toBe("At low tide: Peak height today");
  });
  it("keeps pending insertions and deletion anchors while paused", () => {
    const block = (id:string) => captureBlock(id,para(id,id));
    const base = ["a","b","c"].map(block);
    const edits = createSuggestions(base, ["x","a","c"].map(block));
    const proposed = ["x","a","z","c"].map(block);
    const advanced = advancePausedBase(schema,base,edits,proposed);
    expect(advanced.map(b => b.id)).toEqual(["a","z","b","c"]);
    expect(createSuggestions(advanced,proposed).map(s => s.id)).toEqual(["insert:x","delete:b"]);
  });
  it("preserves structured nodes and recognizes mark-only changes", () => {
    const list = schema.node("bulletList", {id:"nested"},[
      schema.node("listItem",null,[para("inside","nested notes")]),
    ]);
    const snap = captureBlock("nested", list);
    expect(restoreBlock(schema, snap)?.eq(list)).toBe(true);
    expect(restoreBlock(schema, { ...snap, json: "{" })).toBeNull();
    const { state } = session();
    const changed = state.apply(state.tr.removeMark(1,5,schema.marks.bold));
    const item = suggestionsPluginKey.getState(changed)!.suggestions[0];
    expect(describeReview(item).kind).toBe("format");
    expect(restoreBlock(schema,item.before!)?.child(0).marks[0].type.name).toBe("bold");
  });
  it("uses the actual range, protects Unicode pairs and bounds large replacements", () => {
    const before = {id:"a", text:"test 🦉 report"};
    const after = {id:"a",text:"test 🦢 report"};
    const change = createSuggestions([before],[after])[0];
    expect(describeReview(change)).toMatchObject({added:"🦢",removed:"🦉"});
    expect(reviewRuns(change).map(r => r.text)).toEqual(["test ","🦉","🦢"," report"]);
    expect(reviewRuns({...change,after:{...after,text:"A".repeat(16_000)}})).toHaveLength(2);
  });
});
