"use client";

import { keepOpenDuringComposition } from "../use-composed-input";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { CodeBlock as BaseCodeBlock, type CodeBlockOptions as BaseCodeOptions } from "@tiptap/extension-code-block";
import { Check, ChevronDown, Copy, CornerDownLeft, Eye, MoreHorizontal, SquareCode } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { CODE_LANGUAGES, codeLanguageLabel, rememberCodeLanguage } from "@/lib/code-languages";
import { formatCaption, normalizeLanguage, numberLines, validateCaption } from "@/lib/code-block";
import { t } from "@/lib/i18n";
import { OPEN_BLOCK_MENU } from "@/lib/editor-events";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CodeLanguageMenu } from "../code-language-menu";
import { codeFencePlugin, codeReturn, immediateCodeFence, indentCode } from "../code-edit";
import { CODE_CAPTION_EVENT, editCodeCaption } from "../code-caption";
import { Button } from "@/components/ui/button";
import { filterOptions, type SelectOption } from "@/components/ui/select";
import { Tooltip } from "@/components/ui/tooltip";
import { MermaidDiagram } from "@/components/diagrams/mermaid-diagram";
import { isMermaidBlock } from "@/lib/diagrams/mermaid-policy";
import { PlantUmlDiagram } from "@/components/diagrams/plantuml-diagram";
import { isPlantUmlLanguage } from "@/lib/diagrams/plantuml-policy";

// The grammar collection is larger than the entire code editor toolbar.
// Load it once per application, installing decorations only in editors that
// actually mount a code block. Plain code is editable while the chunk loads.
const loading = new WeakSet<NodeViewProps["editor"]>();
function loadSyntax(editor: NodeViewProps["editor"]) {
  if (loading.has(editor)) return;
  loading.add(editor);
  void import("./code-highlighting").then(({ codeHighlighting, highlightKey }) => {
    if (!editor.isDestroyed && !highlightKey.get(editor.state)) {
      editor.registerPlugin(codeHighlighting());
    }
  }).catch(() => {
    // An interrupted navigation must not leave future blocks unable to retry.
    loading.delete(editor);
  });
}

/* -------------------------------------------------------------------------- *
 * Pure mappings — proven in `code-block.test.ts`
 * -------------------------------------------------------------------------- */

/**
 * How long the Copy affordance keeps its success check before returning to the
 * idle icon. One and a half seconds: long enough to register, short enough that
 * the block never looks permanently changed.
 */
export const COPY_FEEDBACK_MS = 1500;

/** The Copy affordance is either waiting (`idle`) or confirming (`copied`). */
export type CodeCopyState = "idle" | "copied";

/**
 * Copy-button state machine. A `copy` always lands on `copied` (a second copy
 * restarts the window rather than toggling off); `reset` — fired when the
 * {@link COPY_FEEDBACK_MS} timer elapses — returns to `idle`. Pure so the view
 * code and the test cannot drift.
 */
export function nextCopyState(state: CodeCopyState, event: "copy" | "reset"): CodeCopyState {
  if (event === "reset") return "idle";
  return "copied";
}

/** Colour for the Copy button per state: the success token while confirming. */
export function copyButtonClass(state: CodeCopyState): string {
  return state === "copied" ? "text-success" : "";
}

/**
 * Picker options for the language `Select`, mapped from the shared registry so
 * the menu, the lowlight grammar names and the stored `language` attribute can
 * never fork. Aliases ride along as search keywords (`js`, `ts`, `py`, …).
 */
const LANGUAGE_OPTIONS: SelectOption[] = CODE_LANGUAGES.map((lang) => ({
  value: lang.value,
  label: lang.label,
  keywords: lang.aliases ? [...lang.aliases] : undefined,
}));

/** Every selectable language (a fresh array is not needed; callers only read). */
export function languageOptions(): SelectOption[] {
  return LANGUAGE_OPTIONS;
}

/**
 * Filter the language list with the shared `Select` ranking (prefix > word >
 * substring > alias keyword), so the picker's search behaves exactly like every
 * other combobox in the app.
 */
export function filterLanguages(query: string): SelectOption[] {
  return filterOptions(languageOptions(), query);
}

/**
 * Gutter metrics for the optional line-number stripe. `gap` is the 12 px offset
 * between the numbers and the code; the ink is `--fg-subtle` (the tertiary
 * text token) so the gutter recedes behind the highlighted source.
 */
export const CODE_GUTTER = { gap: 12, color: "var(--fg-subtle)" } as const;

