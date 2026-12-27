"use client";

import {desktopLabel} from "@/lib/desktop-locale";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {useTheme} from "next-themes";
import {
  BookOpen, ChevronRight, CircleHelp, CircleSmall, Ellipsis, FileAudio2,
  Grid2X2, HardDrive, Home, Info, Keyboard, Languages, LayoutTemplate, Library,
  Monitor, Moon, PackageOpen, Repeat2, Search, Settings, ShieldCheck, SquareCheck,
  Sun, Trash2, ScrollText, Compass,
} from "lucide-react";
import {LOCALES, t} from "@/lib/i18n";
import {setLocaleAction} from "@/server/actions/preferences";
import {toast} from "sonner";
import {safeAction} from "@/lib/actions-client";
import {Kbd} from "@/components/ui/kbd";
import {useIsMac} from "@/lib/use-is-mac";
import {formatShortcut} from "@/lib/keyboard-shortcuts";
import {shellWindowEvent,type ShellMenuEvent} from "@/lib/shell-events";
import {appVersion,isDesktop} from "@/lib/runtime-mode";
import {quickLinksFor,type QuickLinkInput} from "./home-links";
import {useCustomAgents} from "../custom-agents-context";
import {Popover,PopoverAnchor,PopoverContent} from "@/components/ui/popover";
import {lazyClient} from "@/components/ui/lazy-client";
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const WorkspaceGuide=lazyClient(()=>import("./workspace-guide").then(m=>m.WorkspaceGuide));
const SidebarTrash=lazyClient(()=>import("./sidebar-trash").then(m=>m.SidebarTrash));
const stories=[["blocks","Custom blocks"],["meetings","Meeting notes"],["agents","Custom agents"]] as const;
type Topic="guide"|"updates"|(typeof stories)[number][0];
type SidebarFooterProps = QuickLinkInput & {
  onSetup?: () => void;
  tree:import("@/server/queries").PageTreeNode[];
  workspace:QuickLinkInput["workspace"]&{id:string};
  onOpenQuickFind: () => void;
  onOpenPalette: () => void;
  quickFindHint: string;
  startTransition: (callback: () => void) => void;
};

