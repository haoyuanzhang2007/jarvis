import {describe,it,expect} from "vitest";
import {defaultOperator, filterPatch, moveEntry, needsFilterValue,viewFilterRoot} from "./view-rules";
import {applyView,parseViewConfig,type ViewConfig} from "./database-query";

const props=[{id:"name",name:"Name",type:"TEXT",config:{primary:true}}];
const sample=["Chapter 1","Summary","Notes"].map((title,i)=>({title,id:"p"+i,icon:null,propertyValues:[]}));
const query=(config:ViewConfig)=>applyView(sample,props,config);
const flat=[{propertyId:"name",operator:"contains" as const,value:"a"}];
describe("view rule editing",()=>{
  it("retains saved nested logic and clears stale masks after removing a group",()=>{
    const legacy:ViewConfig={filters:flat,filterMode:"and",filterTree:[
      {or:[...flat,{propertyId:"name",operator:"is",value:"Notes"}]},
      {propertyId:"name",operator:"does_not_contain",value:"Summary"},
    ]};
    const root=viewFilterRoot(legacy);
    const advanced=parseViewConfig({...legacy,...filterPatch(root)});
    expect(query(advanced)).toEqual(query(legacy));
    expect(advanced.filterBuilder?.children).toHaveLength(2);
    const simpler=parseViewConfig({...advanced,...filterPatch({...root,children:root.children.slice(1)})});
    expect(simpler.filterBuilder).toBeUndefined();
    expect(simpler.filterTree).toBeUndefined();
    expect(simpler.filters).toMatchObject([{operator:"does_not_contain"}]);
    const clear=parseViewConfig({...simpler,...filterPatch({...root,children:[]})});
    expect(query(clear)).toEqual(query({}));
  });
  it("round trips flat OR rules, including a no-value test",()=>{
    const before:ViewConfig={filters:[...flat,{propertyId:"name",operator:"is_empty"}],filterMode:"or"};
    expect(filterPatch(viewFilterRoot(before))).toMatchObject(before);
    expect(defaultOperator("TEXT")).toBe("contains");
    expect(needsFilterValue(defaultOperator("CHECKBOX"))).toBe(false);
    expect(needsFilterValue(defaultOperator("NUMBER"))).toBe(true);
  });
  it("reorders without mutating the saved priorities",()=>{
    const before=["a","b","c"];
    expect(moveEntry(before,0,2)).toEqual(["b","c","a"]);
    expect(moveEntry(before,2,0)).toEqual(["c","a","b"]);
    expect(moveEntry(before,-1,2)).toEqual(before);
    expect(before).toEqual(["a","b","c"]);
  });
});
