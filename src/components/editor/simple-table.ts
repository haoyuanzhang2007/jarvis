import type { NestedOptions } from "@tiptap/extension-drag-handle";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { closeHistory } from "@tiptap/pm/history";
import {
  CellSelection, TableMap, addColumn, addRow, columnIsHeader, removeColumn, removeRow,
  rowIsHeader, type TableRect,
} from "@tiptap/pm/tables";
import { sizedTable } from "./fitted-table";
import { separateEdit } from "./edit-history";

// Table cells have their own band handles. Keep the editor's block handle
// attached to the table, including over rich content inside its cells.
export const nestedBlockDrag: NestedOptions = {
  // The default edge scoring promotes the entire column group while the
  // pointer crosses from its text to its grip. Keep the actual row targeted.
  edgeDetection:"none",
  rules: [{
    id:"rowContent",
    evaluate: ({ node, parent, isFirst }) => {
      if(node.type.name==="column"||node.type.name==="tabPanel")return 1000;
      if(isFirst&&parent&&["toggle","callout","blockquote"].includes(parent.type.name))return 1000;
      return 0;
    },
  },{
    id: "unitContents",
    evaluate: ({ $pos, depth }) => {
      for (let d = depth - 1; d > 0; d--) {
        // Imported posts and conversation cards contain editable paragraphs,
        // but their grip, like the table grip, belongs to the outer unit.
        const type = $pos.node(d).type;
        if (type.spec.tableRole === "table" || type.name === "xPost" || type.name === "chatShare") return 1000;
      }
      return 0;
    },
  }],
};

// A column release is a single intentional change. Flush it without the typing debounce.
export const TABLE_WIDTH_CHANGE = "tableWidthChange";

export type Axis = "row" | "column";
export type CellBox = { top:number;bottom:number;left:number;right:number };
export type TableTarget = { pos:number; node:PMNode };
export type AxisTarget=TableTarget & {axis:Axis; index:number};
export type TableEdit =
  |{action:"insert";before:boolean;count?:number;widths?:number[]}
  |{action:"move";to:number}
  |{action:"fit";widths:number[]}
  |{action:"resize";widths:number[];fitted:boolean}
  |{action:"duplicate"|"delete"|"clear"|"header"}
  |{action:"color"|"ink";value:string|null};

export function liveTable(doc:PMNode,at:number,expected?:PMNode):TableRect|null{
  if(!Number.isInteger(at)||at<0||at>=doc.content.size)return null;
  const table=doc.nodeAt(at);
  if(!table||table.type.spec.tableRole!=="table"||(expected&&table!==expected))return null;
  const map=TableMap.get(table);
  if(!map.width||!map.height||map.problems?.length)return null;
  return {map,table,tableStart:at+1,left:0,right:map.width,top:0,bottom:map.height};
}

export function currentCell(state:EditorState){
  const {selection}=state;
  const pos=selection instanceof CellSelection?selection.$headCell:selection.$from;
  for(let depth=pos.depth;depth>0;depth--){
    if(pos.node(depth).type.spec.tableRole!=="table")continue;
    const start=pos.before(depth);
    const rect=liveTable(state.doc,start);
    if(!rect)return null;
    const anchor=selection instanceof CellSelection?selection.$anchorCell.pos:
      depth+2<=pos.depth?pos.before(depth+2):null;
    if(anchor===null)return null;
    const head=selection instanceof CellSelection?selection.$headCell.pos:anchor;
    return {
      pos:start,node:rect.table,
      box:rect.map.rectBetween(anchor-rect.tableStart,head-rect.tableStart),
      head:rect.map.findCell(head-rect.tableStart),
    };
  }
  return null;
}

export function band(map:TableMap,axis:Axis,index:number):CellBox{
  return axis==="row"?{top:index,bottom:index+1,left:0,right:map.width}:
    {left:index,right:index+1,top:0,bottom:map.height};
}

