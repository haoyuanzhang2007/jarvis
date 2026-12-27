import { describe, it, expect } from "vitest";
import {
  closeSlots, duplicateSlot, editGroup, emptyStrip, moveSlot, parseStrip, putInGroup, reopenSlot,
  selectSlot, togglePinned, visitSlot, type Strip, type TabGroup, type DocumentSlot,
} from "./document-tabs";

const tab = (key: string, pageId = key, viewId?: string): DocumentSlot => ({ key, pageId, visitedAt: 42, viewId });
const sample: Strip = { ...emptyStrip, tabs: ["a", "b", "c", "d"].map(k => tab(k)), active: "b" };
const index = new Map(sample.tabs.map(slot => [slot.pageId, true]));
const keys = (value: Strip) => value.tabs.map(t => t.key);
const group: TabGroup = { id: "lectures", name: "Lectures", color: "green", collapsed: false };

describe("document tab slots", () => {
  it("accepts migrated tabs, filters hidden pages and rejects unsafe metadata", () => {
    const parsed = parseStrip(JSON.stringify([
      { pageId: "a", visitedAt: 1 }, {pageId:"a", visitedAt: 1}, null, tab("hidden"),
      { ...tab("copy", "a"), url:"file://bad", active:true, group:{...group,color:"url(bad)"} },
    ]), index);
    expect(parsed).toEqual({ tabs: [{ key:"a",pageId:"a",visitedAt:1 }, tab("copy", "a")], active:"copy", closed:[] });
    expect(parseStrip("corrupt", index)).toEqual(emptyStrip);
  });
  it("creates independently selectable tabs of the same database with different views", () => {
    let value = visitSlot(sample, tab("tmp","b","table"),false);
    value = duplicateSlot(value,"b","copy");
    value = visitSlot(value, tab("another","b","board"),false);
    expect(keys(value)).toEqual(["a","b","copy","c","d"]);
    expect(value.tabs.slice(1,3).map(t => t.viewId)).toEqual(["table","board"]);
    expect(value.active).toBe("copy");
    expect(selectSlot(value, "b").active).toBe("b");
  });
  it("preserves pinned destinations on navigation, movement and mass closing", () => {
    const pinned = togglePinned(sample,"b");
    const next = visitSlot(pinned, tab("x"), false);
    expect(keys(next)).toEqual(["b","a","c","d","x"]);
    expect(moveSlot(next,"b","a")).toBe(next);
    expect(keys(closeSlots(next,"d","left"))).toEqual(["b","d","x"]);
    expect(keys(closeSlots(next,"a","right"))).toEqual(["b","a"]);
    expect(keys(closeSlots(next,"c","others"))).toEqual(["b","c"]);
    expect(closeSlots(next,"x","current").active).toBe("d");
    expect(keys(closeSlots(next,"b","current"))).toEqual(["a","c","d","x"]);
  });
  it("moves members together, expands on activation and restores a live group after close", () => {
    let value = putInGroup(putInGroup(sample,"d", group),"b",group);
    expect(keys(value)).toEqual(["a","c","d","b"]);
    value = editGroup(value, group.id, { collapsed:true });
    expect(selectSlot(value, "d").tabs[3].group?.collapsed).toBe(false);
    value = closeSlots(value,"d","current");
    value = editGroup(value, group.id, { name:"Exam" });
    value = reopenSlot(value,index);
    expect(value.tabs[2].group?.name).toBe("Exam");
    expect(value.tabs[3].group).toEqual(value.tabs[2].group);
    expect(keys(closeSlots(value,"d","group"))).toEqual(["a","c"]);
    expect(editGroup(value, group.id).tabs.every(t => !t.group)).toBe(true);
  });
  it("never reopens a page no longer readable", () => {
    const closed = closeSlots(closeSlots(sample,"b","current"),"c","current");
    expect(reopenSlot(closed, new Map([["b",true]])).active).toBe("b");
    expect(reopenSlot(closed, new Map()).closed).toEqual([]);
  });
});
