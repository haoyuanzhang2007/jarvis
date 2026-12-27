import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { EquationDraft } from "@/lib/equation-editing";

export type PreviewSpace = {
  inline:boolean;
  from:number;
  to:number;
  width:number;
  height:number;
};

export function previewSpace(state:EditorState,draft:EquationDraft,width:number,height:number):PreviewSpace|null{
  const inline=draft.kind==="inline";
  let from=draft.range?.from ?? state.selection.from;
  let to=draft.range?.to ?? from;
  if(draft.pos!==null){
    if(draft.pos<0||draft.pos>=state.doc.content.size)return null;
    const node=state.doc.nodeAt(draft.pos);
    if(!node || node.type.name!==(inline?"inlineMath":"blockMath"))return null;
    from=draft.pos;
    to=from+node.nodeSize;
  }else if(!inline && !draft.range){
    const {$from}=state.selection;
    if(!$from.depth||!$from.parent.isTextblock)return null;
    to=$from.after();
    from=$from.parent.content.size===0?$from.before():to;
  }
  if(from<0||from>to||to>state.doc.content.size)return null;
  const at=state.doc.resolve(from);
  if(inline&&(!at.parent.inlineContent||!at.sameParent(state.doc.resolve(to))))return null;
  if(!inline&&to>from&&state.doc.nodeAt(from)?.nodeSize!==to-from)return null;
  return {inline,from,to,width:inline?Math.ceil(width):0,height:Math.ceil(height)};
}

const spaceKey=new PluginKey<PreviewSpace|null>("equationPreviewSpace");

/** Only decorations reserve space. No draft node enters undo, autosave, a
 * suggestion snapshot or the JSON sent to the assistant. */
export function equationSpacePlugin(){
  return new Plugin<PreviewSpace|null>({
    key:spaceKey,
    state:{
      init:()=>null,
      apply(tr,prev){
        const meta=tr.getMeta(spaceKey);
        return tr.docChanged?null:meta===undefined?prev:meta;
      },
    },
    props:{
      decorations(state){
        const space=spaceKey.getState(state);
        if(!space)return null;
        const {from,to,width,height,inline}=space;
        const items:Decoration[]=[];
        if(to>from){
          const style={class:"tex-preview-original"};
          const node=state.doc.nodeAt(from);
          items.push(inline&&(!node?.isAtom || node.isText || node.nodeSize!==to-from)?
            Decoration.inline(from,to,style):Decoration.node(from,to,style));
        }
        items.push(Decoration.widget(from,()=>{
          const box=document.createElement(inline?"span":"div");
          box.setAttribute("data-equation-space",inline?"inline":"block");
          box.setAttribute("aria-hidden","true");
          box.style.height=height+"px";
          if(inline)box.style.width=width+"px";
          return box;
        },{side:-1,ignoreSelection:true,key:"math-gap-"+[inline,width,height].join("-")}));
        return DecorationSet.create(state.doc,items);
      },
    },
  });
}

export function reserveEquationSpace(view:EditorView,space:PreviewSpace|null){
  if(view.isDestroyed)return;
  const current=spaceKey.getState(view.state);
  if(current===undefined || current===space || (space && current &&
    space.from===current.from && space.to===current.to && space.height===current.height &&
    space.width===current.width && space.inline===current.inline))return;
  view.dispatch(view.state.tr.setMeta(spaceKey,space).setMeta("addToHistory",false));
}
