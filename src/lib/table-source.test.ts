import {describe,it,expect} from "vitest";
import {sourceTableAt,tableSource} from "./table-source";
import {docToHtml} from "./serialize";
import {blocksToHtml} from "./html-export";
import {normalizePasteHtml} from "./paste";
import {cellHtmlAttrs,pastedCell} from "./table-cell";
import type {RichNode} from "./blocks";

const table={type:"table",content:[
  ["Site","Depth","depth",""].map(v=>({type:"tableHeader",content:[{type:"paragraph",content:v?[{type:"text",text:v}]:undefined}]})),
  [" Estuary ","001","4,200","high"].map(v=>({type:"tableCell",content:[{type:"paragraph",content:[{type:"text",text:v,marks:[{type:"bold"}]}]}]})),
  ["","","",""].map(()=>({type:"tableCell",content:[{type:"paragraph"}]})),
].map(content=>({type:"tableRow",content}))} as RichNode;

describe("turn a table into a source",()=>{
 it("targets a nested table by its exact path and rejects invalid and moved targets",()=>{
  const doc={type:"doc",content:[{type:"callout",content:[{type:"paragraph"},table]}]};
  expect(sourceTableAt(doc,[0,1])).toBe(table);
  for(const path of [[],[0],[0,0],[1,1],[0,1.5],[0,-1],[-1,1]]){
    expect(sourceTableAt(doc,path)).toBeNull();
  }
 });
 it("keeps empty rows, leading zeros, formatting and unique names",()=>{
  const source=tableSource(table)!;
  expect(source.names).toEqual(["Site","Depth","depth 2","Column 4"]);
  expect(source.rows.map(r=>r.values)).toEqual([[" Estuary ","001","4,200","high"],["","","",""]]);
  expect(source.rows[0].content?.content[1].content?.[0].marks).toEqual([{type:"bold"}]);
  expect(source.rows[1].content).toBeUndefined();
  expect(source.revision).toBe(tableSource(table,true)?.revision);
 });
 it("uses the first row as data unless the row is marked as a header",()=>{
  const plain=structuredClone(table);
  plain.content![0].content!.forEach(c=>{c.type="tableCell";});
  expect(tableSource(plain,true)?.names).toEqual(["名称","列 2","列 3","列 4"]);
  expect(tableSource(plain)?.rows.length).toBe(3);
  expect(tableSource(plain)?.revision).not.toBe(tableSource(table)?.revision);
  plain.content![1].content![0].attrs={colspan:2};
  expect(tableSource(plain)).toBeNull();
 });
 it("exports row headers in the body, and round-trips safe colors, widths and spans",()=>{
  const styled=structuredClone(table);
  const body=styled.content![1].content!;
  body[0].type="tableHeader";
  body[1].attrs={backgroundColor:"blue",cellInk:"orange",colspan:2,rowspan:1,colwidth:[100,120]};
  body.splice(2,1);
  expect(blocksToHtml([styled])).toContain("<tbody><tr><th>");
  for(const html of [blocksToHtml([styled]),docToHtml({type:"doc",content:[styled]})]){
    expect(html).toContain('data-cell-tone="blue"');
    const pasted=normalizePasteHtml(html).blocks.find(n=>n.type==="table");
    expect(pasted?.content?.[1].content?.[1].attrs).toEqual(body[1].attrs);
  }
  expect(cellHtmlAttrs({backgroundColor:'" onclick="',cellInk:"red;url()",colwidth:["-1"]})).toBe("");
  expect(pastedCell({"data-cell-ink":"url(evil)",colwidth:"0,0",rowspan:"1000000"})).toEqual({colspan:1,rowspan:1});
 });
});
