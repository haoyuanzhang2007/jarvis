import {describe,it,expect} from "vitest";
import {getSchema} from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import {TableKit} from "@tiptap/extension-table/kit";
import {EditorState,TextSelection} from "@tiptap/pm/state";
import {history,undo} from "@tiptap/pm/history";
import {CellSelection,TableMap} from "@tiptap/pm/tables";
import type {Node as PMNode} from "@tiptap/pm/model";
import {BlockIds} from "./extensions/block-ids";
import {TablePresentation} from "./extensions/table-presentation";
import {fitTableWidths} from "./fitted-table";
import {TABLE_WIDTH_CHANGE,currentCell,editTable,isHeader,liveTable,verticalCell, type TableEdit,type Axis} from "./simple-table";

const schema=getSchema([StarterKit,BlockIds,TableKit,TablePresentation]);
const {paragraph,doc,table,tableRow,tableCell}=schema.nodes;
function cell(value:string,attrs:Record<string,unknown>={}){
  return tableCell.create(attrs,paragraph.create({id:"p-"+value},value?schema.text(value,[schema.marks.bold.create()]):null));
}
function setup(rows:PMNode[][]=[["a","b","c"],["d","e","f"],["g","h","i"]].map(row=>row.map(val=>cell(val)))){
  const node=table.create({id:"table-id"},rows.map(cells=>tableRow.create(null,cells)));
  return EditorState.create({schema,doc:doc.create(null,[node,paragraph.create()]),plugins:[history()]});
}
function op(state:EditorState,axis:Axis,index:number,edit:TableEdit){
  return editTable(state,{node:state.doc.firstChild!,pos:0,axis,index},edit);
}
const apply=(state:EditorState,axis:Axis,index:number,edit:TableEdit)=>state.apply(op(state,axis,index,edit)!);
const rows=(state:EditorState)=>state.doc.firstChild!.content.content.map(row=>row.content.content.map(c=>c.textContent));
function undoTo(after:EditorState,before:EditorState){
  let result=after;
  expect(undo(after,tr=>{result=after.apply(tr)})).toBe(true);
  expect(result.doc.eq(before.doc)).toBe(true);
}

