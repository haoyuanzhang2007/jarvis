import {describe,expect,it} from "vitest";
import {recoveryGroups} from "./trash-recovery";

const deleted = (id:string,parentId:string|null,when=1200) => ({
  id,parentId,deletedAt:new Date(when),
});
const items = [
  deleted("parent",null),deleted("target","parent"),deleted("sibling","parent"),
  deleted("leaf","target"),deleted("earlier","target",900),deleted("oldChild","earlier",900),
];

describe("selective trash restoration",()=>{
  it("resurrects only the path and the selected same-operation subtree",()=>{
    expect(recoveryGroups(items,"target")).toEqual([{deletedAt:1200,ids:["target","leaf","parent"]}]);
    expect(recoveryGroups(items,"parent")).toEqual([{deletedAt:1200,ids:["parent","target","sibling","leaf"]}]);
  });
  it("keeps original timestamps for undo when an ancestor was deleted later",()=>{
    expect(recoveryGroups(items,"earlier")).toEqual([
      {deletedAt:900,ids:["earlier","oldChild"]},
      {deletedAt:1200,ids:["target","parent"]},
    ]);
  });
  it("ignores live, missing or cyclic selections",()=>{
    expect(recoveryGroups(items,"nope")).toEqual([]);
    expect(recoveryGroups([{id:"p",parentId:null,deletedAt:null}],"p")).toEqual([]);
    expect(recoveryGroups([deleted("a","b"),deleted("b","a")],"a")).toEqual([]);
    expect(recoveryGroups([deleted("a","b"),deleted("b","a",1000)],"a")).toEqual([]);
  });
});