function cellAt(table:TableRect,row:number,col:number){
  return table.tableStart+table.map.map[row*table.map.width+col];
}

export function bandSelection(doc:PMNode,rect:TableRect,axis:Axis,index:number){
  const box=band(rect.map,axis,index);
  return CellSelection.create(doc,cellAt(rect,box.top,box.left),cellAt(rect,box.bottom-1,box.right-1));
}

function setCursor(tr:Transaction,rect:TableRect,row:number,col:number){
  const at=cellAt(rect,Math.max(0,Math.min(row,rect.map.height-1)),Math.max(0,Math.min(col,rect.map.width-1)));
  return tr.setSelection(TextSelection.near(tr.doc.resolve(at+1),1));
}

/** Enter moves vertically in the current column. Shift+Enter remains a
 * hard break, and nested lists/code keep their own editing shortcuts. */
export function verticalCell(state:EditorState,dir:1|-1=1) {
  const {selection}=state;
  const {$from}=selection;
  if(!selection.empty||$from.parent.type.name!=="paragraph"||$from.depth<3||
     !["cell","header_cell"].includes($from.node(-1).type.spec.tableRole))return null;
  const here=currentCell(state);
  if(!here)return null;
  const rect=liveTable(state.doc,here.pos);
  if(!rect)return null;
  const to=dir>0?here.head.bottom:here.head.top-1;
  if(to<0||to>=rect.map.height)return state.tr;
  return setCursor(state.tr,rect,to,here.head.left);
}

export function isHeader(node:PMNode,axis:Axis){
  const map=TableMap.get(node);
  return axis==="row"?rowIsHeader(map,node,0):columnIsHeader(map,node,0);
}

/** Operations which copy or move a band must not split a merged cell. */
export function canReorder(node:PMNode){
  return node.content.content.every(row=>row.content.content.every(cell=>
    cell.attrs.colspan===1&&cell.attrs.rowspan===1));
}

function copyNode(node:PMNode):PMNode {
  // Inline IDs (notably page mentions) are destinations, not block IDs.
  if (node.isInline) {
    return node.type.name === "mention" && node.attrs.mentionKey
      ? node.type.create({ ...node.attrs, mentionKey: null }, node.content, node.marks)
      : node;
  }
  const attrs={...node.attrs};
  // A duplicated block is a new comment/AI target.
  for(const key of ["id","blockId"])if(key in attrs)attrs[key]=null;
  return node.type.create(attrs,Fragment.fromArray(node.content.content.map(copyNode)),node.marks);
}

/** Repeat the top row or the leftmost column into the selected rectangle.
 * Cell presentation belongs to the destination. The source owns only the
 * rich content. Replace one contiguous band per row, from bottom to top. */
export function fillTableSelection(state: EditorState, direction: "down" | "right") {
  const selection = state.selection;
  if (!(selection instanceof CellSelection)) return null;
  const here = currentCell(state);
  if (!here) return null;
  const { pos, box } = here;
  const original = liveTable(state.doc, pos);
  if (!original) return null;
  const { top, left, bottom, right } = box;
  const down = direction === "down";
  const yStart = down ? top + 1 : top;
  const xStart = down ? left : left + 1;
  if (yStart >= bottom || xStart >= right) return null;

  // A merged cell can also start outside this rectangle. Do not split it
  // or overwrite its hidden neighbours. Other parts of the table may merge.
  const cells: PMNode[][] = [];
  for (let y = top; y < bottom; y++) {
    const row: PMNode[] = [];
    for (let x = left; x < right; x++) {
      const cell = state.doc.nodeAt(cellAt(original, y, x));
      if (!cell || cell.attrs.rowspan !== 1 || cell.attrs.colspan !== 1) return null;
      row.push(cell);
    }
    cells.push(row);
  }
  const tr = separateEdit(state.tr);
  for (let y = bottom - 1; y >= yStart; y--) {
    const row = cells[y - top];
    let changed = false;
    const replacement: PMNode[] = [];
    for (let x = xStart; x < right; x++) {
      const target = row[x - left];
      const source = down ? cells[0][x - left] : row[0];
      const content = Fragment.fromArray(source.content.content.map(copyNode));
      if (!target.type.validContent(content)) return null;
      const same = target.content.eq(content);
      if (!same) changed = true;
      replacement.push(same ? target : target.copy(content));
    }
    if (changed) {
      const end = cellAt(original, y, right - 1) + row[row.length - 1].nodeSize;
      tr.replaceWith(cellAt(original, y, xStart), end, Fragment.fromArray(replacement));
    }
  }
  if (!tr.docChanged) return null;
  const next = liveTable(tr.doc, pos);
  if (!next) return null;
  const anchor = original.map.findCell(selection.$anchorCell.pos - original.tableStart);
  return tr.setSelection(CellSelection.create(tr.doc,
    cellAt(next, anchor.top, anchor.left), cellAt(next, here.head.top, here.head.left)));
}

