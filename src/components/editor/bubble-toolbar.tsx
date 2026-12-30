"use client";

import { isCompositionKey, keepOpenDuringComposition } from "./use-composed-input";

import { useWorkspacePages } from "@/components/workspace-pages";
import { childPageRow, pageRowToText } from "./page-row";
import { prepareTransform } from "./toggle-edit";
import { formatHeading } from "./block-format";
import {SkillRows,useEditorSkills} from "./skill-commands";
import { selectionType, TurnChoices, numberTargets, type TurnKind } from "./turn-choices";
import { applyBlockType } from "./turn-block";
import { ChevronRight, ArrowUpRight, SmilePlus, FileText } from "lucide-react";
import { useIsMac } from "@/lib/use-is-mac";
import { isSuggesting } from "./extensions/suggestions";
import { inlineEquation, moreSelectionActions, openSelectionMenu, suggestSelection } from "./selection-actions";
import { desktopLabel } from "@/lib/desktop-locale";
import {
  useCallback,
  useEffect,
  useRef,
  useReducer,
  useState
} from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import {
  Ban,
  Bold,
  CaseLower,
  CaseUpper,
  SlidersHorizontal,
  Code,
  RemoveFormatting,
  Italic,
  Link2,
  MessageSquare,
  MoreHorizontal,
  Radical,
  Sparkles,
  Strikethrough,
  Underline as UnderlineIcon
} from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import {
  EDIT_LINK_EVENT,
} from "@/lib/editor-events";
import { commentSelection } from "./comment-selection";
import { rememberPaint, readPaint } from "./repeat-paint";
import { canLinkSelection, linkSelection } from "./link-actions";
import { LinkTargets } from "./link-targets";
import { Tooltip } from "@/components/ui/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { type TagHue } from "@/lib/design-tokens";
import { hueEdge } from "@/lib/palette";
import { t } from "@/lib/i18n";
import {
  TEXT_TRANSFORMS,
  applyTextTransform,
  type TextTransformKind
} from "@/lib/text-transform";

type I18nKey = Parameters<typeof t>[1];

/* ---------------------------------------------------------------------------
   Colour + highlight swatches (token-driven)

   The editor's 9 Notion hues map one-to-one onto the design system tag palette,
   so a text colour is `var(--tag-<hue>-fg)` and a highlight is
   `var(--tag-<hue>-bg)`. No raw hex reaches the component, and both follow the
   light / dark / high-contrast tokens automatically.
   ------------------------------------------------------------------------- */

export type SwatchKind = "text" | "highlight";

/** The hues offered, in menu order (teal is reserved for tags). */
export const SWATCH_HUES: readonly TagHue[] = [
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
];

const HUE_LABELS: Record<string, I18nKey> = {
  gray: "colorGray",
  brown: "colorBrown",
  orange: "colorOrange",
  yellow: "colorYellow",
  green: "colorGreen",
  blue: "colorBlue",
  purple: "colorPurple",
  pink: "colorPink",
  red: "colorRed",
};

/** One swatch: `value === null` clears the mark. */
export type SwatchChoice = { value: string | null; labelKey: I18nKey; hue?: TagHue };

/** The CSS custom property a swatch applies for a hue. */
export function tagSwatchValue(kind: SwatchKind, hue: TagHue): string {
  return kind === "text" ? `var(--tag-${hue}-fg)` : `var(--tag-${hue}-bg)`;
}

/** The swatch grid for a kind: a "clear" cell then one per hue. */
export function swatchChoices(kind: SwatchKind): SwatchChoice[] {
  return [
    {
      value: null,
      labelKey: kind === "text" ? "colorDefault" : "colorNone",
    },
    ...SWATCH_HUES.map((hue) => ({
      hue,
      value: tagSwatchValue(kind, hue),
      labelKey: HUE_LABELS[hue] ?? "colorGray",
    })),
  ];
}

/**
 * Active-swatch detection. Mark attrs can be normalised by an editor round-trip
 * (whitespace, casing), so compare case-insensitively and treat
 * `null`/`undefined`/empty as the same "unset" value.
 */
