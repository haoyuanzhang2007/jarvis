import type { Editor } from "@tiptap/react";
import { closeHistory } from "@tiptap/pm/history";
import { ArrowLeftRight, Columns2, Rows2, Repeat2 } from "lucide-react";
import { toast } from "sonner";
import { tableSource } from "@/lib/table-source";
import { createTableSourceAction } from "@/server/actions/table-source";
import { measureTable } from "./fitted-table";
import { liveBlockPosition } from "./block-target";
import { canReorder, editTable, isHeader, type Axis, type TableTarget } from "./simple-table";

const pending=new WeakSet<Editor>();

async function convert(editor:Editor,target:TableTarget,pageId:string,workspaceId:string,zh:boolean,flush:()=>Promise<boolean>){
  const live=()=>!editor.isDestroyed&&editor.isEditable&&liveBlockPosition(editor.state.doc,target)!==null;
  if(!live()||pending.has(editor))return;
  pending.add(editor);
  try{
    const plan=tableSource(target.node.toJSON(),zh);
    if(!plan||!editor.schema.nodes.linkedDatabase)return;
    if(!await flush()||!live())return;
    const {pos,node}=target;
    const resolved=editor.state.doc.resolve(pos);
    const path=Array.from({length:resolved.depth+1},(_,i)=>resolved.index(i));
    const source=await createTableSourceAction(workspaceId,pageId,path,plan.revision);
    if("error" in source){toast.error(source.error);return;}
    if(!live()){
      toast(zh?"数据库已创建。原表格已有新改动，已保留。":"Created a child database. Your edited table was kept.");
      return;
    }
    const inline=editor.schema.nodes.linkedDatabase.create({
      id:node.attrs.id,inline:true,databasePageId:source.id,initialView:"TABLE",title:source.title,
    });
    const tr=closeHistory(editor.state.tr).replaceWith(pos,pos+node.nodeSize,inline);
    editor.view.dispatch(tr.scrollIntoView());
    const after=editor.state.doc;
    // Undo the replacement without deleting rows that may have since been
    // edited through another window or a linked view.
    toast(zh?"已转换为数据库":"Turned into a database",{
      action:{label:zh?"撤销":"Undo",onClick:()=>{
        if(editor.isDestroyed||!editor.isEditable)return;
        if(editor.state.doc!==after){
          toast(zh?"页面已有新改动。请使用页面历史记录恢复表格。":"The page has changed. Use page history to restore the table.");
          return;
        }
        editor.chain().focus().undo().run();
      }},
    });
  }catch{
    toast.error(zh?"无法转换表格，请重试。":"Could not convert the table. Try again.");
  }finally{pending.delete(editor);}
}

export function tableActions(editor:Editor,target:TableTarget,pageId:string,workspaceId:string|undefined,zh:boolean,flush:()=>Promise<boolean>){
  const apply=(axis:Axis,action:"fit"|"header")=>{
    if(editor.isDestroyed||!editor.isEditable)return;
    const root=editor.view.nodeDOM(target.pos);
    if(!(root instanceof HTMLElement))return;
    const tr=editTable(editor.state,{...target,axis,index:0},action==="fit"
      ? {action,widths:measureTable(target.node,root)}
      : {action});
    if(tr)editor.view.dispatch(tr.scrollIntoView());
  };
  return [
    ...(workspaceId?[{label:zh?"转换为数据库":"Turn into database",icon:Repeat2,keywords:"convert database 转换 数据库",
      disabled:!canReorder(target.node)||pending.has(editor),run:()=>void convert(editor,target,pageId,workspaceId,zh,flush)}]:[]),
    {label:zh?"适应页面宽度":"Fit to width",icon:ArrowLeftRight,keywords:"fit width 宽度",run:()=>apply("row","fit")},
    {label:zh?"标题行":"Header row",icon:Rows2,keywords:"header row 标题行 表头",run:()=>apply("row","header"),toggle:isHeader(target.node,"row")},
    {label:zh?"标题列":"Header column",icon:Columns2,keywords:"header column 标题列 表头",run:()=>apply("column","header"),toggle:isHeader(target.node,"column")},
  ];
}