/** Inline style for the numbered gutter (colour + tabular figures). */
export function codeGutterStyle(): CSSProperties {
  return {
    userSelect: "none",
    pointerEvents: "none",
    textAlign: "right",
    color: CODE_GUTTER.color,
    fontVariantNumeric: "tabular-nums",
  };
}

/** Soft wrapping leaves the code text untouched. */
export function codeWrapStyle(wrap: boolean): CSSProperties {
  return wrap ? { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } : {};
}

/** Visibility inputs for the code block's affordances. */
export type CodeChromeState = {
  hovered?: boolean;
  focused?: boolean;
  selected?: boolean;
};

/** True when the chrome should be pinned visible (hover, focus or selection). */
export function codeChromeVisible(state: CodeChromeState = {}): boolean {
  return Boolean(state.hovered || state.focused || state.selected);
}

/**
 * The chrome fade in on block hover and stay visible while the block holds
 * focus or a node selection, so the keyboard path exposes the same affordances
 * as the pointer (DESIGN_SYSTEM §8/§9). Colour/opacity only via `.u-colors`.
 */
export function codeChromeClass(state: CodeChromeState = {}): string {
  return `latent-code-chrome u-colors u-transform ${codeChromeVisible(state) ? "opacity-100" : "opacity-0"}`;
}

/**
 * Pointer/keyboard reveal rules for a chrome container. Applied alongside
 * {@link codeChromeClass}: the base `opacity-0` reserves the space (the
 * controls are absolutely positioned, so nothing shifts) and these lifted
 * selectors fade it in on `group` hover, on focus-within, and while a control
 * inside is focused.
 */
export const CODE_CHROME_REVEAL =
  "group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100";

export const CODE_WRAP_LABEL = "Wrap code";

/* -------------------------------------------------------------------------- *
 * Extension
 * -------------------------------------------------------------------------- */

/**
 * Notion-style code block.
 *
 * Replaces StarterKit's stock codeBlock (which only *stores* a language) with
 * the lowlight-backed variant plus a hover toolbar: a searchable language
 * `Select`, a Copy button with a {@link COPY_FEEDBACK_MS} success state, the
 * line-number gutter toggle and an optional wrap toggle. The `language`,
 * `lineNumbers` and `caption` attributes are the standard TipTap ones, so
 * stored document JSON, markdown export and the read-only DocRenderer keep
 * working unchanged.
 */
/** Stock code block options plus the locale threaded from `page-editor.tsx`. */
type CodeBlockOptions = BaseCodeOptions & { locale: string };

export const CodeBlock = BaseCodeBlock.extend<CodeBlockOptions>({
  addOptions() {
    return {
      ...this.parent?.(),
      locale: "en",
    } as CodeBlockOptions;
  },
  addAttributes() {
    return {
      ...this.parent?.(),
      /**
       * Optional gutter numbering. Stored as a node attribute (serialised to
       * `data-line-numbers`) so it survives JSON, undo and collaboration just
       * like `language`; absent means "no gutter".
       */
      wrap: {
        default: false,
        parseHTML: element=>element.getAttribute("data-wrap")==="true",
        renderHTML: attrs=>attrs.wrap?{"data-wrap":"true"}:{},
      },
      lineNumbers: {
        default: false,
        parseHTML: (element) => element.getAttribute("data-line-numbers") === "true",
        renderHTML: (attributes) =>
          attributes.lineNumbers ? { "data-line-numbers": "true" } : {},
      },
      /**
       * Optional caption under the block, normalised on the way out with the
       * shared `formatCaption` so a stored block never carries stray padding.
       */
      caption: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-caption") ?? "",
        renderHTML: (attributes) => {
          const caption = formatCaption(String(attributes.caption ?? ""));
          return caption === "" ? {} : { "data-caption": caption };
        },
      },
    };
  },
  addInputRules() {
    return [immediateCodeFence(), ...this.parent?.() ?? []];
  },
  addProseMirrorPlugins() {
    return [codeFencePlugin(), ...this.parent?.() ?? []];
  },
  addKeyboardShortcuts(){
    const edit = (key: "Enter" | "Tab" | "Shift-Tab") => {
      const { view } = this.editor;
      if (!view.editable || view.composing || (key !== "Enter" && !this.options.enableTabIndentation))
        return false;
      const tr = key === "Enter" ? codeReturn(view.state) :
        indentCode(view.state, key === "Shift-Tab", this.options.tabSize ?? 4);
      if (!tr) return false;
      if (tr.docChanged) view.dispatch(tr);
      return true;
    };
    return {
      ...this.parent?.(),
      Enter: () => edit("Enter"),
      Tab: () => edit("Tab"),
      "Shift-Tab": () => edit("Shift-Tab"),
      "Mod-Alt-m":()=>{
        const {$from,from}=this.editor.state.selection;
        if($from.parent.type===this.type)return editCodeCaption(this.editor,$from.before());
        return editCodeCaption(this.editor,from);
      },
    };
  },
  addNodeView() {
    const locale = this.options.locale;
    return ReactNodeViewRenderer((props: NodeViewProps) => (
      <CodeBlockView {...props} locale={locale} />
    ));
  },
}).configure({
  languageClassPrefix: "language-",
  defaultLanguage: null,
});

