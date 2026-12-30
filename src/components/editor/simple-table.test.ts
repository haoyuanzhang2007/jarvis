import {describe,it,expect} from "vitest";
import {getSchema} from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import {TableKit} from "@tiptap/extension-table/kit";
import {EditorState,TextSelection} from "@tiptap/pm/state";
import {history,undo} from "@tiptap/pm/history";
import {CellSelection,TableMap} from "@tiptap/pm/tables";
import type {Node as PMNode} from "@tiptap/pm/model";
import {BlockIds} from "./extensions/block-ids";
import {Mention} from "./extensions/mention";
import {TablePresentation} from "./extensions/table-presentation";
import {fitTableWidths} from "./fitted-table";
import { createdTableId, editingSimpleCell, insertedTable, tableInputCursor, tableKeySelection } from "./table-navigation";
import { wholeBlockSelection } from "./whole-block-selection";
import {TABLE_WIDTH_CHANGE,currentCell,editTable,fillTableSelection,isHeader,liveTable,verticalCell, type TableEdit,type Axis} from "./simple-table";

const schema=getSchema([StarterKit,BlockIds,TableKit,TablePresentation,Mention]);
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

function gridSelection(state: EditorState, first: number, last: number) {
  const { map } = TableMap.get(state.doc.firstChild!);
  return state.apply(state.tr.setSelection(CellSelection.create(state.doc, 1 + map[first], 1 + map[last])));
}

describe("fill selected table cells", () => {
  it("fills down from the top row even when the anchors are reversed", () => {
    const state = gridSelection(setup(), 8, 1);
    const result = state.apply(fillTableSelection(state, "down")!);
    expect(rows(result)).toEqual([["a","b","c"],["d","b","c"],["g","b","c"]]);
    expect(result.selection).toBeInstanceOf(CellSelection);
    expect(currentCell(result)?.head).toEqual(currentCell(state)?.head);
    expect(currentCell(result)?.box).toEqual(currentCell(state)?.box);
    expect(result.doc.firstChild!.firstChild).toBe(state.doc.firstChild!.firstChild);
    const content = result.doc.firstChild!.lastChild!.lastChild!.firstChild!;
    expect(content.attrs.id).toBeNull();
    expect(content.firstChild?.marks[0].type.name).toBe("bold");
    expect(fillTableSelection(result, "down")).toBeNull();
    undoTo(result, state);
  });

  it("copies rich content to the right but keeps the target width, header and colour", () => {
    const mention = schema.node("mention", { id: "notes", type: "page", label: "Page", mentionKey: "old" });
    const source = tableCell.create({ colwidth: [102] }, [
      paragraph.create({id:"origin"}, [schema.text("long text"), mention]),
      paragraph.create(null, schema.text("second")),
    ]);
    const target = schema.node("tableHeader", {colwidth:[160],backgroundColor:"blue"}, paragraph.create());
    const state = gridSelection(setup([[source, target], [
      cell("row 2",{colwidth:[102]}),cell("x",{colwidth:[160]}),
    ]]), 0, 3);
    const result = state.apply(fillTableSelection(state, "right")!);
    result.doc.check();
    const copied = result.doc.firstChild!.firstChild!.lastChild!;
    expect(copied.type).toBe(target.type);
    expect(copied.attrs).toEqual(target.attrs);
    expect(copied.childCount).toBe(2);
    expect(copied.firstChild!.lastChild!.attrs).toMatchObject({id:"notes",mentionKey:null});
    expect(source.firstChild!.lastChild!.attrs.mentionKey).toBe("old");
    expect(rows(result)[1]).toEqual(["row 2","row 2"]);
    expect(currentCell(result)?.box).toEqual(currentCell(state)?.box);
    undoTo(result, state);
  });

  it("does not split merged cells, overwrite a single cell, or act on a caret", () => {
    const merged = setup([[cell("a",{colspan:2}),cell("b")],[cell("c"),cell("d"),cell("e")]]);
    expect(fillTableSelection(gridSelection(merged, 0, 5), "right")).toBeNull();
    expect(fillTableSelection(gridSelection(merged, 0, 5), "down")).toBeNull();
    expect(fillTableSelection(gridSelection(merged, 3, 4), "right")).not.toBeNull();
    expect(fillTableSelection(gridSelection(merged, 4, 4), "right")).toBeNull();
    expect(fillTableSelection(merged, "down")).toBeNull();
  });
});

describe("keyboard selection in a simple table", () => {
  const key = (state: EditorState, value: string) =>
    state.apply(state.tr.setSelection(tableKeySelection(state, value)!));

  it("moves from text to one cell, one row and then the whole block", () => {
    const start = setup();
    expect(editingSimpleCell(start)).toBe(true);
    const single = key(start, "Escape");
    expect(editingSimpleCell(single)).toBe(false);
    expect(currentCell(single)?.box).toEqual({ top: 0, left: 0, bottom: 1, right: 1 });
    const row = key(single, "Escape");
    expect(currentCell(row)?.box).toEqual({ top: 0, left: 0, bottom: 1, right: 3 });
    expect(tableInputCursor(row)).toBeNull();
    expect(tableKeySelection(row, "Escape")).toBeNull();
    const moved = key(row, "ArrowDown");
    expect(currentCell(moved)?.box).toEqual({ top: 1, left: 0, bottom: 2, right: 3 });
    expect(moved.doc).toBe(start.doc);
  });

  it("stays within the grid, appends to a selected cell and respects column spans", () => {
    const start = setup([[cell("ab", { colspan: 2 }), cell("cd")], [cell("e"), cell("f"), cell("g")]]);
    const single = key(start, "Escape");
    expect(tableKeySelection(single, "ArrowUp")).toBe(single.selection);
    const last = key(single, "ArrowRight");
    expect(tableKeySelection(last, "ArrowRight")).toBe(last.selection);
    expect(currentCell(last)?.head.left).toBe(2);
    const next = key(last, "Enter");
    expect(next.selection.$from.parentOffset).toBe(2);
    const typed = last.apply(last.tr.setSelection(tableInputCursor(last)!).insertText("好"));
    expect(rows(typed)[0]).toEqual(["ab", "cd好"]);
    expect(rows(typed)[1]).toEqual(["e", "f", "g"]);
  });

  it("only resumes inside a freshly inserted top-level table", () => {
    const start = setup();
    const tr = start.tr.insertText("初").setMeta(insertedTable, true);
    const filled = start.apply(tr);
    expect(createdTableId(filled, tr)).toBe("table-id");
    expect(createdTableId(start, start.tr)).toBeNull();
    const range = { anchorId: "table-id", headId: "table-id" };
    const block = (fresh: boolean) =>
      filled.apply(filled.tr.setSelection(wholeBlockSelection(filled, range, fresh)!));
    expect(tableInputCursor(block(true))?.eq(filled.selection)).toBe(true);
    expect(tableInputCursor(block(false))).toBeNull();
  });
});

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
