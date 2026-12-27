import { Extension } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { EditorState } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { listMarker, orderedMarkers, bulletMarkers } from "@/lib/list-markers";
import { liveBlockPosition } from "../block-target";

export const ListPresentation=Extension.create({
  name:"listPresentation",
  addGlobalAttributes(){
    return [{
      types:["listItem"],
      attributes:{
        listFormat:{
          default:null, keepOnSplit:false,
          parseHTML:el=>listMarker(el.getAttribute("data-list-format")),
          renderHTML:attrs=>{
            const value=listMarker(attrs.listFormat);
            return value?{"data-list-format":value}:{};
          },
        },
      },
    }];
  },
});

/** A list marker belongs to an item and its branch. Siblings without their
 * own setting continue to use the default nesting sequence. */
export function formatListItem(state:EditorState,pos:number,node:PMNode,value:string|null){
  if(node.type.name!=="listItem"||liveBlockPosition(state.doc,{pos,node})===null)return null;
  const parent=state.doc.resolve(pos).parent.type.name;
  const allowed=parent==="orderedList"?orderedMarkers:parent==="bulletList"?bulletMarkers:null;
  if(!allowed||value!==null&&!allowed.some(option=>option===value)||node.attrs.listFormat===value)return null;
  return closeHistory(state.tr).setNodeMarkup(pos,undefined,{...node.attrs,listFormat:value});
}
