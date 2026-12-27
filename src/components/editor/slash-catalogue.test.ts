import {describe,it,expect} from "vitest";
import {desktopSlashRows} from "./slash-catalogue";
import {SLASH_COMMANDS,matchingCommands} from "./slash-menu";

describe("desktop slash menu",()=>{
  it("shows four recommended commands without removing them from their original groups",()=>{
    const rows=desktopSlashRows(SLASH_COMMANDS,[]);
    const options=rows.flatMap(row=>row.kind==="item"?[row.id]:[]);
    expect(options.slice(0,5)).toEqual(["AI Meeting Notes","HTML","Page","Table view","Text"]);
    expect(options.filter(item=>item==="Page")).toHaveLength(2);
    expect(options.slice(25,35)).toEqual(["Table view","Board view","Gallery view","List view","Feed view","Dashboard view","Custom view","Calendar view","Timeline view","Map view"]);
    expect(options.slice(35,40)).toEqual(["Vertical bar chart","Horizontal bar chart","Line chart","Donut chart","Number chart"]);
    expect(options.slice(44,51)).toEqual(["Table of contents","Equation","Button","Custom page","Custom block","Breadcrumb","Tabs"]);
    expect(options.slice(59,62)).toEqual(["AI Meeting Notes","Mermaid diagram","AI block"]);
    expect(options[67]).toEqual("Embed");
    expect(rows.flatMap(row=>row.kind==="item"?[row.index]:[])).toEqual(options.map((_,i)=>i));
  });
  it("limits destructive suggestions and keeps custom search deterministic",()=>{
    const rows=desktopSlashRows(SLASH_COMMANDS,["Gone","Delete","Move to","Tabs","Tabs","HTML"]);
    expect(rows.slice(1,5).map(row=>row.kind==="item"?row.id:null)).toEqual(["Tabs","HTML","AI Meeting Notes","Page"]);
    expect(matchingCommands("custom",["Custom block"]).map(row=>row.id)).toEqual(["Custom view","Custom page","Custom block"]);
    expect(matchingCommands("自定义区块",[])[0].id).toEqual("Custom block");
  });
});