describe("simple table editing",()=>{
 it("keeps manual widths on insertion and makes fitting a single undoable change",()=>{
  const state=setup();
  const next=apply(state,"column",1,{action:"insert",count:2,before:false,widths:[105,110,100]});
  expect(rows(next)[1]).toEqual(["d","e","","","f"]);
  expect(next.doc.firstChild!.lastChild!.content.content.map(c=>c.attrs.colwidth[0])).toEqual([105,110,122,122,100]);
  expect(currentCell(next)?.head.left).toBe(2);
  expect(liveTable(next.doc,0)?.map.problems).toBeNull();
  const widths=[68,88,178,208,161];
  const resize=op(next,"row",0,{action:"fit",widths})!;
  expect(resize.getMeta(TABLE_WIDTH_CHANGE)).toBe(true);
  const fit=next.apply(resize);
  expect(fit.doc.firstChild!.attrs.fitToWidth).toBe(true);
  const saved=schema.nodeFromJSON(JSON.parse(JSON.stringify(fit.doc.toJSON())));
  saved.firstChild!.forEach(row=>row.forEach((cell,_offset,i)=>expect(cell.attrs.colwidth).toEqual([widths[i]])));
  expect(saved.eq(fit.doc)).toBe(true);
  expect(op(fit,"row",0,{action:"fit",widths:[100,200]})).toBeNull();
  undoTo(fit,next);undoTo(next,state);
 });
 it("saves a divider drag as a single undo step while retaining the current selection",()=>{
  const state=setup();
  const fit=apply(state,"column",1,{action:"fit",widths:[65,172,304]});
  const map=TableMap.get(fit.doc.firstChild!);
  const selection=CellSelection.create(fit.doc,map.map[3]+1,map.map[5]+1);
  const start=fit.apply(fit.tr.setSelection(selection));
  const widths=[65,146,330];
  const tr=op(start,"column",1,{action:"resize",widths,fitted:true})!;
  expect(tr.getMeta(TABLE_WIDTH_CHANGE)).toBe(true);
  const end=start.apply(tr);
  expect(end.selection.toJSON()).toEqual(selection.toJSON());
  const saved=schema.nodeFromJSON(JSON.parse(JSON.stringify(end.doc)));
  expect(saved.firstChild!.attrs.fitToWidth).toBe(true);
  saved.firstChild!.forEach(row=>row.forEach((c,_offset,i)=>expect(c.attrs.colwidth).toEqual([widths[i]])));
  undoTo(end,start);
  const outside=apply(end,"column",2,{action:"resize",widths:[65,146,386],fitted:false});
  expect(outside.doc.firstChild!.attrs.fitToWidth).toBeNull();
  undoTo(outside,end);
  expect(op(start,"column",1,{action:"resize",widths:[65,20,456],fitted:true})).toBeNull();
 });
 it("assigns merged cells once, skips row spans and stores fitted pixels on each covered column",()=>{
  const state=setup([
    [cell("a",{rowspan:2,colwidth:[124]}),cell("Heading",{colspan:2})],
    [cell("short"),cell("detailed text")],
  ]);
  const measure=(c:PMNode)=>({a:35,Heading:160,short:100,"detailed text":630})[c.textContent]!;
  const sizes=fitTableWidths(state.doc.firstChild!,624,measure);
  expect(sizes).toEqual([48,100,476]);
  const next=apply(state,"column",2,{action:"fit",widths:sizes});
  const table=next.doc.firstChild!;
  expect(table.child(0).child(1).attrs.colwidth).toEqual([100,476]);
  expect(table.child(1).child(0).attrs.colwidth).toEqual([100]);
  expect(TableMap.get(table).problems).toBeNull();
  undoTo(next,state);
 });
 it("keeps both header axes independent when moving, inserting, and disabling just one",()=>{
  let state=apply(setup(),"row",0,{action:"header"});
  state=apply(state,"column",0,{action:"header"});
  state=apply(state,"row",0,{action:"move",to:2});
  state=apply(state,"column",0,{action:"insert",before:true});
  const n=state.doc.firstChild!;
  expect(n.attrs.id).toBe("table-id");
  expect(isHeader(n,"row")&&isHeader(n,"column")).toBe(true);
  expect(n.child(2).child(1).type.name).toBe("tableCell");
  expect(rows(state)[2]).toEqual(["","a","b","c"]);
  state=apply(state,"row",0,{action:"header"});
  expect(isHeader(state.doc.firstChild!,"row")).toBe(false);
  expect(isHeader(state.doc.firstChild!,"column")).toBe(true);
 });
 it("preserves marks and existing identities but never duplicates a comment target",()=>{
  const state=setup();
  const next=apply(state,"row",0,{action:"duplicate"});
  expect(next.selection).toBeInstanceOf(CellSelection);
  const n=next.doc.firstChild!;
  expect(n.child(0).firstChild!.firstChild!.attrs.id).toBe("p-a");
  expect(n.child(1).firstChild!.firstChild!.attrs.id).toBeNull();
  expect(n.child(1).firstChild!.firstChild!.firstChild!.marks[0].type.name).toBe("bold");
  expect(rows(next)[1]).toEqual(["a","b","c"]);
  undoTo(next,state);
 });
 it("keeps cell colors when clearing rich cell bodies and rejects stale targets",()=>{
  const state=setup();
  const colored=apply(state,"column",1,{action:"color",value:"blue"});
  const ink=apply(colored,"row",0,{action:"ink",value:"red"});
  const cleared=apply(ink,"column",1,{action:"clear"});
  expect(rows(cleared)).toEqual([["a","","c"],["d","","f"],["g","","i"]]);
  expect(cleared.doc.firstChild!.firstChild!.child(1).attrs).toMatchObject({backgroundColor:"blue",cellInk:"red"});
  expect(editTable(cleared,{pos:0,node:colored.doc.firstChild!,axis:"column",index:1},{action:"delete"})).toBeNull();
  undoTo(cleared,ink);
 });
 it("protects merged cells from splitting and enters the next row in the current column",()=>{
  const state=setup([[cell("A",{colspan:2}),cell("C")],[cell("D"),cell("E"),cell("F")]]);
  expect(op(state,"column",1,{action:"duplicate"})).toBeNull();
  expect(op(state,"row",0,{action:"move",to:1})).toBeNull();
  const start=1+TableMap.get(state.doc.firstChild!).map[2]+2;
  const focused=state.apply(state.tr.setSelection(TextSelection.create(state.doc,start)));
  const next=focused.apply(verticalCell(focused)!);
  expect(next.selection.$from.parent.textContent).toBe("F");
  expect(verticalCell(next)?.selectionSet).toBe(false);
 });
 it("removes the final band as one table and restores everything on undo",()=>{
  const state=setup([[cell("A"),cell("B")]]);
  const next=apply(state,"row",0,{action:"delete"});
  expect(next.doc.firstChild!.type.name).toBe("paragraph");undoTo(next,state);
 });
});
