"use client";
import { useRef,useState } from "react";
import { useRouter } from "next/navigation";
import { Camera } from "lucide-react";
import { toast } from "sonner";
import { safeAction } from "@/lib/actions-client";
import { t } from "@/lib/i18n";
import { setLocalDisplayName,setLocalPortrait } from "@/server/actions/preferences";
import { Avatar } from "./ui/avatar";

// Downsample on the device so even a large camera image fits in one action.
// No original file data, EXIF or path needs to be retained in the workspace.
async function portrait(file:File){
  if(!/^(image\/(png|jpeg|webp|avif|gif))$/i.test(file.type)||file.size>12*1024*1024)
    throw new Error("unsupported");
  const image=new Image();
  const url=URL.createObjectURL(file);
  try{
    image.src=url;
    await image.decode();
    const canvas=document.createElement("canvas");
    canvas.width=canvas.height=256;
    const context=canvas.getContext("2d");
    if(!context||!image.naturalWidth||!image.naturalHeight)throw new Error("invalid");
    const side=Math.min(image.naturalWidth,image.naturalHeight);
    context.drawImage(image,(image.naturalWidth-side)/2,(image.naturalHeight-side)/2,side,side,0,0,256,256);
    const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/png"));
    if(!blob)throw new Error("invalid");
    const form=new FormData();
    form.set("portrait",blob,"portrait.png");
    return form;
  }finally{URL.revokeObjectURL(url)}
}

export function LocalProfile({locale,name,avatarUrl}:{locale:string;name:string;avatarUrl:string|null}){
  const zh=locale.startsWith("zh");
  const router=useRouter();
  const file=useRef<HTMLInputElement>(null);
  const [value,edit]=useState<string>();
  const [picture,setPicture]=useState<string|null>();
  const [problem,error]=useState("");
  const [saving,pending]=useState(false);
  const [uploading,busy]=useState(false);
  const shown=picture===undefined?avatarUrl:picture;
  const [previous,setPrevious]=useState<string>();
  const current=previous??name;
  const submit=async()=>{
    if(saving||value===undefined)return;
    const next=value.trim();
    if(!next){error(zh?"请输入显示名称。":"Enter a preferred name.");return}
    if(next===current){edit(undefined);error("");return}
    pending(true);
    const result=await safeAction(()=>setLocalDisplayName(next,current),{locale,retries:0});
    pending(false);
    if(!result.ok||"error" in result.value){
      if(result.ok&&"error" in result.value&&result.value.error==="stale"){
        error(zh?"名称已在其他窗口更新，请重新检查。":"The name changed in another window. Review it and try again.");
        setPrevious(undefined);router.refresh();
      }else error(t(locale,"saveFailed"));
      return;
    }
    setPrevious(next);
    edit(undefined);
    error("");
    router.refresh();
  };
  const change=async(selected:File|null)=>{
    if(uploading)return;
    busy(true);
    try{
      const form=selected?await portrait(selected):null;
      const outcome=await safeAction(()=>setLocalPortrait(form),{locale,retries:0});
      if(!outcome.ok||"error" in outcome.value){
        toast.error(t(locale,"saveFailed"));router.refresh();return;
      }
      setPicture(outcome.value.avatarUrl);
      router.refresh();
    }catch{toast.error(zh?"请选择不超过 12 MB 的图片。":"Choose a supported image up to 12 MB.")}
    finally{busy(false)}
  };
  const choose=shown?(zh?"更改头像":"Change photo"):(zh?"添加头像":"Add photo");
  return <div className="settings-page local-profile">
    <header className="settings-intro">
      <h1>{zh?"账户":"Account"}</h1>
      <p>{zh?"管理这台电脑上的个人资料":"Manage your local profile on this computer"}</p>
    </header>
    <section className="settings-section">
      <h2>{zh?"个人资料":"Profile"}</h2>
      <div className="local-profile-fields">
        <button type="button" className="local-profile-photo focus-ring" title={choose} aria-label={choose}
          disabled={uploading} onClick={()=>file.current?.click()} data-setting="portrait">
          <Avatar user={{id:"local",name:current,avatarUrl:shown}} size={60} alt=""/>
          <span aria-hidden><Camera size={20}/></span>
        </button>
        <label data-setting="displayname">{zh?"显示名称":"Preferred name"}
          <input value={value??current} maxLength={80} disabled={saving} onBlur={()=>void submit()}
            onChange={e=>{edit(e.target.value);error("")}} onKeyDown={e=>{
              if(e.nativeEvent.isComposing)return;
              if(e.key==="Enter"){e.preventDefault();e.currentTarget.blur()}
              if(e.key==="Escape"&&value!==undefined){
                e.preventDefault();e.stopPropagation();edit(undefined);error("");
              }
            }}/>
        </label>
      </div>
      <input type="file" hidden ref={file} accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
        onChange={e=>{const selected=e.target.files?.[0];e.target.value="";if(selected)void change(selected)}}/>
      <div className="local-photo-links">
        <button type="button" className="focus-ring" disabled={uploading} onClick={()=>file.current?.click()}>
          {uploading?(zh?"正在保存…":"Saving…"):choose}
        </button>
        {shown&&<button type="button" className="focus-ring" disabled={uploading} onClick={()=>void change(null)}>
          {zh?"移除头像":"Remove photo"}
        </button>}
      </div>
      {problem&&<p role="alert" className="text-danger">{problem}</p>}
    </section>
  </div>;
}