function reordered(table:PMNode,axis:Axis,index:number,moveTo:number|null) {
  const copyOrMove=(items:readonly PMNode[])=>{
    const out=items.slice();
    if(moveTo===null)out.splice(index+1,0,copyNode(items[index]));
    else out.splice(moveTo,0,...out.splice(index,1));
    return out;
  };
  const headerRow=isHeader(table,"row"),headerCol=isHeader(table,"column");
  const {tableHeader,tableCell}=table.type.schema.nodes;
  const rows=axis==="row"?copyOrMove(table.content.content):table.content.content;
  // Header position belongs to the table. Moving or copying the first row
  // does not turn the second row into another header.
  return table.copy(Fragment.fromArray(rows.map((row,r)=>{
    const cells=axis==="column"?copyOrMove(row.content.content):row.content.content;
    return row.copy(Fragment.fromArray(cells.map((cell,c)=>{
      const type=r===0&&headerRow||c===0&&headerCol?tableHeader:tableCell;
      return cell.type===type?cell:type.create(cell.attrs,cell.content,cell.marks);
    })));
  })));
}

/** In an unmerged table, insert all requested bands at once. Repeated
 * ProseMirror addColumn calls each remap their input from the original
 * document, which can split a row when inserting several columns at once. */
function insertBands(table:PMNode,axis:Axis,at:number,count:number,widths?:number[]){
  const map=TableMap.get(table);
  const row=axis==="row";
  const headerRow=isHeader(table,"row"),headerCol=isHeader(table,"column");
  const {tableRow,tableCell,tableHeader}=table.type.schema.nodes;
  const nw=map.width+(row?0:count),nh=map.height+(row?count:0);
  const existing=(n:number)=>n<at?n:n<at+count?-1:n-count;
  const measured=widths?.length===map.width&&widths.every(n=>Number.isSafeInteger(n)&&n>=48);
  const rows=Array.from({length:nh},(_,r)=>{
    const oldRow=row?existing(r):r;
    const source=oldRow<0?null:table.child(oldRow);
    const cells=Array.from({length:nw},(_,c)=>{
      const oldCol=row?c:existing(c);
      const old=oldCol<0?null:source?.child(oldCol);
      const type=r===0&&headerRow||c===0&&headerCol?tableHeader:tableCell;
      const colwidth=oldCol<0?[122]:!row&&measured?[widths![oldCol]]:table.firstChild!.child(oldCol).attrs.colwidth;
      if(!old)return type.createAndFill({colwidth})!;
      if(type===old.type&&old.attrs.colwidth?.[0]===colwidth?.[0])return old;
      return type.create({...old.attrs,colwidth},old.content,old.marks);
    });
    return source?source.copy(Fragment.fromArray(cells)):tableRow.create(null,cells);
  });
  return table.copy(Fragment.fromArray(rows));
}

const size=(rect:TableRect,axis:Axis)=>axis==="row"?rect.map.height:rect.map.width;