/* -------------------------------------------------------------------------- *
 * Toolbar
 * -------------------------------------------------------------------------- */

export type CodeBlockChromeProps = {
  locale?: string;
  /** Visibility inputs (hover / focus / selection). */
  state?: CodeChromeState;
  /** Copy affordance state. */
  copy?: CodeCopyState;
  language?: string;
  wrap?: boolean;
  /** When false (read-only block) only the Copy affordance is shown. */
  editable?: boolean;
  onLanguageChange?: (value: string) => void;
  onCopy?: () => void;
  onOptions?: (button:HTMLElement) => void;
  onToggleWrap?: () => void;
  /** Mermaid blocks get a source/preview switch. */
  isMermaid?: boolean;
  isPlantUml?: boolean;
  preview?: boolean;
  onTogglePreview?: () => void;
};

/** One hover toolbar in the top-end corner. Its portalled list remains
 * interactive without moving the caret to a different paragraph. */
export function CodeBlockChrome({
  locale = "en",
  state = {},
  copy = "idle",
  language = "",
  wrap = false,
  editable = true,
  onLanguageChange,
  onCopy,
  onOptions,
  onToggleWrap,
  isMermaid = false,
  isPlantUml = false,
  preview = false,
  onTogglePreview,
}: CodeBlockChromeProps) {
  const [open,setOpen]=useState(false);
  const active=open?{...state,focused:true}:state;
  const visible = codeChromeVisible(active);
  const zh=locale.startsWith("zh");
  const wrapLabel=zh?"自动换行":CODE_WRAP_LABEL;
  const moreLabel=zh?"更多操作":"More actions";
  return (
      <div
        className={cn(CODE_CHROME_REVEAL,codeChromeClass(active))}
        data-code-chrome=""
        data-chrome-visible={visible ? "true" : "false"}
        data-copy-state={copy}
        contentEditable={false}
        onMouseDown={event=>{
          if(event.currentTarget.contains(event.target as Node))event.preventDefault();
        }}
      >
        {editable&&<>
          <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
            <DropdownMenuTrigger asChild>
              <button type="button" data-code-language-picker="" aria-label={t(locale, "codeLanguagesAria")}>
                <span>{zh&&(!language||language==="plaintext")?"纯文本":codeLanguageLabel(language)}</span>
                <ChevronDown size={13}/>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="code-language-menu" sideOffset={6} align="start"
              onEscapeKeyDown={keepOpenDuringComposition}
              onCloseAutoFocus={event=>event.preventDefault()} collisionPadding={9}>
              <CodeLanguageMenu language={language} locale={locale} onChange={value=>onLanguageChange?.(value)}/>
            </DropdownMenuContent>
          </DropdownMenu>
          <i aria-hidden/>
        </>}
        <Tooltip label={t(locale, "copyCode")} side="top">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t(locale, "copyCode")}
            data-testid="code-copy"
            className={copyButtonClass(copy)}
            onClick={onCopy}
          >
            {copy === "copied" ? (
              <Check className="h-3.5 w-3.5" aria-hidden />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden />
            )}
          </Button>
        </Tooltip>

        {editable && (isMermaid || isPlantUml) && (
          <Tooltip label={preview ? "Show source" : "Show diagram"} side="top">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-pressed={preview}
              aria-label={preview ? "Show Mermaid source" : "Preview Mermaid diagram"}
              data-testid="code-mermaid-preview"
              className={cn(preview && "bg-surface-2 text-fg")}
              onClick={onTogglePreview}
            >
              {preview ? (
                <SquareCode className="h-3.5 w-3.5" aria-hidden />
              ) : (
                <Eye className="h-3.5 w-3.5" aria-hidden />
              )}
            </Button>
          </Tooltip>
        )}

        {editable && (
          <>
            <Tooltip label={wrapLabel} side="top">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-pressed={wrap}
                aria-label={wrapLabel}
                data-testid="code-wrap"
                className={cn(wrap && "bg-surface-2 text-fg")}
                onClick={onToggleWrap}
              >
                <CornerDownLeft className="h-3.5 w-3.5" aria-hidden />
              </Button>
            </Tooltip>
            <Tooltip label={moreLabel} side="top">
              <Button type="button" size="icon" variant="ghost" data-testid="code-more" aria-label={moreLabel}
                aria-haspopup="menu" onClick={event=>onOptions?.(event.currentTarget)}>
                <MoreHorizontal size={16} aria-hidden/>
              </Button>
            </Tooltip>
          </>
        )}
      </div>
  );
}