export function isActiveSwatch(
  active: string | null | undefined,
  value: string | null,
): boolean {
  return (active ?? "").trim().toLowerCase() === (value ?? "").trim().toLowerCase();
}

/** Swatch button chrome: token colours, `.focus-ring`, active = accent ring. */
export function swatchButtonClass(active: boolean): string {
  return cn(
    "u-interactive focus-ring inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-control border border-border",
    active && "border-fg",
  );
}

/* ---------------------------------------------------------------------------
   Link popover state machine (pure)
   ------------------------------------------------------------------------- */

export type LinkPopoverState = {
  /** The link's visible text. */
  title: string;
  /** The raw URL as typed. */
  url: string;
  /** Open the link in a new tab (`target="_blank"`). */
  newTab: boolean;
};

export const LINK_POPOVER_INITIAL: LinkPopoverState = {
  title: "",
  url: "",
  newTab: false,
};

export type LinkPopoverAction =
  | { type: "open"; title?: string; url?: string; newTab?: boolean }
  | { type: "close" }
  | { type: "setTitle"; value: string }
  | { type: "setUrl"; value: string }
  | { type: "setNewTab"; value: boolean }
  | { type: "reset" };

/** Pure reducer behind the link popover. Opening primes from the live mark. */
export function nextLinkPopover(
  state: LinkPopoverState,
  action: LinkPopoverAction,
): LinkPopoverState {
  switch (action.type) {
    case "open":
      return {
        title: action.title ?? "",
        url: action.url ?? "",
        newTab: action.newTab ?? false,
      };
    case "close":
    case "reset":
      return LINK_POPOVER_INITIAL;
    case "setTitle":
      return { ...state, title: action.value };
    case "setUrl":
      return { ...state, url: action.value };
    case "setNewTab":
      return { ...state, newTab: action.value };
    default:
      return state;
  }
}

/**
 * Normalise a typed URL: keep a real scheme, an in-page anchor or a relative
 * path, otherwise assume `https://` (the old behaviour that made "example.com"
 * usable).
 */
export function normalizeLinkUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (
    /^(https?:|mailto:|tel:)/i.test(trimmed) ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("#")
  ) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

/** What the popover applies, or `null` when the URL is empty (unlink). */
export function linkPopoverTarget(
  state: LinkPopoverState,
): { href: string; target: "_blank" | null } | null {
  const href = normalizeLinkUrl(state.url);
  if (!href) return null;
  return { href, target: state.newTab ? "_blank" : null };
}

/* ---------------------------------------------------------------------------
   Toolbar button chrome (pure)
   ------------------------------------------------------------------------- */

/** Token-only chrome for the square, icon-only toolbar buttons. */
export function bubbleButtonClass({ active = false }: { active?: boolean } = {}): string {
  return cn(
    "u-interactive focus-ring inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-control",
    "text-muted hover:bg-surface-2 hover:text-fg disabled:cursor-not-allowed disabled:opacity-50",
    active ? "bg-surface-2 text-fg" : "bg-transparent",
  );
}

/* ---------------------------------------------------------------------------
   Bubble menu
   ------------------------------------------------------------------------- */

type PanelName = "skills" | "color" | "link" | "turn";

/* Case transforms offered as toolbar actions. `none` is the default and needs
   no button, so it is filtered out; labels/descriptions come from the shared
   catalog so the menu stays in sync with the transform engine. */
const TRANSFORM_ACTIONS = TEXT_TRANSFORMS.filter(
  (transform) => transform.kind !== "none",
);

/** Overflow trigger label (English literal awaiting a catalogue key). */
const OVERFLOW_LABEL = "More";