/** One history event, even for a multi-line drag. Resolve against the
 * captured node so an open popup can never edit a different table. */
export function editTable(state:EditorState,target:AxisTarget,edit:TableEdit):Transaction|null{
  const {axis,index,pos,node}=target;
  const original=liveTable(state.doc,pos,node);
  if(!original||!Number.isInteger(index)||index<0||index>=size(original,axis))return null;
  const tr=closeHistory(state.tr);
  const {map,tableStart}=original;
  if(edit.action==="fit"||edit.action==="resize"){
    const next=sizedTable(node,edit.widths,edit.action==="fit"||edit.fitted);
    if(!next)return null;
    if(!node.eq(next))tr.replaceWith(pos,pos+node.nodeSize,next).setMeta(TABLE_WIDTH_CHANGE,true);
    // Widths change no document offsets. Keep the caret (or cell selection)
    // where it was when the pointer grabbed the divider.
    if(edit.action==="resize")return tr.setSelection(Selection.fromJSON(tr.doc,state.selection.toJSON()));
    return setCursor(tr,original,0,0);
  }
  const locations=map.cellsInRect(band(map,axis,index));
  const row=axis==="row";
  let focus=index;
  if(edit.action==="insert"){
    const count=edit.count??1;
    if(!Number.isInteger(count)||count<1||count>100)return null;
    focus=index+(edit.before?0:1);
    if(canReorder(node)){
      const expanded=insertBands(node,axis,focus,count,edit.widths);
      tr.replaceWith(pos,pos+node.nodeSize,expanded);
    }else{
      if(count!==1)return null;
      (row?addRow:addColumn)(tr,original,focus);
    }
  }else if(edit.action==="duplicate"||edit.action==="move"){
    if(!canReorder(node))return null;
    const to=edit.action==="move"?edit.to:null;
    if(to!==null&&(!Number.isInteger(to)||to===index||to<0||to>=size(original,axis)))return null;
    focus=to??index+1;
    const next=reordered(node,axis,index,to);
    if(!node.type.validContent(next.content))return null;
    tr.replaceWith(pos,pos+node.nodeSize,next);
  }else if(edit.action==="delete"){
    if(size(original,axis)===1)return tr.delete(pos,pos+node.nodeSize);
    (row?removeRow:removeColumn)(tr,original,index);
  }else if(edit.action==="header"){
    if(index!==0)return null;
    const on=isHeader(node,axis);
    const perpendicular=isHeader(node,row?"column":"row")&&size(original,axis)>1;
    for(const at of locations){
      if(on&&perpendicular&&at===map.map[0])continue;
      const cell=node.nodeAt(at)!;
      tr.setNodeMarkup(tableStart+at,on?state.schema.nodes.tableCell:state.schema.nodes.tableHeader,cell.attrs);
    }
  }else{
    // Descending order keeps positions valid when clearing rich cell bodies.
    for(const at of locations.sort((a,b)=>b-a)){
      const cell=node.nodeAt(at)!;
      const absolute=at+tableStart;
      if(edit.action==="clear"){
        const fill=cell.type.createAndFill(cell.attrs);
        if(fill&&!fill.content.eq(cell.content))tr.replaceWith(absolute+1,absolute+cell.nodeSize-1,fill.content);
      }else if(edit.action==="color"||edit.action==="ink"){
        const key=edit.action==="color"?"backgroundColor":"cellInk";
        if(key in cell.attrs&&cell.attrs[key]!==edit.value)tr.setNodeMarkup(absolute,undefined,{...cell.attrs,[key]:edit.value});
      }
    }
  }
  const next=liveTable(tr.doc,pos);
  if(!next)return null;
  if(edit.action==="insert"||edit.action==="delete")return setCursor(tr,next,row?focus:0,row?0:focus);
  return tr.setSelection(bandSelection(tr.doc,next,axis,focus));
}