/* -------------------------------------------------------------------------- *
 * Copy feedback hook
 * -------------------------------------------------------------------------- */

/**
 * Owns the {@link COPY_FEEDBACK_MS} success window: `copy(text)` writes to the
 * clipboard (guarded as it is unavailable outside a secure browser context),
 * flips to `copied` and schedules the `reset`. The timer is always cleared on
 * unmount, so a removed block never fires.
 */
function useCopyFeedback(locale:string,delayMs = COPY_FEEDBACK_MS) {
  const [state, setState] = useState<CodeCopyState>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const copy = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        toast.error(locale.startsWith("zh")?"无法复制代码":"Could not copy code");
        return;
      }
      setState((current) => nextCopyState(current, "copy"));
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(
        () => setState((current) => nextCopyState(current, "reset")),
        delayMs,
      );
    },
    [delayMs,locale],
  );

  return { state, copy };
}

/* -------------------------------------------------------------------------- *
 * Node view
 * -------------------------------------------------------------------------- */

function CodeBlockView({
  node,
  getPos,
  editor,
  updateAttributes,
  selected,
  locale,
}: NodeViewProps & { locale: string }) {
  const attrs = node.attrs as {
    language?: unknown;
    blockColor?: unknown;
    lineNumbers?: unknown;
    wrap?:unknown;
    caption?: unknown;
  };
  useEffect(() => loadSyntax(editor), [editor]);
  const editable = editor.isEditable;
  const language = String(attrs.language ?? "");
  const isMermaid = isMermaidBlock(language, node.textContent);
  const isPlantUml = isPlantUmlLanguage(language);
  const isDiagram = isMermaid || isPlantUml;
  const blockColor = attrs.blockColor ? String(attrs.blockColor) : null;
  const showNumbers = Boolean(attrs.lineNumbers);
  const caption = String(attrs.caption ?? "");
  const wrap=Boolean(attrs.wrap);
  const root=useRef<HTMLDivElement>(null);
  const input=useRef<HTMLInputElement>(null);
  const [captionEditing,setCaptionEditing]=useState(false);
  const cancelCaption=useRef(false);
  useEffect(()=>{
    const el=root.current;
    if(!el||!editable)return;
    const edit=()=>{
      setCaptionEditing(true);
      requestAnimationFrame(()=>input.current?.focus());
    };
    el.addEventListener(CODE_CAPTION_EVENT,edit);
    return ()=>el.removeEventListener(CODE_CAPTION_EVENT,edit);
  },[editable]);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [preview, setPreview] = useState(false);
  const wasMermaid = useRef(false);
  // Local caption draft: the box edits freely, the attribute only ever stores
  // the formatted caption, so collapsing whitespace can't fight the cursor.
  const [captionDraft, setCaptionDraft] = useState(caption);
  const [captionError, setCaptionError] = useState<string | null>(null);
  const { state: copy, copy: copyCode } = useCopyFeedback(locale);

  // Keep the caption box in step with the stored attribute (undo/redo, an
  // external collaborator, a reload) without clobbering live typing.
  useEffect(() => {
    setCaptionDraft(caption);
    setCaptionError(null);
  }, [caption]);

  // A freshly selected Mermaid block opens in preview once it has source; the
  // user can still switch back to source at any time. The source itself stays
  // in the document, so collaboration/undo/redo/export all keep working.
  useEffect(() => {
    if (!isDiagram) {
      wasMermaid.current = false;
      setPreview(false);
      return;
    }
    if (!wasMermaid.current && node.textContent.trim().length > 0) setPreview(true);
    wasMermaid.current = true;
  }, [isDiagram, node.textContent]);

  const choose = (value: string) => {
    // Canonicalise through the shared registry so a stored fence alias (`js`)
    // is always written in its full form (`javascript`).
    rememberCodeLanguage(value);
    updateAttributes({ language: normalizeLanguage(value) });
    // Return focus to the block so typing continues in the code.
    editor.chain().focus().run();
  };

  const commitCaption = () => {
    if(cancelCaption.current){
      cancelCaption.current=false;
      setCaptionDraft(caption);
      setCaptionError(null);
      setCaptionEditing(false);
      return;
    }
    const result = validateCaption(captionDraft);
    if (!result.ok) {
      setCaptionError(result.error);
      return;
    }
    const next=formatCaption(captionDraft);
    if(caption!==next)updateAttributes({caption:next});
    setCaptionDraft(next);
    setCaptionEditing(false);
    setCaptionError(null);
  };

  const gutter = showNumbers ? numberLines(node.textContent) : [];
  const preStyle: CSSProperties = {
    ...(preview ? { display: "none" } : {}),
    ...(showNumbers && !preview ? { display: "flex", gap: CODE_GUTTER.gap, overflow: "visible" } : {}),
    ...codeWrapStyle(wrap),
  };

  return (
    <NodeViewWrapper
      ref={root}
      className={cn("latent-code-block group", selected && "is-selected")}
      data-code-block=""
      data-language={language || undefined}
      data-wrap={wrap ? "true" : undefined}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={() => setFocused(false)}
    >
      <CodeBlockChrome
        locale={locale}
        state={{ hovered, focused, selected }}
        copy={copy}
        language={language}
        wrap={wrap}
        editable={editable}
        onLanguageChange={choose}
        onCopy={() => void copyCode(node.textContent)}
        onOptions={button=>{
          const pos=getPos();
          if(typeof pos!=="number"||editor.isDestroyed||!editor.isEditable)return;
          const rect=button.getBoundingClientRect();
          editor.view.dom.dispatchEvent(new CustomEvent(OPEN_BLOCK_MENU,{
            detail:{pos,x:rect.right+5,y:rect.top+rect.height/2,fromHandle:true}
          }));
        }}
        onToggleWrap={() => updateAttributes({wrap:!wrap})}
        isMermaid={isMermaid}
        isPlantUml={isPlantUml}
        preview={preview}
        onTogglePreview={() => setPreview((current) => !current)}
      />

      <pre data-block-color={blockColor ?? undefined} style={preStyle}>
        {showNumbers && (
          <div aria-hidden contentEditable={false} data-code-gutter="" style={codeGutterStyle()}>
            {gutter.map((row, index) => (
              <div key={`${index}-${row.n ?? "wrap"}`}>{row.n === null ? "\u00a0" : row.n}</div>
            ))}
          </div>
        )}
        <code
          className={language ? `language-${language}` : undefined}
          data-language={language || undefined}
          style={showNumbers ? { flex: 1, minWidth: 0, overflowX: "auto" } : undefined}
        >
          <NodeViewContent<"span"> as="span" />
        </code>
      </pre>

      {isMermaid && preview && (
        <div contentEditable={false} className="latent-mermaid-preview">
          <MermaidDiagram source={node.textContent} />
        </div>
      )}
      {isPlantUml && preview && (
        <div contentEditable={false} className="latent-plantuml-preview">
          <PlantUmlDiagram source={node.textContent} />
        </div>
      )}

      {editable ? (captionEditing||caption||captionError)&&(
        <div contentEditable={false}>
          <div className="latent-image-meta">
            <input
              ref={input}
              className="latent-image-caption"
              value={captionDraft}
              placeholder={t(locale, "imageCaptionPlaceholder")}
              aria-label={t(locale, "codeCaption")}
              aria-invalid={captionError ? true : undefined}
              onChange={(event) => {
                setCaptionDraft(event.target.value);
                const result = validateCaption(event.target.value);
                setCaptionError(result.ok ? null : result.error);
              }}
              onBlur={commitCaption}
              onKeyDown={(event) => {
                event.stopPropagation();
                if(event.nativeEvent.isComposing||event.keyCode===229)return;
                if (event.key === "Enter"||event.key==="Escape") {
                  event.preventDefault();
                  if(event.key==="Escape")cancelCaption.current=true;
                  else if(!validateCaption(captionDraft).ok)return;
                  event.currentTarget.blur();
                  const at=getPos();
                  if(typeof at==="number"&&!editor.isDestroyed)editor.chain().focus().setTextSelection(at+1+node.content.size).run();
                }
              }}
            />
          </div>
          {captionError && (
            <p role="alert" className="mt-0.5 px-1.5 text-xs text-danger">
              {captionError}
            </p>
          )}
        </div>
      ) : (
        formatCaption(caption) !== "" && (
          <p className="latent-image-caption-view" contentEditable={false}>
            {formatCaption(caption)}
          </p>
        )
      )}
    </NodeViewWrapper>
  );
}
