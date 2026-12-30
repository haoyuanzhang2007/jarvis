"use client";
import type { NodeViewProps } from "@tiptap/react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useFloatingHost } from "../ui/floating-layer";
import { useCaretMenu } from "./use-caret-menu";
import { Z } from "@/lib/design-tokens";
import {
  ArrowUpRight,
  AtSign,
  Bookmark,
  CodeXml,
  Copy,
  Ellipsis,
  Link2, Globe,
  Pencil,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem as Item,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { cardAddress, changeLinkStyle } from "./link-block";
import type { PasteStyle } from "./paste-link";

type Block = Pick<NodeViewProps, "editor" | "getPos" | "node">;
export function changeCard(
  { editor, getPos, node }: Block,
  style: PasteStyle | "empty",
  href: string,
  title?: string,
) {
  if (editor.isDestroyed || !editor.isEditable) return false;
  const pos = getPos();
  if (pos === undefined || !editor.state.doc.nodeAt(pos)?.eq(node))
    return false;
  const tr = changeLinkStyle(
    editor.state,
    pos,
    href,
    location.origin,
    style,
    title,
  );
  if (!tr) return false;
  editor.view.dispatch(tr);
  editor.view.focus();
  return true;
}
export function LinkBlockActions({
  block,
  locale,
  href,
  title,
  onEdit,
  onRemove,
  refresh,
  refreshing,
}: {
  block: Block;
  locale: string;
  href: string;
  title?: string;
  onEdit: () => void;
  onRemove: () => void;
  refresh?: () => void;
  refreshing?: boolean;
}) {
  const pending = useRef<(() => void) | null>(null);
  const afterClose = (action: () => void) => () => {
    pending.current = action;
  };
  if (!block.editor.isEditable) return null;
  const zh = locale.startsWith("zh");
  const card = cardAddress(href, location.origin);
  const isBookmark = block.node.type.name === "bookmark";
  const change = (style: PasteStyle) =>
    afterClose(() => {
      if (!changeCard(block, style, href, title))
        toast.error(
          zh ? "无法在这里更改链接样式。" : "Could not change this link here.",
        );
    });
  const copy = async () => {
    if (!card) return;
    try {
      await navigator.clipboard.writeText(
        new URL(card.url, location.origin).href,
      );
      toast.success(zh ? "链接已复制" : "Link copied");
    } catch {
      toast.error(zh ? "无法复制链接" : "Unable to copy link");
    }
  };
  const edit = zh ? "编辑链接" : "Edit link";
  const menu = zh ? "链接选项" : "Link options";
  return (
    <>
      <button
        type="button"
        className="focus-ring"
        aria-label={edit}
        title={edit}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onEdit}
      >
        <Pencil />
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="focus-ring"
            aria-label={menu}
            title={menu}
          >
            <Ellipsis />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className="media-options"
          align="end"
          onCloseAutoFocus={(event) => {
            const next = pending.current;
            pending.current = null;
            if (next) {
              event.preventDefault();
              next();
            }
          }}
        >
          {card && (
            <>
              <Item asChild>
                <a href={card.url} rel="noreferrer noopener" target="_blank">
                  <ArrowUpRight />
                  {zh ? "打开原链接" : "View original"}
                </a>
              </Item>
              <Item onSelect={() => void copy()}>
                <Copy />
                {zh ? "复制链接" : "Copy link"}
              </Item>
              {refresh && (
                <Item disabled={refreshing} onSelect={refresh}>
                  <RefreshCw />
                  {refreshing
                    ? zh
                      ? "更新中…"
                      : "Updating…"
                    : zh
                      ? "更新预览"
                      : "Update preview"}
                </Item>
              )}
              <DropdownMenuSeparator />
              <div className="px-2 py-1 text-xs text-muted">
                {zh ? "显示为" : "Display as"}
              </div>
              <Item onSelect={change("link")}>
                <Link2 />
                {zh ? "链接" : "Link"}
              </Item>
              <Item onSelect={change("mention")}>
                <AtSign />
                {zh ? "提及" : "Mention"}
              </Item>
              {!isBookmark && (
                <Item onSelect={change("bookmark")}>
                  <Bookmark />
                  {zh ? "书签" : "Bookmark"}
                </Item>
              )}
              {isBookmark && card.embed && (
                <Item onSelect={change("embed")}>
                  <CodeXml />
                  {zh ? "嵌入" : "Embed"}
                </Item>
              )}
              <DropdownMenuSeparator />
            </>
          )}
          <Item className="text-danger" onSelect={afterClose(onRemove)}>
            <Trash2 />
            {zh ? "删除" : "Delete"}
          </Item>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

type LinkKind="bookmark"|"embed";
const pending = new WeakMap<Block["editor"],string>();

/** Auto-open a fresh slash insertion only. Neither reloading an empty slot
 * nor returning to a different document may steal keyboard focus. */
export function linkBlockAttrs(editor:Block["editor"],attrs?:{url?:string;provider?:string}){
  if(attrs?.url)return attrs;
  const id=crypto.randomUUID();
  pending.set(editor,id);
  return {...attrs,id};
}

export function useLinkEditing({editor,node}:Block) {
  const id=node.attrs.id;
  const [editing,setEditing]=useState<boolean | "creating">(()=>id&&pending.get(editor)===id?"creating":false);
  useLayoutEffect(()=>{
    if(id&&pending.get(editor)===id){
      pending.delete(editor);
      setEditing("creating");
    }
  },[id,editor]);
  return [!!editing,setEditing,editing==="creating"] as const;
}

export function EmptyLinkBlock({kind,locale,open,provider}:{
  kind:LinkKind;locale:string;open:()=>void;provider?:string;
}) {
  const zh=locale.startsWith("zh");
  const embed=kind==="embed";
  const label=provider?(zh?"嵌入 "+provider:"Embed "+provider):embed?
    (zh?"嵌入内容（视频、地图、设计稿…）":"Embed anything (videos, maps, designs…)"):
    (zh?"添加网页书签":"Add a web bookmark");
  return <div className="media-empty" contentEditable={false}>
    <button type="button" className="focus-ring" onClick={open} onMouseDown={event=>event.preventDefault()}>
      {embed?<Globe aria-hidden/>:<Bookmark aria-hidden/>}{label}
    </button>
  </div>;
}

export function LinkBlockForm({block,locale,value,error,onChange,onSubmit,onDismiss,embed,editing,placeholder,upload,compact,creating}:{
  block:Block; locale:string; value:string; error:string|null; onChange:(value:string)=>void;
  onSubmit:()=>void; onDismiss:()=>void; embed?:boolean; editing:boolean; creating?:boolean;
  placeholder:string; upload?:(file:File)=>void; compact?:{title:string;action:string};
}){
  const {editor,getPos}=block;
  const zh=locale.startsWith("zh");
  const [file,setFile]=useState(false);
  const [pos,setPos]=useState(()=>getPos());
  const closeRef=useRef(onDismiss);
  const host=useFloatingHost();
  useLayoutEffect(()=>{closeRef.current=onDismiss;});
  const close=useCallback(()=>closeRef.current(),[]);
  useLayoutEffect(()=>{
    const moved=()=>{
      if(editor.isDestroyed)return;
      const at=getPos();
      if(at===undefined){close();return}
      setPos(at);
    };
    editor.on("update",moved);
    return ()=>{editor.off("update",moved);};
  },[editor,getPos,close]);

  const range=useMemo(()=>pos===undefined?null:{from:pos,block:true,center:true,gap:0},[pos]);
  const {panel,placement}=useCaretMenu(editor,range,close,300,compact?(error?150:90):file?118:embed?180:128);
  const visible=!!placement;
  const input=useRef<HTMLInputElement>(null);
  useLayoutEffect(()=>{
    if(!visible)return;
    const frame=requestAnimationFrame(()=>{
      if(file)panel.current?.querySelector<HTMLElement>("[role=tab][aria-selected=true]")?.focus({preventScroll:true});
      else {
        input.current?.focus({preventScroll:true});
        if (editing) input.current?.select();
      }
    });
    return ()=>cancelAnimationFrame(frame);
  },[editing,file,panel,visible]);

  if(!placement)return null;
  const action=compact?compact.action:editing?(zh?"保存":"Save"):embed?(zh?"嵌入链接":"Embed link"):(zh?"创建书签":"Create bookmark");
  const help=embed?(zh?"支持视频、地图和设计稿。其他链接将保存为书签。":"Works with links to videos, maps, design files and more"):
    (zh?"从链接创建可视化书签。":"Create a visual bookmark from a link.");
  const title=compact?compact.title:embed?(zh?"嵌入":"Embed"):(zh?"书签":"Bookmark");
  const submitFile=(f?:File)=>{
    if(!upload||!f)return;
    if(f.size>10*1024*1024){toast.error(zh?"请选择不超过 10 MB 的文件。":"Choose a file up to 10 MB.");return}
    upload(f);close();
  };
  return createPortal(<div ref={panel} className="media-picker link-block-form surface-raised scrollbar-thin"
    role="dialog" aria-label={title} contentEditable={false} data-above={placement.above||undefined}
    style={{...placement.style,zIndex:Z.popover}}
    onMouseDown={e=>e.stopPropagation()}
    onPaste={e=>{e.stopPropagation();if(e.clipboardData.files[0]&&upload){e.preventDefault();submitFile(e.clipboardData.files[0]);}}}
    onDrop={event=>{
      event.preventDefault();event.stopPropagation();
      if(event.dataTransfer.files.length)submitFile(event.dataTransfer.files[0]);
      else onChange(event.dataTransfer.getData("text/uri-list")||event.dataTransfer.getData("text/plain"));
    }}
    onDragOver={event=>{event.preventDefault();event.stopPropagation();}}
    onKeyDown={event=>{
      event.stopPropagation();
      if(event.nativeEvent.isComposing||event.keyCode===229)return;
      if(event.key==="Escape"){
        event.preventDefault();close();
        // Cancel only the fresh slash insertion. Dismissing an edit, or
        // reopening a saved empty slot, must leave the original block intact.
        if (creating && !block.node.attrs.url) changeCard(block, "empty", "");
        if(!editor.isDestroyed)editor.view.focus();
      }else if(event.key==="Tab"){
        const controls=Array.from(event.currentTarget.querySelectorAll<HTMLElement>("input:not([hidden]),button:not(:disabled):not([tabindex='-1'])"));
        if(!controls.length)return;
        event.preventDefault();
        const idx=controls.indexOf(document.activeElement as HTMLElement);
        controls[(idx+(event.shiftKey?-1:1)+controls.length)%controls.length]?.focus();
      }
    }}>
    {upload&&<div className="media-picker-head">
      <div role="tablist" aria-label={title}>
        {[zh?"链接":"Link",zh?"上传":"Upload"].map((label,n)=>
          <button key={label} type="button" className="focus-ring" role="tab" tabIndex={Number(file)===n?0:-1}
            aria-selected={Number(file)===n} onClick={()=>setFile(n===1)}
            onKeyDown={e=>{
              if(["ArrowLeft","ArrowRight","Home","End"].includes(e.key)){
                e.preventDefault();setFile(e.key==="End"||(e.key!=="Home"&&!file));
              }
            }}>{label}</button>)}
      </div>
    </div>}
    <div role="tabpanel" aria-label={file?(zh?"上传":"Upload"):(zh?"链接":"Link")}>
      {file?<><input hidden type="file" ref={input}
        onChange={event=>{submitFile(event.target.files?.[0]);event.target.value="";}}/>
        <button type="button" className="focus-ring media-action" onClick={()=>input.current?.click()}>{zh?"选择文件":"Choose a file"}</button>
      </>:<form noValidate onSubmit={e=>{e.preventDefault();e.stopPropagation();if(value.trim())onSubmit();}}>
        <input ref={input} type="url" inputMode="url" autoComplete="off" spellCheck={false} maxLength={4096}
          className={embed?"latent-embed-field":"latent-bookmark-field"}
          aria-label={zh?"粘贴链接":"Paste link"} aria-invalid={!!error||undefined} placeholder={placeholder}
          value={value} onChange={event=>onChange(event.currentTarget.value)}
          onKeyDown={event=>{if(event.key==="Enter"&&(event.nativeEvent.isComposing||event.keyCode===229))event.preventDefault();}}/>
        <button type="submit" className="media-action focus-ring" disabled={!value.trim()}>{action}</button>
        {error?<p role="alert">{error}</p>:!compact&&<p>{help}</p>}
      </form>}
    </div>
  </div>,host??document.body);
}
