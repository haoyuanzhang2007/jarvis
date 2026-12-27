import { describe,expect,it } from "vitest";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import {EditorState} from "@tiptap/pm/state";
import {history,undo} from "@tiptap/pm/history";
import {normalizePasteHtml} from "@/lib/paste";
import {docToHtml} from "@/lib/serialize";
import {blocksToHtml} from "@/lib/html-export";
import {cleanClipboardHtml} from "./page-editor-clipboard";
import {ListPresentation,formatListItem} from "./extensions/list-presentation";
import {Column,Columns,Toggle} from "./extensions/custom-blocks";
import {dropIntoPanel} from "./tab-edit";

const schema=getSchema([StarterKit,ListPresentation,Column,Columns,Toggle]);
const {paragraph,listItem,orderedList,doc,toggle,column,columns}=schema.nodes;
const p=(s:string)=>paragraph.create(null,s?schema.text(s):null);

describe("article formatting across nested blocks",()=>{
 it("changes one branch with one undo and rejects markers of the wrong kind",()=>{
  const row=listItem.create(null,p("first"));
  const branch=orderedList.create({start:3},[row,listItem.create(null,p("second"))]);
  const state=EditorState.create({doc:doc.create(null,branch),plugins:[history()]});
  expect(formatListItem(state,1,row,"square")).toBeNull();
  expect(formatListItem(state,1,row,"url(x)")).toBeNull();
  const next=state.apply(formatListItem(state,1,row,"lower-roman")!);
  expect(next.doc.firstChild!.lastChild!.attrs.listFormat).toBeNull();
  expect(formatListItem(next,1,row,null)).toBeNull();
  for(const html of [blocksToHtml(next.doc.toJSON().content),docToHtml(next.doc.toJSON())]){
    const parsed=normalizePasteHtml(html).blocks[0];
    expect(parsed.attrs?.start).toBe(3);
    expect(parsed.content![0].attrs?.listFormat).toBe("lower-roman");
  }
  expect(undo(next,tr=>expect(next.apply(tr).doc.eq(state.doc)).toBe(true))).toBe(true);
 });
 it("retains layout metadata through the actual sanitized paste path",()=>{
  const html=[
    '<ol start="3"><li data-list-format="lower-roman"><p>Coast</p><ol><li data-list-format="lower-alpha"><p>Valley</p></li></ol></li></ol>',
    '<blockquote data-size="large"><p><strong>Quote</strong></p></blockquote>',
    '<div data-toggle="" data-title-first="" open="false"><p>Season</p><p>Spring</p></div>',
    '<div data-columns=""><div data-column="" data-width="1.4"><p>Left</p></div><div data-column="" data-width=".6"><p>Right</p></div></div>',
    '<table><tr><td data-cell-tone="blue" data-cell-ink="orange" colwidth="124"><p>Time</p></td></tr></table>',
    '<pre data-language="javascript" data-wrap="true" data-line-numbers="true" data-caption="Tide"><code>let tide = 42</code></pre>',
  ].join("");
  const [numbered,quote,fold,group,grid,code]=normalizePasteHtml(cleanClipboardHtml(html).html).blocks;
  expect(numbered.attrs?.start).toBe(3);
  expect(numbered.content![0].content![1].content![0].attrs?.listFormat).toBe("lower-alpha");
  expect(quote.attrs?.size).toBe("large");
  expect(quote.content![0].content![0].marks?.[0].type).toBe("bold");
  expect(fold.attrs).toMatchObject({titleFirst:true,open:false});
  expect(group.content?.map(c=>c.attrs?.width)).toEqual([1.4,.6]);
  expect(grid.content![0].content![0].attrs).toMatchObject({cellInk:"orange",backgroundColor:"blue",colwidth:[124]});
  expect(code.attrs).toMatchObject({lineNumbers:true,wrap:true,caption:"Tide"});
 });
 it("moves text into an open toggle after the title, or into an empty column, without leaving extra empty blocks",()=>{
  for(const fold of [true,false]){
   const source=p("Transfer");
   const dest=fold?toggle.create({titleFirst:true,open:true},p("Title")):
    columns.create(null,[column.create(null,p("")),column.create(null,p("Other"))]);
   const state=EditorState.create({doc:doc.create(null,[source,dest]),plugins:[history()]});
   const target=source.nodeSize+(fold?dest.nodeSize-1:3);
   const tr=state.tr;
   expect(dropIntoPanel(tr,0,1,target,()=>false)).toBe(true);
   tr.doc.check();
   const next=state.apply(tr);
   expect(next.doc.firstChild!.textContent).toBe(fold?"TitleTransfer":"TransferOther");
   if(!fold)expect(next.doc.firstChild!.firstChild!.childCount).toBe(1);
   expect(undo(next,t=>expect(next.apply(t).doc.eq(state.doc)).toBe(true))).toBe(true);
  }
 });
});
