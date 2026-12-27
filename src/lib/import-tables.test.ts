import {describe,it,expect} from "vitest";
import {mapExistingColumns,uniqueHeaders,tableProblem,tableImportSchema} from "./import-tables";

describe("Mapping files to databases",()=>{
  const fields=[
    {id:"title",name:"Task",type:"TEXT",primary:true},
    {id:"cost",name:"Cost",type:"NUMBER",primary:false},
  ];
  it("preserves explicit matches before suggesting the first free column as title",()=>{
    expect(mapExistingColumns(["Name"," COST ","Cost"],fields)).toEqual(["title","cost",""]);
    expect(mapExistingColumns(["Cost","Task"],fields)).toEqual(["cost","title"]);
    expect(mapExistingColumns(["Cost","Optional"],fields)).toEqual(["cost",""]);
  });
  it("offers editable disambiguated headers even after the database name limit",()=>{
    expect(uniqueHeaders(["Action","ACTION","action 2",""])).toEqual(["Action","ACTION 2","action 2 2","Column 4"]);
    const names=uniqueHeaders(["A".repeat(90),"A".repeat(100)]);
    expect(names).toEqual(["A".repeat(80),"A".repeat(78)+" 2"]);
  });
  it("does not silently discard extra cells or accept a spreadsheet too large to import",()=>{
    expect(tableProblem([["Lesson"],["Chapter","Text"]])).toMatch(/header/);
    expect(tableProblem([["A","B"],["Summary"],["A","B",""]])).toBeUndefined();
    expect(tableProblem([["Title"],...Array.from({length:5001},()=>["Row"])] )).toMatch(/5,000/);
  });
  it("checks the reviewed matrix independently of client state",()=>{
    const table={workspaceId:"ws",source:"csv",action:"append",databaseId:"db",
      columns:fields,rows:[["Walk","10"],["Drive","2"]]};
    expect(tableImportSchema.safeParse(table).success).toBe(true);
    for(const rows of [[["A"]],[["A","B","C"]],[["A","\u0000"]],[[""," "]]]){
      expect(tableImportSchema.safeParse({...table,rows}).success).toBe(false);
    }
    expect(tableImportSchema.safeParse({...table,columns:[fields[0],fields[0]]}).success).toBe(false);
    expect(tableImportSchema.safeParse({...table,action:"create",parentId:null,title:"title",
      columns:[{name:"name",type:"text"},{name:"cost",type:"formula"}]}).success).toBe(false);
  });
});