export function BubbleToolbar({
  locale = "en",
  editor,
  onWrite,
  onTurnPage,
  template = false,
  pageId,
  workspaceSlug,
  onPanelOpenChange,
}: {
  editor: Editor;
  onWrite?: () => void;
  template?: boolean;
  onTurnPage?:(destination?:string|null)=>void;
  pageId?:string;
  workspaceSlug?:string;
  onPanelOpenChange: (open: boolean) => void;
  locale?: string;
}) {
  const toolbar = useRef<HTMLDivElement>(null);
  // Mount the controls once. While dragging, the portal is detached and
  // inspecting the text styles at every intermediate range is unnecessary.
  // The show/position transactions refresh the final range before first paint.
  useEditorState({
    editor,
    selector: ({ editor, transactionNumber }) =>
      !editor || editor.state.selection.empty ? -1 : toolbar.current?.isConnected ? transactionNumber : 0,
  });
  // Keep the shortcut listener and BubbleMenu anchor ready on page load. The
  // controls only need to mount for the first selection. Retain them through
  // later selection changes so an open popover never loses its focus target.
  const pages = useWorkspacePages();
  const hasSelection = !editor.state.selection.empty;
  const [activated, setActivated] = useState(hasSelection);
  useEffect(() => {
    if (hasSelection && !activated) setActivated(true);
  }, [hasSelection, activated]);
  const [panel, setPanel] = useState<PanelName | null>(null);
  const skillMenu=useEditorSkills(editor,locale);
  const hoverTurn = useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const fromHover = useRef(false);
  const stopHover = () => clearTimeout(hoverTurn.current);
  useEffect(()=>stopHover,[]);
  const scheduleTurn = (enter:boolean) => {
    stopHover();
    if(enter && !panel){
      hoverTurn.current=setTimeout(()=>{
        if(editor.isDestroyed||editor.state.selection.empty||!toolbar.current?.isConnected)return;
        // Radix focuses its portal on mount. Keep the first blur inside
        // Tiptap's menu just as we do for a click, or it removes the anchor.
        const trigger=toolbar.current.querySelector<HTMLButtonElement>(".selection-type");
        if(!trigger || trigger.getAttribute("aria-expanded")==="true")return;
        trigger.focus({preventScroll:true});
        fromHover.current=true;
        setPanel("turn");
      },160);
    }else if(!enter && fromHover.current){
      hoverTurn.current=setTimeout(()=>{
        if(!fromHover.current)return;
        fromHover.current=false;
        if(!editor.isDestroyed && document.activeElement?.closest(".selection-turn,.selection-type"))editor.view.focus();
        setPanel(current=>current==="turn"?null:current);
      },140);
    }
  };
  const escape=useRef(false);
  const popupEvents={
    "data-selection-layer":"",
    onEscapeKeyDown:(event: KeyboardEvent)=>{
      if (!keepOpenDuringComposition(event)) escape.current=true;
    },
    onCloseAutoFocus:(event:Event)=>{
      event.preventDefault();
      if(!escape.current)return;
      escape.current=false;
      if(!editor.isDestroyed&&toolbar.current?.isConnected)editor.view.focus();
    }
  };
  useEffect(()=>{
    const outside=(event:Event)=>{
      if(editor.isDestroyed||!toolbar.current?.isConnected)return;
      const target=event.target;
      if(!(target instanceof Element)||toolbar.current.contains(target)||editor.view.dom.contains(target)||
        target.closest("[data-selection-layer]"))return;
      escape.current=false;
      editor.commands.setMeta("latent-format-selection","hide");
    };
    document.addEventListener("pointerdown",outside,true);
    document.addEventListener("focusin",outside,true);
    return ()=>{
      document.removeEventListener("pointerdown",outside,true);
      document.removeEventListener("focusin",outside,true);
    };
  },[editor]);
  const [link, dispatchLink] = useReducer(nextLinkPopover, LINK_POPOVER_INITIAL);

  // Current mark attributes drive the swatch "selected" ring and the link
  // button's title. Reading them during render is safe: the bubble menu only
  // mounts while a selection exists and re-renders on selection/mark changes.
  const activeTextColor =
    (editor.getAttributes("textStyle") as { color?: string }).color ?? null;
  const activeHighlightColor =
    (editor.getAttributes("highlight") as { color?: string }).color ?? null;
  const activeHref = (editor.getAttributes("link") as { href?: string }).href;

  const setPanelOpen = (name: PanelName, open: boolean) => {
    stopHover();
    fromHover.current=false;
    setPanel((previous) => (open ? name : previous === name ? null : previous));
  };

  // Keep the host (the bubble menu) open while any popover is showing.
  useEffect(() => {
    onPanelOpenChange(panel !== null);
  }, [panel, onPanelOpenChange]);

  // If the toolbar unmounts with a popover still "open", release the host.
  useEffect(() => () => onPanelOpenChange(false), [onPanelOpenChange]);

  const linkSource=useRef<Editor["state"]|null>(null);
  const linkButton=useRef<HTMLButtonElement>(null);
  const primeLink = useCallback(() => {
    const { from, to } = editor.state.selection;
    const attrs = editor.getAttributes("link");
    linkSource.current=editor.state;
    dispatchLink({
      type: "open",
      title: editor.state.doc.textBetween(from,to," "),
      url: attrs.href ?? "",
      newTab: attrs.target === "_blank",
    });
  },[editor]);

  useEffect(()=>{
    // An intercepted peek can dispose the previous editor before this
    // lazy toolbar's passive effect runs. Its view proxy has no DOM then.
    if (editor.isDestroyed) return;
    const root = editor.view.dom;
    let frame=0;
    const open=(event:Event)=>{
      if(editor.isDestroyed || !editor.isEditable || editor.view.composing || !canLinkSelection(editor.state))return;
      event.preventDefault();
      const snapshot=editor.state;
      // The native shortcut can arrive during the bubble's delay. Attach and
      // position the trigger first, then move focus inside the bubble before
      // Radix focuses its portal. Otherwise blur detaches the floating anchor.
      const box=editor.view.coordsAtPos(snapshot.selection.head);
      const scroll=editor.view.dom.closest("main,[data-row-id]")?.getBoundingClientRect();
      if(scroll && (box.top<scroll.top+44||box.bottom>scroll.bottom-8)){
        editor.view.dispatch(snapshot.tr.scrollIntoView());
      }
      openSelectionMenu(editor);
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>{
        if(editor.isDestroyed || !editor.isEditable || !linkButton.current?.isConnected ||
          editor.state.doc!==snapshot.doc || !editor.state.selection.eq(snapshot.selection))return;
        if(!root.contains(document.activeElement))return;
        linkButton.current.focus({preventScroll:true});
        primeLink();
        setPanel("link");
      });
    };
    root.addEventListener(EDIT_LINK_EVENT,open);
    return ()=>{
      cancelAnimationFrame(frame);
      root.removeEventListener(EDIT_LINK_EVENT,open);
    };
  },[editor,primeLink]);

  const applyTextColor = (value: string | null) => {
    rememberPaint("text",value);
    if (value) editor.chain().focus().setColor(value).run();
    else editor.chain().focus().unsetColor().run();
    setPanel(null);
  };

  const applyHighlight = (value: string | null) => {
    rememberPaint("highlight",value);
    if (value) editor.chain().focus().setHighlight({ color: value }).run();
    else editor.chain().focus().unsetHighlight().run();
    setPanel(null);
  };

  // Replace the selected range with its transformed casing. The engine is
  // pure, so the text keeps every character and only its display form changes.
  const applyTransform = (kind: TextTransformKind) => {
    const { from, to } = editor.state.selection;
    if (from === to) {
      toast.error(t(locale, "selectTextFirst"));
      return;
    }
    const text = editor.state.doc.textBetween(from, to, "\n");
    const transformed = applyTextTransform(kind, text);
    if (transformed === text) return;
    // Insert a text node rather than a raw string: tiptap parses strings as
    // HTML, which would mangle selections containing `<` or `&`.
    editor
      .chain()
      .focus()
      .insertContentAt({ from, to }, { type: "text", text: transformed })
      .run();
  };

  const applyLink = (url = link.url) => {
    const source=linkSource.current;
    if(!source || source.doc!==editor.state.doc || !source.selection.eq(editor.state.selection)){
      toast.error(desktopLabel(locale,"Select the text again."));
      setPanel(null);
      return;
    }
    const target=linkPopoverTarget({...link,url});
    if (!target) {
      if(activeHref) editor.chain().focus().unsetLink().run();
    } else {
      const next=linkSelection(editor.state,target.href,link.newTab,link.title);
      if(!next){toast.error(desktopLabel(locale,"Check the link and selected text."));return;}
      editor.view.dispatch(next);
      editor.view.focus();
    }
    setPanel(null);
  };

  const mac = useIsMac();
  if (!activated && !hasSelection) return null;

  const { $from, $to } = editor.state.selection;
  const child = pageId && $from.sameParent($to) ? childPageRow($from.parent, pages, pageId) : null;
  const current = child
    ? { key: "page" as const, label: desktopLabel(locale, "Page"), icon: FileText }
    : selectionType(editor,locale);
  const turn=(key:TurnKind)=>{
    if (child && key === "paragraph") {
      const tr = pageRowToText(editor.state, $from.before(), child, workspaceSlug);
      if (tr && editor.isEditable) {
        editor.view.dispatch(tr);
        editor.view.focus();
      }
      return;
    }
    const digit=numberTargets[key];
    if(digit!==undefined)applyBlockType(editor,digit);
    else if (key==="h4") editor.chain().focus().command(prepareTransform).command(formatHeading(4)).run();
    else if (key==="quote") editor.chain().focus().command(prepareTransform).toggleBlockquote().run();
    else if (key==="callout") editor.chain().focus().command(prepareTransform).toggleWrap("callout",{emoji:"💡"}).run();
  };
  const colorSwatches = swatchChoices("text");
  const highlightSwatches = swatchChoices("highlight");


  const zh = locale.startsWith("zh");
  const skillLabel = desktopLabel(locale,"Skills");
  const commands = skillMenu.commands;
  const featured = [
    ...commands.filter(entry => entry.skillPageId),
    ...commands.filter(entry => entry.readOnly),
    ...commands.filter(entry => !entry.skillPageId && !entry.readOnly),
  ].slice(0, 2);
  const tip = (name: string, key?:string) =>
    key ? <span className="selection-tip">{name}<kbd>{mac ? key : key.replace(/⌘/g,"Ctrl+").replace(/⌥/g,"Alt+").replace(/⇧/g,"Shift+")}</kbd></span> : name;
  const writeComment = zh ? "写评论" : "Write a comment";
  const recent = panel==="color"?readPaint():null;
  const recentKind=recent?.kind==="text"?"text":"highlight";
  const recentChoice=recent?.hue ? swatchChoices(recentKind).find(s=>s.value===tagSwatchValue(recentKind,recent.hue!)):undefined;
  const reactLabel = zh ? "用表情回应选中内容" : "React to selected text";
  const editLabel = zh ? "用 AI 编辑" : "Edit with AI";
  const suggesting = isSuggesting(editor.state);
  const suggestLabel = suggesting ? (zh ? "退出建议模式" : "Stop suggesting") : desktopLabel(locale, "Suggest edits");
  const normalLabel = current.label;

  return (
    <div
      data-bubble-toolbar
      data-suggesting={suggesting || undefined}
      ref={toolbar}
      onPointerDownCapture={event=>{
        const trigger=event.target instanceof Element?event.target.closest<HTMLButtonElement>('button[aria-haspopup="menu"]'):null;
        if(event.button===0&&!event.ctrlKey&&trigger&&event.currentTarget.contains(trigger))trigger.focus({preventScroll:true});
      }}
      onKeyDown={event=>{
        if(!event.currentTarget.contains(event.target as Node) || panel || event.defaultPrevented) return;
        if(event.key==="Escape") {
          event.preventDefault();
          editor.view.focus();
          editor.commands.setMeta("latent-format-selection","hide");
        }
      }}
      className="selection-toolbar"
      role="group" aria-label={desktopLabel(locale, "Format selection")}
    >
      <div className="surface-raised selection-surface scrollbar-thin">
        {!suggesting && <DropdownMenu modal={false} open={panel === "turn"} onOpenChange={open => setPanelOpen("turn", open)}>
          <DropdownMenuTrigger asChild>
            <button type="button" className="selection-type selection-label focus-ring" aria-label={t(locale, "turnInto")}
              onPointerEnter={event=>{if(event.pointerType==="mouse")scheduleTurn(true)}}
              onPointerLeave={()=>scheduleTurn(false)}
              onPointerDown={event=>{stopHover();if(fromHover.current&&panel==="turn"){event.preventDefault();fromHover.current=false}}}>
              <current.icon aria-hidden/><span>{normalLabel}</span>
              <ChevronRight className="selection-arrow" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="right" sideOffset={0} collisionPadding={10} {...popupEvents}
            onPointerEnter={stopHover} onPointerLeave={()=>scheduleTurn(false)}
            className="selection-turn scrollbar-thin">
            <TurnChoices editor={editor} locale={locale} pageId={pageId}
              current={current.key} convert={turn} create={onTurnPage}/>
            <DropdownMenuSeparator />
            {TRANSFORM_ACTIONS.map((transform) => (
              <DropdownMenuItem key={transform.kind} onSelect={() => applyTransform(transform.kind)}>
                {transform.kind === "uppercase" ? <CaseUpper className="size-4"/> : <CaseLower className="size-4"/>}
                {desktopLabel(locale, transform.label)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>}
        <div className="selection-controls">
          <Popover open={panel === "color"} onOpenChange={open => setPanelOpen("color", open)}>
            <Tooltip label={tip(t(locale,"textColor"),"⌘⇧H")} side="top">
              <PopoverTrigger asChild>
                <button type="button" aria-label={t(locale, "textColor")} aria-pressed={panel==="color"}
                  onMouseDown={event => event.preventDefault()} className={bubbleButtonClass({active: panel==="color"})}>
                  <span className="selection-color-letter" style={{ color:activeTextColor ?? undefined, backgroundColor:activeHighlightColor ?? undefined }}>A</span>
                </button>
              </PopoverTrigger>
            </Tooltip>
            <PopoverContent {...popupEvents} align="start" sideOffset={5} collisionPadding={10}
              className="selection-colors" onOpenAutoFocus={event=>event.preventDefault()}>
              {recentChoice && <section>
                <h3>{desktopLabel(locale,"Recently used")}</h3>
                <div>
                  <SwatchButton kind={recentKind} choice={recentChoice} locale={locale} active={false}
                    onPick={recentKind==="text"?applyTextColor:applyHighlight} textPreview/>
                </div>
              </section>}
              {(["text","highlight"] as const).map(kind=>{
                const ink = kind === "text";
                const title = ink ? t(locale,"textColor") : zh?"背景颜色":"Background color";
                return <section key={kind} role="group" aria-label={title}>
                  <h3>{title}</h3>
                  <div>{(ink ? colorSwatches : highlightSwatches).map(choice=>
                    <SwatchButton key={choice.labelKey} kind={kind} choice={choice} locale={locale}
                      active={isActiveSwatch(ink ? activeTextColor : activeHighlightColor,choice.value)}
                      onPick={ink ? applyTextColor : applyHighlight} textPreview />)}</div>
                </section>;
              })}
            </PopoverContent>
          </Popover>
          <BubbleButton label={t(locale,"bold")} tooltip={tip(t(locale,"bold"),"⌘B")} active={editor.isActive("bold")} onClick={()=>editor.chain().focus().toggleBold().run()}>
            <Bold />
          </BubbleButton>
          <BubbleButton label={t(locale,"italic")} tooltip={tip(t(locale,"italic"),"⌘I")} active={editor.isActive("italic")} onClick={()=>editor.chain().focus().toggleItalic().run()}>
            <Italic />
          </BubbleButton>
          <BubbleButton label={t(locale,"underline")} tooltip={tip(t(locale,"underline"),"⌘U")} active={editor.isActive("underline")} onClick={()=>editor.chain().focus().toggleUnderline().run()}>
            <UnderlineIcon />
          </BubbleButton>
          <BubbleButton disabled={suggesting} label={t(locale,"clearFormatting")} tooltip={tip(t(locale,"clearFormatting"),"⌘⌥\\")} onClick={()=>editor.chain().focus().clearFormatting().run()}>
            <RemoveFormatting />
          </BubbleButton>
                <Popover
        open={panel === "link"}
        onOpenChange={(open) => {
          if (open) primeLink();
          setPanelOpen("link", open);
        }}
      >
        <Tooltip side="top"
          label={
            activeHref ? `${t(locale, "link")}: ${activeHref}` : tip(t(locale, "link"),"⌘K")
          }
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              ref={linkButton}
              aria-label={t(locale, "link")}
              aria-pressed={editor.isActive("link")}
              onMouseDown={(event) => event.preventDefault()}
              className={bubbleButtonClass({ active: editor.isActive("link") })}
            >
              <Link2 className="h-4 w-4" />
            </button>
          </PopoverTrigger>
        </Tooltip>
        <PopoverContent {...popupEvents} align="center" side="top" className="selection-link-editor"
          onOpenAutoFocus={event=>{
            event.preventDefault();
            const field=(event.target as HTMLElement)?.querySelector<HTMLInputElement>('[role="combobox"]');
            field?.focus({preventScroll:true});
            if(field)field.setSelectionRange(0,field.value.length);
          }}>
          <LinkTargets url={link.url} locale={locale} workspaceSlug={workspaceSlug} pageId={pageId}
            setUrl={value=>dispatchLink({type:"setUrl",value})} apply={applyLink} />
          <div className="link-settings">
            <label><span>{desktopLabel(locale,"Display text")}</span>
              <input type="text" aria-label={t(locale,"link")} value={link.title}
                onChange={event=>dispatchLink({type:"setTitle",value:event.target.value})}
                onKeyDown={event=>{if(event.key==="Enter"&&!isCompositionKey(event.nativeEvent)){
                  event.preventDefault();
                  applyLink();
                }}} />
            </label>
            <label><span>{t(locale,"openInNewTab")}</span>
              <input type="checkbox" checked={link.newTab}
                onChange={event=>dispatchLink({type:"setNewTab",value:event.target.checked})} />
            </label>
          </div>
          <footer>
            {activeHref && <button type="button" className="focus-ring" onClick={()=>applyLink("")}>{t(locale,"remove")}</button>}
            <button type="button" className="focus-ring" disabled={!link.url.trim()} onClick={()=>applyLink()}>
              {t(locale,"apply")}
            </button>
          </footer>
        </PopoverContent>
      </Popover>


          <BubbleButton label={t(locale,"strikethrough")} tooltip={tip(t(locale,"strikethrough"),"⌘⇧X")} active={editor.isActive("strike")} onClick={()=>editor.chain().focus().toggleStrike().run()}>
            <Strikethrough/>
          </BubbleButton>
          <BubbleButton label={t(locale,"code")} tooltip={tip(t(locale,"code"),"⌘E")} active={editor.isActive("code")} onClick={()=>editor.chain().focus().toggleCode().run()}>
            <Code />
          </BubbleButton>
          <BubbleButton disabled={suggesting} label={t(locale,"inlineEquation")} tooltip={tip(t(locale,"inlineEquation"),"⌘⇧E")} onClick={()=>inlineEquation(editor.view)}>
            <Radical />
          </BubbleButton>
          <Tooltip label={desktopLabel(locale, OVERFLOW_LABEL)} side="top">
            <button type="button" aria-label={desktopLabel(locale, OVERFLOW_LABEL)}
              onMouseDown={event => event.preventDefault()} className={bubbleButtonClass()}
              onClick={event => moreSelectionActions(editor.view,event.currentTarget)}>
              <MoreHorizontal />
            </button>
          </Tooltip>
        </div>
        {!template && <div className="selection-discuss">
          <Tooltip label={tip(writeComment,"⌘⇧M")} side="left">
            <button type="button" className="selection-label focus-ring" aria-label={t(locale,"comment")}
              onMouseDown={event=>event.preventDefault()} onClick={()=>commentSelection(editor.view,pageId)}>
              <MessageSquare/><span>{t(locale,"comment")}</span><span className="sr-only">{writeComment}</span>
            </button>
          </Tooltip>
          <BubbleButton label={reactLabel} onClick={()=>commentSelection(editor.view,pageId,true)}>
            <SmilePlus/>
          </BubbleButton>
          {editor.isEditable && <BubbleButton active={suggesting} label={suggestLabel} tooltip={tip(suggestLabel,"⌘⇧⌥X")} onClick={()=>suggestSelection(editor)}>
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M13 3H3a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h2v4l4-4h7a1 1 0 0 0 1-1V8M9 10l9-9"/>
            </svg>
          </BubbleButton>}
        </div>}
        {onWrite && !suggesting && <>
          {commands.length > 0 && <div className="selection-skills">
            <DropdownMenu modal={false} open={panel==="skills"} onOpenChange={open=>setPanelOpen("skills",open)}>
              <DropdownMenuTrigger asChild>
                <button type="button" className="selection-label selection-skill-title focus-ring" aria-label={skillLabel}>
                  <span>{skillLabel}</span>
                  <SlidersHorizontal className="selection-arrow"/>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="right" align="start" collisionPadding={10} {...popupEvents} className="w-60 max-h-80 overflow-auto scrollbar-thin">
                <SkillRows commands={commands} choose={entry=>skillMenu.apply(entry)}/>
              </DropdownMenuContent>
            </DropdownMenu>
            {featured.map(entry=>
              <button key={entry.id} type="button" className="selection-label selection-skill focus-ring" title={entry.hint}
                onMouseDown={event=>event.preventDefault()} onClick={()=>skillMenu.apply(entry)}>
                <span>{entry.label}</span><ArrowUpRight aria-hidden />
              </button>)}
          </div>}
          <button type="button" className="selection-label selection-edit focus-ring" aria-label={editLabel}
            onMouseDown={event=>event.preventDefault()} onClick={onWrite}>
            <Sparkles/><span>{editLabel}</span>
          </button>
        </>}
      </div>
    </div>
  );
}

/**
 * One swatch cell. Exported so the description toolbar's colour panel is the same
 * control as the page editor's, down to the clear cell and its label.
 */
export function SwatchButton({
  kind,
  choice,
  active,
  locale,
  onPick,
  textPreview = false,
}: {
  kind: SwatchKind;
  choice: SwatchChoice;
  active: boolean;
  locale: string;
  onPick: (value: string | null) => void;
  textPreview?: boolean;
}) {
  const label = t(locale, choice.labelKey);
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      data-active={active ? "true" : undefined}
      data-swatch={kind}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onPick(choice.value)}
      className={swatchButtonClass(active)}
      style={choice.value ? {
        ...(textPreview && kind === "text" ? {color: choice.value} : {background: choice.value}),
        borderColor: textPreview && choice.hue && !active ? hueEdge(choice.hue) : undefined,
      } : undefined}
    >
      {textPreview ? (kind==="text" ? "A" : null) : choice.value ? null : (
        <Ban className="h-3.5 w-3.5 text-muted" aria-hidden />
      )}
    </button>
  );
}

function BubbleButton({
  label,
  tooltip,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  tooltip?: React.ReactNode;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip label={tooltip ?? label} side="top">
      <button
        type="button"
        aria-label={label}
        aria-pressed={active}
        disabled={disabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onClick}
        className={bubbleButtonClass({ active })}
      >
        {children}
      </button>
    </Tooltip>
  );
}