export function SidebarFooter(props: SidebarFooterProps) {
  const isMac=useIsMac();
  const help=useRef<HTMLButtonElement>(null);
  const grid=useRef<HTMLButtonElement>(null);
  const [guide,showGuide]=useState<Topic>();
  useEffect(()=>{
    const open=()=>{ if (!document.querySelector("[data-local-guide]")) showGuide("guide"); };
    const updates=()=>{ if (!document.querySelector("[data-local-guide]")) showGuide("updates"); };
    window.addEventListener(shellWindowEvent("guide"),open);
    window.addEventListener(shellWindowEvent("updates"),updates);
    return ()=>{
      window.removeEventListener(shellWindowEvent("guide"),open);
      window.removeEventListener(shellWindowEvent("updates"),updates);
    };
  },[]);
  const [trash,showTrash]=useState(false);
  const trashEscape=useRef<()=>boolean>(null);
  const [helpOpen,setHelp]=useState(false);
  const nextDialog=useRef<(()=>void)|null>(null);
  const openAfterMenu=(open:()=>void)=>()=>{nextDialog.current=open};
  const shell=(id:ShellMenuEvent)=>openAfterMenu(()=>window.dispatchEvent(new Event(shellWindowEvent(id))));
  const {locale,workspace,onOpenQuickFind,quickFindHint,startTransition,onOpenPalette}=props;
  const router=useRouter();
  const {theme,setTheme}=useTheme();
  const {schedule}=useCustomAgents();
  const base="/w/"+workspace.slug;
  const label=(key:string)=>desktopLabel(locale,key);
  const member=workspace.role!=="GUEST";
  const setLanguage=(code:string)=>startTransition(async()=>{
    const result=await safeAction(()=>setLocaleAction(code));
    if(!result.ok)toast.error(result.error);
    else router.refresh();
  });
  const otherLinks=quickLinksFor(props).filter(item=>!item.href.endsWith("/inbox")&&!item.href.endsWith("/library"));
  function closeMenu(event:Event,button:HTMLButtonElement|null){
    const open=nextDialog.current;
    if(!open)return;
    nextDialog.current=null;
    event.preventDefault();
    button?.focus({preventScroll:true});
    open();
  }
  return <>
    <DropdownMenu open={helpOpen} onOpenChange={setHelp}>
      <DropdownMenuTrigger asChild id="sidebar-help">
        <button ref={help} type="button" aria-label={t(locale,"help")} title={label("Help and preferences")} className="shell-icon focus-ring"><CircleHelp/></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent aria-labelledby="sidebar-help" side="top" sideOffset={2} align="start"
        className="footer-popup help-popup" onCloseAutoFocus={event=>closeMenu(event,help.current)}>
        <DropdownMenuItem onSelect={shell("diagnostics")}><ShieldCheck/>{label("Workspace diagnostics")}</DropdownMenuItem>
        {props.onSetup && (
          <DropdownMenuItem onSelect={openAfterMenu(props.onSetup)}>
            <Compass/>{locale.startsWith("zh") ? "新手引导" : "Setup and tour"}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={openAfterMenu(()=>showGuide("guide"))}><BookOpen/>{props.onSetup ? (locale.startsWith("zh") ? "使用说明" : "Help articles") : label("Getting started")}</DropdownMenuItem>
        <DropdownMenuItem onSelect={shell("shortcuts")}><Keyboard/>{t(locale,"keyboardShortcuts")}<Kbd className="ms-auto">{formatShortcut("help-shortcuts",{isMac})}</Kbd></DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger><Ellipsis/>{label("More")}<ChevronRight className="menu-arrow"/></DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="footer-popup footer-sub" sideOffset={-2} collisionPadding={10}>
            <DropdownMenuItem onSelect={openAfterMenu(onOpenQuickFind)}><Search/>{t(locale,"quickFind")}<Kbd className="ms-auto">{quickFindHint}</Kbd></DropdownMenuItem>
            <DropdownMenuItem onSelect={openAfterMenu(onOpenPalette)}><Keyboard/>{t(locale,"commandPaletteAria")}<Kbd className="ms-auto">{formatShortcut("command-palette",{isMac})}</Kbd></DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger><Monitor/>{label("Appearance")}<ChevronRight className="menu-arrow"/></DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="footer-popup footer-sub-choice">
                {([["light","Light",Sun],["dark","Dark",Moon],["system","System",Monitor]] as const).map(([value,name,Icon])=>
                  <DropdownMenuCheckboxItem key={value} checked={theme===value} onCheckedChange={()=>setTheme(value)}>
                    <Icon/>{label(name)}
                  </DropdownMenuCheckboxItem>)}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger><Languages/>{t(locale,"language")}<ChevronRight className="menu-arrow"/></DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="footer-popup footer-sub-choice">
                {LOCALES.map(option=><DropdownMenuCheckboxItem key={option.code} checked={locale===option.code} onCheckedChange={()=>setLanguage(option.code)}>{option.label}</DropdownMenuCheckboxItem>)}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger><Home/>{label("Go to")}<ChevronRight className="menu-arrow"/></DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="footer-popup footer-sub-choice">
                <DropdownMenuItem asChild><Link href={base}><Home/>{t(locale,"home")}</Link></DropdownMenuItem>
                {otherLinks.map(({href,icon:Icon,label,count})=>
                  <DropdownMenuItem key={href} asChild><Link href={href}><Icon/>{label}{!!count&&<small className="ms-auto">{count}</small>}</Link></DropdownMenuItem>)}
                {member&&<DropdownMenuItem asChild><Link href={base+"/roadmap"}><CircleSmall/>{label("Roadmap")}</Link></DropdownMenuItem>}
                <DropdownMenuItem asChild><Link href={base+"/settings"}><Settings/>{t(locale,"settings")}</Link></DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            {helpOpen&&isDesktop()&&member&&<DropdownMenuItem onSelect={shell("backup")}><HardDrive/>{label("Back up now")}</DropdownMenuItem>}
            <DropdownMenuItem onSelect={shell("about")}><Info/>{label("About Jarvis")}</DropdownMenuItem>
            <DropdownMenuSeparator/>
            <p className="footer-version">Jarvis {helpOpen?appVersion():""}</p>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator/>
        <p className="footer-heading">{label("What’s new?")}</p>
        {stories.map(([id,title], index)=><DropdownMenuItem className="help-story" data-last={index === stories.length - 1 || undefined} key={id} onSelect={openAfterMenu(()=>showGuide(id))}>
          <span aria-hidden/><span className="truncate">{label(title)}</span>
        </DropdownMenuItem>)}
        <DropdownMenuItem className="all-updates" onSelect={openAfterMenu(()=>showGuide("updates"))}>
          <PackageOpen/>{label("View all updates")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {guide&&<WorkspaceGuide locale={locale} base={base} initial={guide} close={()=>showGuide(undefined)} member={member} canSchedule={!!schedule}/>}
    <Popover open={trash} onOpenChange={showTrash}>
      <DropdownMenu>
        <PopoverAnchor asChild>
          <DropdownMenuTrigger asChild id="sidebar-more">
            <button ref={grid} type="button" className="focus-ring shell-icon" aria-label={label("Library, Trash, more…")} title={label("Library, Trash, more…")}><Grid2X2/></button>
          </DropdownMenuTrigger>
        </PopoverAnchor>
        <DropdownMenuContent aria-labelledby="sidebar-more" side="top" align="start" sideOffset={2} className="footer-popup grid-popup" onCloseAutoFocus={event=>closeMenu(event,grid.current)}>
          <DropdownMenuItem asChild><Link href={base+"/library"}><Library/>{t(locale,"library")}</Link></DropdownMenuItem>
          {member&&<>
            <DropdownMenuItem asChild><Link href={base+"/meetings"}><FileAudio2/>{label("Notetaker")}</Link></DropdownMenuItem>
            {schedule&&<DropdownMenuItem asChild><Link href={base+"/library?tab=skills"}><ScrollText/>{label("Skills")}</Link></DropdownMenuItem>}
            {schedule&&<DropdownMenuItem asChild><Link href={base+"/library?tab=routines"}><Repeat2/>{label("Routines")}</Link></DropdownMenuItem>}
            <DropdownMenuItem asChild><Link href={base+"/tasks"}><SquareCheck/>{label("My tasks")}</Link></DropdownMenuItem>
            <DropdownMenuItem asChild><Link href={base+"/templates"}><LayoutTemplate/>{t(locale,"templates")}</Link></DropdownMenuItem>
          </>}
          <DropdownMenuItem onFocus={()=>void SidebarTrash.preload()} onPointerEnter={()=>void SidebarTrash.preload()} onSelect={openAfterMenu(()=>showTrash(true))}><Trash2/>{t(locale,"trash")}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <PopoverContent className="footer-trash" onEscapeKeyDown={event=>{
          if(event.isComposing||event.keyCode===229||trashEscape.current?.())event.preventDefault();
        }} side="top" sideOffset={2} align="start" aria-label={t(locale,"trash")}
        onCloseAutoFocus={event=>{event.preventDefault();grid.current?.focus({preventScroll:true})}}>
        <SidebarTrash escapeRef={trashEscape} tree={props.tree} workspaceId={workspace.id} base={base} locale={locale} close={()=>showTrash(false)}/>
      </PopoverContent>
    </Popover>
  </>;
}
