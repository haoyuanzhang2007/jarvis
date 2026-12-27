import { describe, expect, it } from "vitest";
import { isPagePlacement, placementPlan, previousPlacement } from "./page-placement";
import { destinationRows, pageDestinations } from "./move-picker";

const pages = ["a","b","c","d","e"].map((id,i) => ({
  id, title: id, type: "PAGE" as const, icon: null, position: 1000*(i+1),
  isFavorite: false, teamspaceId: null, parentId: i === 3 ? "b" : i === 4 ? "d" : null,
}));

describe("desktop tree order", () => {
  it("keeps original neighbours, independent of intervening branches", () => {
    expect(previousPlacement(pages, "b", null)).toEqual({ targetId: "c", side: "before" });
    expect(previousPlacement(pages, "c", null)).toEqual({ targetId: "b", side: "after" });
    expect(previousPlacement(pages, "d", "b")).toBeUndefined();
    expect(previousPlacement(pages, "gone", null)).toBeUndefined();
  });
  it("can insert on both sides at every sibling gap", () => {
    const root = pages.slice(0,3);
    for (const [targetId, side, position] of [["a","before",0],["a","after",1500],["c","before",2500],["c","after",4000]] as const) {
      expect(placementPlan(root,{ targetId, side })).toEqual({ position, adjustments: [] });
    }
    expect(placementPlan(root,{ targetId: "gone", side: "after" })).toBeNull();
    for (const invalid of [null, "before", [], { side: "inside", targetId: "a" }, { side: "after" }])
      expect(isPagePlacement(invalid)).toBe(false);
  });
  it("repairs tied imports without losing order or moving later sparse rows", () => {
    const siblings = pages.map((p,i) => ({...p, position:i < 3 ? 10 : 10000*i}));
    const plan = placementPlan(siblings, { targetId: "b", side: "before" });
    expect(plan).toEqual({position: 1010, adjustments: [{ id: "b", position: 2010 }, { id: "c", position: 3010 }]});
    expect(siblings[1].position).toBe(10);
  });
  it("never suggests a descendant, including reverse order and query results", () => {
    const index = pageDestinations([...pages].reverse(), "b");
    expect([...index.byId.keys()]).toEqual(["c","a"]);
    expect(destinationRows(index, ["b", "d", "a", "a"], new Set(), "").map(v => v.node.id)).toEqual(["a","c"]);
    expect(destinationRows(index, [], new Set(), "E")).toEqual([]);
  });
  it("can find deep branches beyond the old menu cap and tolerates stale visits", () => {
    const tree = [...pages, ...Array.from({length:320}, (_,i) => ({...pages[2],id:"n"+i,title:"Note "+i}))];
    const index = pageDestinations(tree,"c");
    expect(destinationRows(index, ["gone","e"], new Set(["d","b"]), "").slice(0,4)
      .map(({ node, depth }) => [node.id,depth])).toEqual([["a",0],["b",0],["d",1],["e",2]]);
    expect(destinationRows(index, [], new Set(), "note 316").map(v => v.node.id)).toEqual(["n316"]);
  });
});
