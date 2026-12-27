"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { createPortal } from "react-dom";
import { lazyClient } from "@/components/ui/lazy-client";
import { useFloatingHost } from "@/components/ui/floating-layer";
import { listEmojiAction } from "@/server/actions/workspace-emoji";
import { emojiName, type CustomEmoji } from "@/lib/custom-emoji";
import { parseShortcodeAt, type EmojiQuery } from "@/lib/emoji";
import { Z } from "@/lib/design-tokens";
import { useCaretMenu } from "./use-caret-menu";

const Choices=lazyClient(()=>import("./emoji-suggestions").then(m=>m.EmojiSuggestions),
  ()=><div role="status" className="notion-skeleton m-2 h-8 rounded"/>);

function readEmoji(editor:Editor){
  if(editor.isDestroyed||!editor.isEditable)return null;
  const {selection:{empty,from,$from}}=editor.state;
  if(!empty||!$from.parent.isTextblock||$from.parent.type.spec.code||editor.isActive("code")||editor.isActive("link"))return null;
  const text=$from.parent.textBetween(Math.max(0,$from.parentOffset-68),$from.parentOffset,"\n","\ufffc");
  const typed=parseShortcodeAt(text,text.length);
  if(typed&&typed.query.length<=64)return {from:from-typed.query.length-1,to:from,query:typed.query};
  const zh=/(?:^|[\s(（])[:：]([\p{L}\p{N}_-]{1,48})$/u.exec(text);
  if(zh)return {from:from-zh[1].length-1,to:from,query:zh[1]};
  return null;
}

export function InlinePicker({locale,editor,workspaceId}: {locale:string;editor:Editor;workspaceId:string}){
  const host=useFloatingHost();
  const [range,setRange]=useState<EmojiQuery|null>(null);
  const live=useRef<EmojiQuery|null>(null);
  const source=useRef<ReturnType<typeof listEmojiAction>|null>(null);
  const close=useCallback(()=>{
    if(live.current){source.current=null;live.current=null;setRange(null);}
  },[]);
  const {panel,placement}=useCaretMenu(editor,range,close,410,351,"emoji");
  useEffect(()=>{
    const target=editor.view.dom;
    let composing=false;
    let mounted=true;
    let frame=0;
    const check=(event?:{transaction:{getMeta:(key:string)=>unknown}})=>{
      if(editor.isDestroyed||composing||editor.view.composing)return;
      if(!editor.isFocused)return close();
      const previous=live.current;
      if(previous?.query && source.current && editor.state.selection.empty &&
          editor.state.selection.from===previous.to+1){
        const {from,to,query}=previous;
        const doc=editor.state.doc;
        // A complete custom shortcode is equivalent to picking its exact
        // match. Never replace another edit while the catalogue loads.
        if(/^[:：].+[:：]$/u.test(doc.textBetween(from,to+1))&&
            doc.textBetween(from+1,to)===query){
          const key=emojiName(query);
          void source.current.then(({items})=>{
            const item=items.find(entry=>entry.name===key);
            if(!item||!mounted||editor.isDestroyed||!editor.isEditable||editor.state.doc!==doc||
                !editor.state.selection.empty||editor.state.selection.from!==to+1||editor.view.composing)return;
            editor.commands.insertContentAt({from,to:to+1},{type:"inlineEmoji",attrs:item});
          });
          return close();
        }
      }
      const next=readEmoji(editor);
      const explicit=event?.transaction.getMeta("latent:inline-emoji");
      if(!next||(!next.query&&!explicit&&live.current?.from!==next.from))return close();
      source.current??=listEmojiAction(workspaceId).catch(()=>({items:[],edit:false}));
      live.current=next;
      setRange(next);
    };
    const moved=({transaction}:{transaction:{docChanged:boolean}})=>{
      if(live.current&&!transaction.docChanged&&
        (!editor.state.selection.empty||editor.state.selection.from!==live.current.to))close();
    };
    const start=()=>{composing=true;};
    const end=()=>{composing=false;cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>check());};
    editor.on("update",check);
    editor.on("selectionUpdate",moved);
    target.addEventListener("compositionstart",start);
    target.addEventListener("compositionend",end);
    return ()=>{
      mounted=false;
      editor.off("update",check);
      editor.off("selectionUpdate",moved);
      target.removeEventListener("compositionstart",start);
      target.removeEventListener("compositionend",end);
      cancelAnimationFrame(frame);
    };
  },[editor,close,workspaceId]);

  if(!range||!placement||!source.current)return null;
  const insert=(value:string|CustomEmoji)=>{
    const now=readEmoji(editor);
    close();
    if(!now||now.from!==range.from||now.to!==range.to||now.query!==range.query)return;
    editor.chain().focus().insertContentAt({from:now.from,to:now.to},typeof value==="string"?value:{type:"inlineEmoji",attrs:value}).run();
  };
  return createPortal(<div ref={panel} className="article-emoji-picker surface-raised" role="dialog"
    aria-label={locale.startsWith("zh")?"插入表情":"Insert emoji"}
    style={{...placement.style,zIndex:Z.popover}}
    onMouseDown={event=>{if(!(event.target as Element).closest("form"))event.preventDefault();}}>
    <Choices source={source.current} editor={editor} workspaceId={workspaceId} locale={locale} query={range.query} insert={insert} close={close}/>
  </div>,host??document.body);
}
