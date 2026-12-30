"use client";

/**
 * Custom Notion-parity blocks for the Jarvis editor.
 *
 * Each block is a TipTap node. Where the block needs interactive chrome
 * (emoji picker, collapse toggle, live heading outline) it uses a React node
 * view; purely structural blocks (columns) render with plain markup + CSS.
 * The toggle-heading chevron is the exception: headings come from StarterKit,
 * so it is added as a decoration-only plugin (see `ToggleHeading`) rather than
 * a node view, and — since this slice — it remembers the collapsed state per
 * page in `localStorage` instead of only in the live editor view.
 */

import { documentFeatures } from "../document-features";
import { ComposedInput, isCompositionKey } from "../use-composed-input";
import { columnWidth } from "@/lib/article-columns";
import { columnWeight, mergeLastColumn, moveInColumns, resizePair } from "../column-edit";
import { jumpToHeading } from "../heading-jump";
import { keepCaretVisible, outlineOf } from "../heading-groups";
import { Extension, InputRule, Node, mergeAttributes, wrappingInputRule } from "@tiptap/core";
import { type Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { focusToggleBody, toggleOpen, toggleKey, turnIntoToggle, wrapToggle } from "../toggle-edit";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties as ReactCSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  buildTocItems,
  tocAnchorId,
  type TocHeading,
  type TocItem,
} from "@/lib/toc";
import {
  headingSubtrees,
  toggleCollapse,
  type ToggleBlock,
} from "@/lib/toggle-heading";
import { DEFAULT_CALLOUT_ICON } from "@/lib/callout-icons";
import { calloutBackground,calloutIcon } from "@/lib/callout-decoration";
import { CalloutIcon } from "@/components/callout-icon";
import { PageDecorationPopover,usePageDecorations } from "@/components/page-decoration-popover";
import {
  blocksToQuote,
  formatPullQuote,
  parsePullQuote,
  validatePullQuote,
  type PullQuoteBlock,
} from "@/lib/pull-quote";
import { t } from "@/lib/i18n";
import { DUR, EASE, Z } from "@/lib/design-tokens";
import { prefersReducedMotion } from "@/components/editor/extensions/animated-image";

/* ------------------------------------------------------------- motion (§6/§19) */

/**
 * Toggle / callout expand motion (DESIGN_SYSTEM §6, FRONTEND_PLAN 19.10): the
 * body animates height + opacity over the base duration while the chevron
 * rotates a quarter turn. Pure mapping so the view and its test agree.
 */
export type ExpandMotion = {
  className: string;
  duration: number;
  easing: string;
  chevronTransform: string;
};

export function toggleExpandMotion(open: boolean): ExpandMotion {
  return {
    className: open ? "latent-toggle-open" : "latent-toggle-closed",
    duration: DUR.base,
    easing: EASE.smooth,
    chevronTransform: open ? "rotate(90deg)" : "rotate(0deg)",
  };
}

/**
 * To-do tick motion (DESIGN_SYSTEM §6, FRONTEND_PLAN 19.9): a short check draw
 * followed by a slightly longer strikethrough fade on the text. Specified
 * 160 ms / 200 ms land on the shared duration tokens — the design system allows
 * no ad-hoc millisecond values — while keeping the draw shorter than the fade.
 */
export type CheckboxTickMotion = {
  initialScale: number;
  draw: number;
  strike: number;
  easing: string;
};

export function checkboxTickMotion(checked: boolean): CheckboxTickMotion {
  return {
    initialScale: checked ? 0.84 : 1.08,
    draw: DUR.fast,
    strike: DUR.base,
    easing: EASE.smooth,
  };
}

const taskMotion = new WeakMap<HTMLElement, Animation>();

function playTick(node: HTMLElement, from: Keyframe, to: Keyframe, duration: number, easing: string) {
  if (typeof node.animate !== "function") return;
  const previous = taskMotion.get(node);
  if (previous?.playState === "running") {
    // Immediately reversing a tick should start at the displayed frame,
    // rather than flashing a fully drawn strike or stacking animations.
    const style = getComputedStyle(node);
    if (from.transform) from.transform = style.transform;
    else from.textDecorationColor = style.textDecorationColor;
    previous.cancel();
  }
  const animation = node.animate([from, to], { id: "latent-block-task", duration, easing });
  taskMotion.set(node, animation);
  animation.onfinish = animation.oncancel = () => {
    if (taskMotion.get(node) === animation) taskMotion.delete(node);
  };
}

/** The node view has already applied the new value for either pointer or keyboard. */
export function animateTaskTick(input: HTMLInputElement): void {
  if (prefersReducedMotion()) return;
  const item = input.closest("li[data-checked]");
  if (!(item instanceof HTMLElement)) return;
  const motion = checkboxTickMotion(input.checked);
  // ProseMirror observes the li. Even a temporary class there causes it
  // to rebuild the task item and cancel the tick on its first frame.
  // The node view owns data-checked. Only animate the existing controls.
  playTick(input, { transform: "scale(" + motion.initialScale + ")" }, { transform: "scale(1)" },
    motion.draw, motion.easing);
  for (const text of item.querySelectorAll<HTMLElement>(":scope > div > p")) {
    playTick(text,
      { textDecorationLine: "line-through", textDecorationColor: input.checked ? "transparent" : "currentColor" },
      { textDecorationLine: "line-through", textDecorationColor: input.checked ? "currentColor" : "transparent" },
      motion.strike, motion.easing);
  }
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    callout: {
      setCallout: (attrs?: { emoji?: string; color?: string }) => ReturnType;
    };
    toggle: {
      setToggle: (attrs?: { summary?: string }) => ReturnType;
    };
    columns: {
      setColumns: (count?: number) => ReturnType;
    };
    tableOfContents: {
      setTableOfContents: () => ReturnType;
    };
  }
}

/* ------------------------------------------------------------------ callout */

type CalloutOptions={locale:string;workspaceId:string};
export const Callout = Node.create<CalloutOptions>({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,

  addOptions() {
    return { locale: "en",workspaceId:"" };
  },

  addAttributes() {
    return {
      emoji: { default: DEFAULT_CALLOUT_ICON },
      color: { default: "gray" },
      blockColor:{default:null,parseHTML:el=>el.getAttribute("data-block-color"),renderHTML:attrs=>attrs.blockColor?{"data-block-color":attrs.blockColor}:{}},
    };
  },

  parseHTML() {
    return [{ tag: "div[data-callout]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, { "data-callout": "" }),
      0,
    ];
  },

  addCommands() {
    return {
      setCallout:
        (attrs) =>
        ({ commands }) =>
          commands.wrapIn(this.name, attrs ?? {}),
    };
  },

  // A nested paragraph needs a hint too. Resolve only the active path,
  // avoiding an includeChildren traversal of the entire page every keystroke.
  addProseMirrorPlugins(){
    const hint=t(this.options.locale,"editorPlaceholder");
    return [new Plugin({
      props:{decorations:state=>{
        if(!this.editor.isEditable||!state.selection.empty)return null;
        const {$from}=state.selection;
        if($from.depth<2||$from.parent.type.name!=="paragraph"||$from.parent.content.size)return null;
        const container=$from.node(-1).type.name;
        if(container==="toggle"&&$from.index(-1)===0&&$from.node(-1).attrs.titleFirst)return null;
        if(!["callout","column","tabPanel","indentGroup","toggle","blockquote","listItem","taskItem"].includes(container))return null;
        const zh=this.options.locale.startsWith("zh");
        const text=container==="taskItem"?(zh?"输入 @ 提及页面或添加截止日期":"Type @ to mention a page or add a due date"):
          container==="listItem"?(zh?"列表":"List"):container==="blockquote"?(zh?"空引用":"Empty quote"):hint;
        return DecorationSet.create(state.doc,[Decoration.node($from.before(),$from.after(),{
          class:"is-empty","data-placeholder":text,
        })]);
      }},
    })];
  },

  addNodeView() {
    const locale = this.options.locale;
    return ReactNodeViewRenderer((props: NodeViewProps) => (
      <CalloutView {...props} locale={locale} workspaceId={this.options.workspaceId} />
    ));
  },
});

function CalloutView({node,updateAttributes,locale,editor,workspaceId}:NodeViewProps & CalloutOptions) {
  const controls=usePageDecorations(editor.isEditable);
  const icon=calloutIcon(node.attrs.emoji);
  return <NodeViewWrapper
    className="latent-callout animate-fade" data-callout="" data-no-icon={icon.kind==="none"||undefined}
    style={{background:calloutBackground(node.attrs.blockColor??node.attrs.color)}}>
    <div className="latent-callout-emoji" contentEditable={false}>
      <button type="button" data-edit-callout="" className="focus-ring"
        disabled={!editor.isEditable}
        aria-label={t(locale,"calloutChangeIcon")}
        onMouseDown={event=>event.preventDefault()}
        onClick={event=>controls.showPicker("icon",event)}>
        <CalloutIcon icon={icon}/>
      </button>
      {controls.picker&&<PageDecorationPopover callout controls={controls} workspaceId={workspaceId}
        locale={locale} icon={icon.value||null} storedCover={null} pickCover={()=>{}}
        pickIcon={value=>{
          if(!editor.isDestroyed&&editor.isEditable)updateAttributes({emoji:value??""});
          controls.setPickerOpen(false);
        }}/>}
    </div>
    <NodeViewContent className="latent-callout-content" />
  </NodeViewWrapper>;
}

/* ------------------------------------------------------------------- toggle */

const ToggleShortcuts = Extension.create({
  name:"toggleShortcuts",
  priority: 105,
  addInputRules() {
    const quote = this.editor.schema.nodes.blockquote;
    return [
      new InputRule({
        find: /^[>＞] $/,
        handler: ({state,range}) => {
          const tr = state.tr;
          tr.delete(range.from,range.to);
          if (!wrapToggle(tr)) return null;
        },
      }),
      ...(quote ? [wrappingInputRule({find:/^["“”] $/,type:quote})] : []),
    ];
  },
  addKeyboardShortcuts() {
    const handle = (key: Parameters<typeof toggleKey>[1]) =>
      () => this.editor.commands.command(({tr}) => toggleKey(tr,key));
    return {
      Enter:handle("Enter"), Backspace:handle("Backspace"),
      ArrowDown:handle("ArrowDown"), ArrowRight:handle("ArrowRight"), Delete:handle("Delete"),
      "Mod-Alt-7": () => this.editor.commands.command(turnIntoToggle),
    };
  },

});

export const Toggle = Node.create<{ locale: string; pageId?: string }>({
  name: "toggle",
  group: "block",
  content: "block+",
  defining: true,

  addOptions() {
    return { locale: "en" };
  },

  addAttributes() {
    return {
      summary: { default: "" },
      titleFirst: {
        default: null,
        parseHTML: element => element.hasAttribute("data-title-first") ? true : null,
        renderHTML: attrs => attrs.titleFirst ? { "data-title-first": "" } : {},
      },
      open: {
        default: true,
        parseHTML: element => element.getAttribute("open") !== "false",
        renderHTML: attrs => ({ open: String(!!attrs.open) }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-toggle]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-toggle": "" }), 0];
  },

  addCommands() {
    return {
      setToggle:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: { titleFirst: true, open: true },
            content: [{ type: "paragraph", ...(attrs?.summary ? {content:[{ type:"text",text:attrs.summary }]} : {}) }],
          }),
    };
  },

  // Anchors the toggle-heading chevron and the pull-quote blockquote variant to
  // the editor without touching the shared `page-editor.tsx` (the same
  // `addExtensions` pattern the input-rules slice uses). Drop this hook once
  // both are mounted directly.
  addExtensions() {
    return [
      ToggleShortcuts,
      ToggleHeading.configure({ locale: this.options.locale, pageId: this.options.pageId ?? "" }),
      PullQuote,
    ];
  },

  addNodeView() {
    const locale = this.options.locale;
    return ReactNodeViewRenderer((props: NodeViewProps) => (
      <ToggleView {...props} locale={locale} />
    ));
  },
});

function ToggleView({
  node, updateAttributes, decorations, locale, getPos, editor,
}: NodeViewProps & { locale: string }) {
  const revealed = decorations.some(decoration => decoration.spec.reveal === true);
  const open = Boolean(node.attrs.open) || revealed;
  const motion = toggleExpandMotion(open);
  const rich = !!node.attrs.titleFirst;
  const panel = useRef<HTMLDivElement>(null);
  const toggle = () => {
    const pos = getPos();
    if (pos == null) return;
    const tr = editor.state.tr;
    if (toggleOpen(tr, pos, !open)) editor.view.dispatch(tr);
  };
  const focusBody = () => {
    const pos = getPos();
    if (pos == null) return;
    const tr = editor.state.tr;
    if (focusToggleBody(tr, pos)) {
      editor.view.dispatch(tr);
      editor.view.focus();
    }
  };

  // Grid collapses to the measured title, including when it wraps in a
  // narrow column. Leave the ProseMirror content DOM mounted throughout.
  useLayoutEffect(() => {
    const box = panel.current;
    if (!rich || !box) return;
    let observer: ResizeObserver | undefined;
    const frame = requestAnimationFrame(() => {
      const title = box.querySelector<HTMLElement>(
        ":scope > [data-node-view-content] > [data-node-view-content-react] > :first-child",
      );
      if (!title) return;
      const measure = () => {
        const height = title.getBoundingClientRect().height;
        if (height > 0) box.style.setProperty("--toggle-line", height + "px");
      };
      measure();
      observer = new ResizeObserver(measure);
      observer.observe(title);
    });
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [rich, node.firstChild?.type]);

  return (
    <NodeViewWrapper
      className="latent-toggle"
      data-toggle=""
      data-open={open}
      data-rich={rich || undefined}
      data-empty-body={rich && node.childCount===1 || undefined}
    >
      <div className="latent-toggle-header" contentEditable={false}>
        <button type="button"
          aria-label={t(locale, open ? "toggleCollapse" : "toggleExpand")}
          aria-expanded={open}
          onMouseDown={e => e.preventDefault()}
          onClick={toggle}
          className="latent-toggle-chevron"
        >
          <svg aria-hidden width="14" height="14" viewBox="0 0 16 16"
            style={{transform:motion.chevronTransform, transition:"transform var(--dur-2) var(--ease-smooth)"}}>
            <path fill="currentColor" d="M3.5 2.9c0-.74.8-1.2 1.44-.83l8.68 5.1a.96.96 0 0 1 0 1.66l-8.68 5.1a.96.96 0 0 1-1.44-.83z"/>
          </svg>
        </button>
        {!rich && <ComposedInput value={String(node.attrs.summary ?? "")}
          placeholder={t(locale, "blockToggle")}
          readOnly={!editor.isEditable}
          onCommit={summary => updateAttributes({summary})}
          onKeyDown={e => {
            if(isCompositionKey(e.nativeEvent) || e.key!=="Enter")return;
            e.preventDefault();
            if (e.metaKey || e.ctrlKey) toggle();
            else focusBody();
          }}
          className="latent-toggle-summary"
        />}
      </div>
      <div ref={panel}
        className="latent-toggle-panel"
        aria-hidden={rich || open ? undefined : true}
        inert={rich || open ? undefined : true}
        data-empty-title={rich && node.firstChild?.type.name==="paragraph" && !node.firstChild.content.size
          ? t(locale,"blockToggle") : undefined}
      >
        <NodeViewContent />
      </div>
      {rich && open && node.childCount === 1 && editor.isEditable && (
        <button type="button" className="latent-toggle-empty" contentEditable={false}
          onMouseDown={event=>event.preventDefault()} onClick={focusBody}>
          {locale.startsWith("zh") ? "折叠列表为空，点击或拖入内容块。" : "Empty toggle. Click or drop blocks inside."}
        </button>
      )}
    </NodeViewWrapper>
  );
}


/* ----------------------------------------------------------- toggle heading */

/**
 * Collapsible toggle-heading affordance: a chevron on every level 1–3 heading
 * that owns a following run of blocks. Because the document is a FLAT list, the
 * heading's body is its following siblings up to the next heading of level <= L
 * — exactly the ownership `src/lib/toggle-heading.ts` computes — so this
 * extension decorates the owned run away with node decorations instead of
 * wrapping it in a tree node.
 *
 * PERSISTED STATE: the collapsed ids live in the ProseMirror plugin state and
 * are mirrored to `localStorage`, keyed by the page's route, so a reload
 * restores the same collapse without writing anything into the document.
 * Collapsing is therefore presentation only — not collaborative and not
 * undoable — but it now survives a refresh. `headingSubtrees` decides which
 * headings own a body (and so get a chevron), `visibleBlocks` resolves the ids
 * to hide, and `toggleCollapse` flips one id immutably.
 *
 * Registered through `Toggle.addExtensions()` (see above) so the shared
 * `page-editor.tsx` stays untouched, mirroring the input-rules slice. Deleting
 * the hook once this extension is mounted directly is safe: the name
 * `toggleHeading` is unique.
 */

/** Plugin state: the ids of headings whose owned run is currently hidden. */
interface ToggleHeadingState {
  collapsed: Set<string>;
}

type ToggleHeadingMeta = { toggle: string } | { reveal: string } | { set: string[]; open: boolean };

export function revealHeadingParents(
  doc: PMNode, collapsed: ReadonlySet<string>, blockId: string,
) {
  const next = new Set(collapsed);
  for (const { headingId, childIds } of headingSubtrees(toggleHeadingBlocks(doc))) {
    if (next.has(headingId) && childIds.includes(blockId)) next.delete(headingId);
  }
  return next;
}

/** Identifies the toggle-heading plugin (state + meta channel). */
export const toggleHeadingPluginKey = new PluginKey<ToggleHeadingState>("toggleHeading");

/** The document's top-level blocks in the shared lib's minimal shape. */
function toggleHeadingBlocks(doc: PMNode): ToggleBlock[] {
  const blocks: ToggleBlock[] = [];
  doc.forEach((node) => {
    const id = node.attrs.id;
    blocks.push({
      id: typeof id === "string" && id !== "" ? id : undefined,
      type: node.type.name,
      level: node.type.name === "heading" ? Number(node.attrs.level) : undefined,
    });
  });
  return blocks;
}

/** Keep section markers and inline disclosure triangles on the same axis. */
function chevronGlyph(collapsed: boolean, explicit: boolean): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  // Collapsed points right (closed); expanded rotates to point down (open).
  svg.style.transform = collapsed ? "none" : "rotate(90deg)";
  svg.style.transition = "transform var(--dur-1) var(--ease-smooth)";
  const path = document.createElementNS(ns, "path");
  if (explicit) {
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("fill", "currentColor");
    svg.setAttribute("stroke", "none");
    path.setAttribute("d","M3.5 2.9c0-.74.8-1.2 1.44-.83l8.68 5.1a.96.96 0 0 1 0 1.66l-8.68 5.1a.96.96 0 0 1-1.44-.83z");
  } else path.setAttribute("d", "m9 18 6-6-6-6");
  svg.appendChild(path);
  return svg;
}

/** The clickable chevron widget that collapses/expands one heading. */
function toggleHeadingWidget(
  view: EditorView,
  headingId: string,
  collapsed: boolean,
  locale: string,
  explicit: boolean,
): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "latent-toggle-heading-chevron";
  button.dataset.toggleHeading = headingId;
  button.setAttribute("contenteditable", "false");
  button.setAttribute("aria-expanded", String(!collapsed));
  button.setAttribute("aria-label", t(locale, collapsed ? "toggleExpand" : "toggleCollapse"));
  button.draggable = false;
  button.style.display = "inline-flex";
  button.style.alignItems = "center";
  button.style.justifyContent = "center";
  if (!explicit) button.style.marginRight = "0.25em";
  button.style.padding = "0";
  button.style.border = "none";
  button.style.background = "none";
  button.style.color = "inherit";
  button.style.cursor = "pointer";
  button.style.verticalAlign = "middle";
  button.appendChild(chevronGlyph(collapsed, explicit));
  // Suppress the caret move on mousedown so the click toggles in place.
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") event.stopPropagation();
  });
  button.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    const heading = button.parentElement;
    const keyboard = event.detail === 0;
    const glyph = button.querySelector("svg");
    const from = glyph && !prefersReducedMotion() ? getComputedStyle(glyph).transform : null;
    const tr = view.state.tr.setMeta(toggleHeadingPluginKey, { toggle: headingId });
    if (!collapsed) keepCaretVisible(tr, outlineOf(tr.doc).filter(item => item.id === headingId));
    view.dispatch(tr);
    // The decoration is replaced with its new aria-expanded value.
    const next = heading?.querySelector<HTMLButtonElement>("[data-toggle-heading]");
    if (keyboard) next?.focus({ preventScroll: true });
    if (from) {
      next?.querySelector("svg")?.animate?.([
        { transform: from },
        { transform: collapsed ? "rotate(90deg)" : "rotate(0deg)" },
      ], { id: "latent-block-chevron", duration: DUR.fast, easing: EASE.smooth });
    }
  });
  return button;
}

/**
 * The decoration set for the current document and collapsed set: a chevron
 * before each toggle-capable heading that owns a body, plus a `display: none`
 * node decoration over every block hidden below a collapsed heading. Pure —
 * reads the document and returns decorations, never mutating either.
 */
export function toggleHeadingDecorations(
  doc: PMNode,
  collapsed: ReadonlySet<string>,
  locale: string,
): DecorationSet {
  const outline = outlineOf(doc);
  if (!outline.length) return DecorationSet.empty;
  const decorations: Decoration[] = [];
  const rows = new Map<number,{end:number; hidden:boolean; depth:number}>();
  for (const {id, pos, titleEnd, end, explicit} of outline) {
    if (!explicit && titleEnd === end) continue;
    const isCollapsed = collapsed.has(id);
    decorations.push(Decoration.widget(pos + 1,
      view => toggleHeadingWidget(view, id, isCollapsed, locale, explicit), {
        side: -1,
        stopEvent: event => event.type === "keydown" || event.type === "keypress" || event.type === "keyup",
        key: `${explicit?"toggle":"outline"}-heading-${id}-${isCollapsed ? "collapsed" : "expanded"}`,
      }));
    if ((!explicit && !isCollapsed) || titleEnd === end) continue;
    const start = doc.resolve(titleEnd);
    let offset = titleEnd;
    for (let i = start.index(); i < start.parent.childCount && offset < end; i++) {
      const next = offset + start.parent.child(i).nodeSize;
      const row = rows.get(offset) ?? {end:next, hidden:false, depth:0};
      row.hidden ||= isCollapsed;
      if (explicit) row.depth += 1;
      rows.set(offset, row);
      offset = next;
    }
  }
  for (const [pos, row] of rows) {
    decorations.push(Decoration.node(pos, row.end, row.hidden
      ? { class: "heading-folded", "data-heading-folded": "", style: "display: none" }
      : { class: "toggle-heading-child", style: `--heading-depth: ${row.depth}` }));
  }
  return DecorationSet.create(doc, decorations);
}

/**
 * `localStorage` namespace for a page's collapsed toggle-heading ids. The
 * suffix is the page identity (its editor route), so each page keeps its own
 * collapse state instead of sharing one editor-wide set.
 */
const TOGGLE_HEADING_STORAGE_PREFIX = "latent:toggle-heading:";

/**
 * Identity of the page an editor is mounted on, used to scope the persisted
 * collapse set. The workspace route is `/w/<slug>/<pageId>`, so the pathname is
 * a stable per-page key. Outside a browser (SSR, the node test env) there is no
 * location and it degrades to `""`, which makes persistence a no-op.
 */
function currentToggleHeadingPageId(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.location?.pathname ?? "";
  } catch {
    return "";
  }
}

/** The `localStorage` key for one page's collapsed set (`""` when unkeyed). */
function toggleHeadingStorageKey(pageId: string): string {
  return pageId === "" ? "" : `${TOGGLE_HEADING_STORAGE_PREFIX}${pageId}`;
}

/**
 * Read the persisted collapsed ids for `key`. Absent, unparseable, non-array or
 * non-string entries are dropped rather than thrown, so a corrupted entry can
 * never break editor start-up; the result is always a fresh `Set`.
 */
function readToggleHeadingCollapsed(key: string): Set<string> {
  if (key === "" || typeof window === "undefined") return new Set<string>();
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return new Set<string>();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set<string>();
    const ids = new Set<string>();
    for (const value of parsed) {
      if (typeof value === "string" && value !== "") ids.add(value);
    }
    return ids;
  } catch {
    return new Set<string>();
  }
}

/**
 * Persist the collapsed ids for `key`. An empty set clears the entry rather than
 * storing `[]`, and every failure (quota, disabled storage, SSR) is swallowed:
 * persistence is best-effort and the in-memory set stays authoritative, so
 * toggling a heading can never throw because of storage.
 */
function writeToggleHeadingCollapsed(
  key: string,
  collapsed: ReadonlySet<string>,
): void {
  if (key === "" || typeof window === "undefined") return;
  try {
    if (collapsed.size === 0) {
      window.localStorage.removeItem(key);
      return;
    }
    window.localStorage.setItem(key, JSON.stringify([...collapsed]));
  } catch {
    // Best-effort: the plugin state already holds the new set.
  }
}

/**
 * The extension itself: a plugin owning the collapsed set (seeded from
 * `localStorage` and written back on every toggle) and the chevron/hide
 * decorations. Non-heading blocks are never decorated unless a collapsed
 * heading owns them, and with nothing collapsed the decoration set is empty, so
 * rendering is byte-for-byte unchanged.
 *
 * `pageId` names the persistence scope; when omitted the page's route is used
 * (see {@link currentToggleHeadingPageId}), so `Toggle.addExtensions()` can keep
 * configuring only `locale`.
 */
export const ToggleHeading = Extension.create<{ locale: string; pageId: string }>({
  name: "toggleHeading",

  addGlobalAttributes() {
    return [{
      types: ["heading"],
      attributes: {
        toggleHeading: {
          default: null,
          keepOnSplit: false,
          parseHTML: (element: HTMLElement) => element.hasAttribute("data-toggle-title") ? true : null,
          renderHTML: (attrs: Record<string, unknown>) =>
            attrs.toggleHeading === true ? { "data-toggle-title": "" } : {},
        },
      },
    }];
  },

  addOptions() {
    return { locale: "en", pageId: "" };
  },

  addProseMirrorPlugins() {
    const locale = this.options.locale;
    const pageId =
      this.options.pageId.trim() !== ""
        ? this.options.pageId
        : currentToggleHeadingPageId();
    const storageKey = toggleHeadingStorageKey(pageId);
    // Cursor movement and bubble-menu transactions do not change sections.
    let last: { doc: PMNode; collapsed: Set<string>; decorations: DecorationSet } | undefined;
    return [
      new Plugin<ToggleHeadingState>({
        key: toggleHeadingPluginKey,
        state: {
          init: () => ({ collapsed: readToggleHeadingCollapsed(storageKey) }),
          apply: (transaction, value) => {
            const meta = transaction.getMeta(toggleHeadingPluginKey) as
              | ToggleHeadingMeta
              | undefined;
            if (!meta && (!transaction.docChanged || !value.collapsed.size)) return value;
            const collapsed = !meta ? new Set(value.collapsed)
              : "reveal" in meta ? revealHeadingParents(transaction.doc, value.collapsed, meta.reveal)
              : "toggle" in meta ? toggleCollapse(value.collapsed, meta.toggle)
              : new Set(value.collapsed);
            if (meta && "set" in meta) {
              for (const id of meta.set) {
                if (meta.open) collapsed.delete(id);
                else collapsed.add(id);
              }
            }
            if (transaction.docChanged && collapsed.size) {
              const oldTitles = new Set(outlineOf(transaction.before).filter(item => item.explicit).map(item => item.id));
              for (const item of outlineOf(transaction.doc)) {
                if (item.explicit) oldTitles.delete(item.id);
                // A new paragraph made by Enter must be visible immediately.
                if (transaction.selection.from >= item.titleEnd && transaction.selection.from < item.end)
                  collapsed.delete(item.id);
              }
              for (const id of oldTitles) collapsed.delete(id);
            }
            if (collapsed.size === value.collapsed.size && [...collapsed].every(id => value.collapsed.has(id))) return value;
            writeToggleHeadingCollapsed(storageKey, collapsed);
            return { collapsed };
          },
        },
        props: {
          decorations(state: EditorState) {
            const pluginState = toggleHeadingPluginKey.getState(state);
            if (!pluginState) return DecorationSet.empty;
            const { doc } = state;
            const { collapsed } = pluginState;
            if (last?.doc === doc && last.collapsed === collapsed) return last.decorations;
            const decorations = toggleHeadingDecorations(doc, collapsed, locale);
            last = { doc, collapsed, decorations };
            return decorations;
          },
        },
      }),
    ];
  },
});

/* --------------------------------------------------------------- pull quote */

/**
 * Pull-quote / large-quote variant for blockquotes (docs/MISSING_FEATURES §1,
 * "display-scale quotation styling" — planned as a quote variant).
 *
 * A pull quote is not a new node: it is an ordinary `blockquote` that carries
 * `size: 'large'` and, optionally, an attribution in the paragraph that
 * follows it — exactly the two-block shape `src/lib/pull-quote.ts` models.
 *
 * The `size` attribute is added globally (the same `addGlobalAttributes`
 * pattern `BlockColors` uses) so the variant round-trips through JSON and HTML
 * as `data-size="large"`. The display scale and the attribution emphasis are
 * view-local node decorations, so a normal blockquote (no `size`, or
 * `"default"`) renders byte-for-byte as it did before.
 *
 * Anchored through `Toggle.addExtensions()` — this file's established hook —
 * because `page-editor.tsx` owns the shared extension list. Drop the
 * hook once `PullQuote` is mounted there directly.
 */

/** Inline scale for the quoted words of a display-size blockquote. */
const PULL_QUOTE_STYLE = "font-size: 1.2em; font-weight: 400; line-height: 1.5;";

/** Inline de-emphasis for the attribution line under the quote. */
const PULL_QUOTE_ATTRIBUTION_STYLE = "font-size: 0.9em; opacity: 0.75; text-align: right;";

/** Project a ProseMirror block into the lib's minimal block shape. */
function pullQuoteBlock(node: PMNode): PullQuoteBlock {
  const text = node.textContent.trim();
  const block: PullQuoteBlock = {
    type: node.type.name === "blockquote" ? "blockquote" : "paragraph",
    content: text ? [{ type: "text", text }] : [],
  };
  if (node.type.name === "blockquote" && node.attrs.size === "large") {
    block.attrs = { size: "large" };
  }
  return block;
}

/** Identifies the pull-quote plugin (its decoration provider). */
export const pullQuotePluginKey = new PluginKey<DecorationSet>("pullQuote");

/**
 * Decorations for every top-level pull quote in `doc`: the blockquote gets the
 * display scale and (when present) the attribution paragraph that follows it
 * is emphasised. Pure — reads the document, returns decorations, never mutates.
 *
 * The quote/attribution split is delegated to `src/lib/pull-quote.ts`:
 * `blocksToQuote` reads the pair, `parsePullQuote` normalises it and
 * `validatePullQuote` gates the variant, so a malformed `size: 'large'` node
 * (empty or invalid) falls back to an ordinary blockquote. An ordinary
 * following paragraph — one that carried no attribution dash, and so survived
 * the lib's strip unchanged — is left as a plain paragraph.
 */
export function pullQuoteDecorations(doc: PMNode): DecorationSet {
  const decorations: Decoration[] = [];
  for (const { node, index, pos: start } of documentFeatures(doc).quotes) {
    if (node.textContent.trim() === "") continue;

    const next = doc.maybeChild(index + 1);
    const pair: PullQuoteBlock[] = [pullQuoteBlock(node)];
    if (next && next.type.name === "paragraph") pair.push(pullQuoteBlock(next));

    const quote = blocksToQuote(pair);
    const parsed = parsePullQuote(quote);
    if (!parsed.ok) continue;
    if (!validatePullQuote(parsed.value).ok) continue;

    decorations.push(
      Decoration.node(start, start + node.nodeSize, {
        class: "latent-pull-quote",
        "data-pull-quote": "",
        style: PULL_QUOTE_STYLE,
        title: formatPullQuote(parsed.value),
      }),
    );

    // Only a paragraph the lib actually read as an attribution is emphasised.
    // When `blocksToQuote` found an attribution different from the raw text,
    // the lib stripped a leading dash — i.e. this really is an attribution.
    const rawNext = next?.textContent.trim() ?? "";
    const isAttribution =
      next?.type.name === "paragraph" &&
      quote.attribution !== undefined &&
      quote.attribution !== rawNext;
    if (isAttribution && next) {
      const attrStart = start + node.nodeSize;
      decorations.push(
        Decoration.node(attrStart, attrStart + next.nodeSize, {
          class: "latent-pull-quote-attribution",
          style: PULL_QUOTE_ATTRIBUTION_STYLE,
        }),
      );
    }
  }

  return DecorationSet.create(doc, decorations);
}

/**
 * The pull-quote variant: a global `size` attribute on `blockquote` plus a
 * decoration-only plugin. No new node type and no document mutation, so normal
 * blockquotes are unchanged.
 */
export const PullQuote = Extension.create({
  name: "pullQuote",

  addGlobalAttributes() {
    return [
      {
        types: ["blockquote"],
        attributes: {
          size: {
            default: null,
            parseHTML: (element) => element.getAttribute("data-size"),
            renderHTML: (attributes) =>
              attributes.size === "large" ? { "data-size": "large" } : {},
          },
        },
      },
    ];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: pullQuotePluginKey,
        state: {
          init: (_, state) => pullQuoteDecorations(state.doc),
          apply: (tr, previous) => tr.docChanged ? pullQuoteDecorations(tr.doc) : previous,
        },
        props: { decorations: state => pullQuotePluginKey.getState(state) },
      }),
    ];
  },
});

/* ------------------------------------------------------------------ columns */

/**
 * Columns container (docs/MISSING_FEATURES §1 "Columns (2/3/4/5)" + "Column
 * resize"; spec docs/specs/editor-deep.md R84.1-R84.3).
 *
 * The block is a plain structural node whose HTML contract (`div[data-columns]`
 * → `div[data-column]`) is unchanged, so paste, the read-only renderer
 * (`doc-renderer.tsx`) and the export serialiser (`serialize.ts`) keep working.
 * What this slice adds is editor-only chrome: the count is now allowed to run
 * 2–5 (was capped at 4), a hover toolbar grows/shrinks the container between
 * those bounds, and the divider between two adjacent columns is draggable (a
 * `separator`) to trade flex weight between them.
 *
 * Widths live on the `column` node's optional `width` attribute, so a resized
 * layout round-trips through save/load like any other block attribute; an
 * untouched column has `width: null` and renders exactly as before.
 */

/** Columns a container may hold (Notion's 2–5 range). */
const MIN_COLUMNS = 2;
const MAX_COLUMNS = 5;

/** How far one Arrow keypress moves a focused divider. */
const COLUMN_NUDGE_PX = 16;

/**
 * Style for the container's add/remove toolbar buttons: the accent token marks
 * the controls as actions, with the disabled state falling back to muted
 * (DESIGN_SYSTEM §2/§8, FRONTEND_PLAN 19.15).
 */
export function columnControlStyle(disabled: boolean): ReactCSSProperties {
  return {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "20px",
    height: "20px",
    padding: "0",
    fontSize: "14px",
    lineHeight: "1",
    color: disabled ? "var(--muted)" : "var(--accent)",
    background: disabled ? "var(--surface-2)" : "var(--accent-soft)",
    border: `1px solid ${disabled ? "var(--border)" : "var(--accent)"}`,
    borderRadius: "4px",
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.5 : 1,
  };
}

/**
 * The secondary toolbar appears on keyboard focus or a divider's context
 * click. Hovering a paragraph only reveals its own block controls.
 */
export function columnsToolbarClass(): string {
  return [
    "latent-columns-toolbar",
    "u-colors",
    "pointer-events-none opacity-0",
    "focus-within:pointer-events-auto focus-within:opacity-100",
  ].join(" ");
}

/** A column's stored weight when it is a usable positive number, else `null`. */
function columnWidthAttr(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

/** ReactRenderer wraps the visible NodeViewWrapper in an extra .node-column.
 * Pair geometry must use those flex children, not all columns in the row. */
function columnPair(editor: NodeViewProps["editor"], pos: number | undefined) {
  if (pos == null || pos < 0 || pos > editor.state.doc.content.size) return null;
  const at = editor.state.doc.resolve(pos);
  const row = at.parent;
  const index = at.index();
  if (row.type.name !== "columns" || index + 1 >= row.childCount) return null;
  const left = editor.view.nodeDOM(pos);
  const right = left?.nextSibling;
  if (!(left instanceof HTMLElement) || !(right instanceof HTMLElement) ||
      !left.classList.contains("node-column") || !right.classList.contains("node-column")) return null;
  const width = left.getBoundingClientRect().width + right.getBoundingClientRect().width;
  const start = columnWeight(row.child(index).attrs.width);
  const end = columnWeight(row.child(index + 1).attrs.width);
  const sign = getComputedStyle(left).direction === "rtl" ? -1 : 1;
  const write = (pair: readonly [number, number]) => {
    if (!editor.isDestroyed && editor.state.doc.nodeAt(at.before()) === row) {
      applyColumnWeights(editor, at.before(), index, pair[0], pair[1]);
    }
  };
  return { left, right, write, weights: (delta: number) => resizePair(start, end, width, delta * sign), total: start + end };
}

/**
 * Set the `width` of two adjacent columns in one collab-safe transaction. The
 * offsets are derived from the container's own children, so a stale `columnsPos`
 * degrades to a no-op (the `columns` type check) rather than corrupting a
 * neighbour.
 */
function applyColumnWeights(
  editor: NodeViewProps["editor"],
  columnsPos: number,
  leftIndex: number,
  leftWeight: number,
  rightWeight: number,
): void {
  const columnsNode = editor.state.doc.nodeAt(columnsPos);
  if (!columnsNode || columnsNode.type.name !== "columns") return;
  const tr = editor.state.tr;
  let offset = columnsPos + 1;
  for (let i = 0; i < columnsNode.childCount; i += 1) {
    const child = columnsNode.child(i);
    if (i === leftIndex) {
      tr.setNodeMarkup(offset, undefined, {
        ...child.attrs,
        width: leftWeight,
      });
    } else if (i === leftIndex + 1) {
      tr.setNodeMarkup(offset, undefined, {
        ...child.attrs,
        width: rightWeight,
      });
    }
    offset += child.nodeSize;
  }
  editor.view.dispatch(tr);
}

/** Append an empty column to the container at `pos` (no-op at `MAX_COLUMNS`). */
function appendColumn(editor: NodeViewProps["editor"], pos: number): void {
  const columnsNode = editor.state.doc.nodeAt(pos);
  if (!columnsNode || columnsNode.type.name !== "columns") return;
  if (columnsNode.childCount >= MAX_COLUMNS) return;
  const columnType = editor.state.schema.nodes.column;
  const paragraphType = editor.state.schema.nodes.paragraph;
  if (!columnType || !paragraphType) return;
  const column = columnType.create(null, paragraphType.create());
  editor.view.dispatch(editor.state.tr.insert(pos + 1 + columnsNode.content.size, column));
}

function removeLastColumn(editor: NodeViewProps["editor"], pos: number): void {
  const tr = editor.state.tr;
  if (mergeLastColumn(tr, pos)) editor.view.dispatch(tr);
}

/** Hover toolbar: add a column (≤5) or remove the last one (≥2). */
function ColumnsView({ node, editor, getPos, locale }: NodeViewProps & { locale: string }) {
  const editable = editor.isEditable;
  const count = node.childCount;
  const canAdd = count < MAX_COLUMNS;
  const canRemove = count > MIN_COLUMNS;

  const append = () => {
    const pos = getPos();
    if (typeof pos === "number") appendColumn(editor, pos);
  };
  const removeLast = () => {
    const pos = getPos();
    if (typeof pos === "number") removeLastColumn(editor, pos);
  };

  return (
    <NodeViewWrapper className="latent-columns" style={{ position: "relative" }}>
      {/* The content element doubles as the flex row the CSS targets. */}
      <NodeViewContent className="latent-columns-content" data-columns="" />
      {editable && (
        <div
          className={`${columnsToolbarClass()} absolute end-0 top-0 flex gap-0.5`}
          contentEditable={false}
          style={{ zIndex: Z.sticky }}
          onMouseDown={e => e.preventDefault()}
        >
          <button
            type="button"
            aria-label={t(locale, "add")}
            title={t(locale, "add")}
            disabled={!canAdd}
            onClick={append}
            style={columnControlStyle(!canAdd)}
          >
            +
          </button>
          <button
            type="button"
            aria-label={t(locale, "remove")}
            title={t(locale, "remove")}
            disabled={!canRemove}
            onClick={removeLast}
            style={columnControlStyle(!canRemove)}
          >
            −
          </button>
        </div>
      )}
    </NodeViewWrapper>
  );
}

export const Columns = Node.create<{ locale: string }>({
  name: "columns",
  group: "block",
  content: "column+",
  isolating: true,

  addOptions() {
    return { locale: "en" };
  },

  parseHTML() {
    return [{ tag: "div[data-columns]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, { "data-columns": "" }),
      0,
    ];
  },

  addCommands() {
    return {
      setColumns:
        (count = MIN_COLUMNS) =>
        ({ commands, tr, dispatch }) => {
          const column = {
            type: "column",
            content: [{ type: "paragraph" }],
          };
          const inserted = commands.insertContent({
            type: this.name,
            content: Array.from(
              { length: Math.max(MIN_COLUMNS, Math.min(count, MAX_COLUMNS)) },
              () => column,
            ),
          });
          if (inserted && dispatch) moveInColumns(tr, "first");
          return inserted;
        },
    };
  },

  addNodeView() {
    const locale = this.options.locale;
    return ReactNodeViewRenderer((props: NodeViewProps) => (
      <ColumnsView {...props} locale={locale} />
    ));
  },
});

/**
 * One column: the same `<div data-column>` as the plain renderer, plus a
 * draggable divider on its trailing edge (every column but the last). Dragging —
 * or focusing the divider and pressing ArrowLeft/ArrowRight — transfers flex
 * weight to/from the right neighbour, stored as the node's `width` attribute.
 */
function ColumnView({ editor, getPos, locale }: NodeViewProps & { locale: string }) {
  const dragging = useRef<(() => void) | null>(null);
  useEffect(() => () => dragging.current?.(), []);

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    const current = columnPair(editor, getPos());
    if (!current) return;
    event.preventDefault();
    event.stopPropagation();
    dragging.current?.();
    const start = event.clientX;
    const pointer = event.pointerId;
    const handle = event.currentTarget;
    handle.dataset.dragging = "";
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      const weights = current.weights(e.clientX - start);
      if (!weights) return;
      current.left.style.setProperty("--drag-weight", String(weights[0]));
      current.right.style.setProperty("--drag-weight", String(weights[1]));
    };
    const cancel = () => {
      dragging.current = null;
      delete handle.dataset.dragging;
      current.left.style.removeProperty("--drag-weight");
      current.right.style.removeProperty("--drag-weight");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", commit);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", escape, true);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
    };
    const commit = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      cancel();
      const delta = e.clientX - start;
      const pair = current.weights(delta);
      if (Math.abs(delta) >= 1 && pair) current.write(pair);
    };
    dragging.current = cancel;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", commit);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", escape, true);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    const current = columnPair(editor, getPos());
    const weights = current?.weights(event.key === "ArrowLeft" ? -COLUMN_NUDGE_PX : COLUMN_NUDGE_PX);
    if (weights) current?.write(weights);
  };

  return (
    <NodeViewWrapper className="latent-column" data-column="">
      <NodeViewContent />
      {editor.isEditable && (
        <span
          className="latent-column-resize"
          role="separator"
          onContextMenu={event=>{
            event.preventDefault();
            event.stopPropagation();
            const section=event.currentTarget.closest(".latent-columns");
            section?.querySelector<HTMLButtonElement>(":scope > .latent-columns-toolbar button:enabled")?.focus();
          }}
          aria-orientation="vertical"
          aria-label={t(locale, "blockColumns")}
          contentEditable={false}
          tabIndex={0}
          onPointerDown={onPointerDown}
          onKeyDown={onKeyDown}
          onDoubleClick={() => {
            const pair = columnPair(editor, getPos());
            if (pair) pair.write([pair.total / 2, pair.total / 2]);
          }}
        />
      )}
    </NodeViewWrapper>
  );
}

export const Column = Node.create<{ locale: string }>({
  name: "column",
  content: "block+",
  isolating: true,

  addOptions() {
    return { locale: "en" };
  },

  addAttributes() {
    return {
      /**
       * Relative flex weight for a divider-resized column. `null` (the default)
       * means an equal share and renders exactly as before; a drag stores a
       * positive number that round-trips as `data-width`.
       */
      width: {
        default: null,
        parseHTML: (element) => {
          return columnWidth(element.getAttribute("data-width"));
        },
        renderHTML: (attributes) => {
          const weight = columnWidthAttr(attributes.width);
          return weight === null ? {} : { "data-width": String(weight) };
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-column]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-column": "" }), 0];
  },

  addNodeView() {
    const locale = this.options.locale;
    return ReactNodeViewRenderer((props: NodeViewProps) => (
      <ColumnView {...props} locale={locale} />
    ), {
      attrs: ({ node }) => ({ style: "--column-weight:" + columnWeight(node.attrs.width) }),
    });
  },
});

/* -------------------------------------------------------- table of contents */

export const TableOfContents = Node.create<{ locale: string }>({
  name: "tableOfContents",
  group: "block",
  atom: true,

  addOptions() {
    return { locale: "en" };
  },

  parseHTML() {
    return [{ tag: "div[data-toc]" }];
  },

  renderHTML() {
    return ["div", { "data-toc": "" }];
  },

  addCommands() {
    return {
      setTableOfContents:
        () =>
        ({ commands }) =>
          commands.insertContent({ type: this.name }),
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: tocAnchors,
        state: {
          init: (_config, state) => tocAnchorDecorations(state.doc),
          apply: (transaction, previous, _oldState, newState) =>
            transaction.docChanged ? tocAnchorDecorations(newState.doc) : previous,
        },
        props: {
          decorations(state) {
            return tocAnchors.getState(state)?.decorations;
          },
        },
      }),
    ];
  },

  addNodeView() {
    const locale = this.options.locale;
    return ReactNodeViewRenderer((props: NodeViewProps) => (
      <TocView {...props} locale={locale} />
    ));
  },
});

/**
 * View-only heading ids for the outline. Decorations (not document attrs) keep
 * anchors out of the persisted JSON while still surviving ProseMirror's own
 * re-renders; the TOC's `getElementById` fallback then resolves the same nodes.
 */
const tocAnchors = new PluginKey<{ items: TocItem[]; decorations: DecorationSet }>("tocAnchors");

function tocAnchorDecorations(doc: PMNode) {
  const headings: TocHeading[] = [];
  const ranges: { from: number; to: number }[] = [];
  for (const { node, pos } of documentFeatures(doc).headings) {
    const text = node.textContent.trim();
    if (text) {
      headings.push({ level: Number(node.attrs.level) || 1, text, pos });
      ranges.push({ from: pos, to: pos + node.nodeSize });
    }
  }
  const items = buildTocItems(headings);
  const decorations = DecorationSet.create(doc, items.map((item, index) =>
    Decoration.node(ranges[index].from, ranges[index].to, { id: tocAnchorId(item.slug) }),
  ));
  return { items, decorations };
}

/**
 * The rendered element for the heading node at `pos`. Resolution is by
 * document position (never by id), so a stale position after an edit just
 * returns null and the next `collect()` refreshes it.
 */
function headingElementAt(
  editor: NodeViewProps["editor"],
  pos: number,
): HTMLElement | null {
  try {
    const dom = editor.view.nodeDOM(pos);
    return dom instanceof HTMLElement ? dom : null;
  } catch {
    return null;
  }
}

function TocView({ editor, locale }: NodeViewProps & { locale: string }) {
  // All inline outlines use the same plugin snapshot. Only the page rail
  // tracks scrolling, so an extra TOC never adds another layout read.
  const [items, setItems] = useState<TocItem[]>(() => tocAnchors.getState(editor.state)?.items ?? []);
  useEffect(() => {
    const refresh = () => {
      const next = tocAnchors.getState(editor.state)?.items;
      if (!next) return;
      setItems(previous => previous.length === next.length && previous.every((item, i) =>
        item.pos === next[i].pos && item.level === next[i].level && item.text === next[i].text,
      ) ? previous : next);
    };
    refresh();
    editor.on("update", refresh);
    return () => { editor.off("update", refresh); };
  }, [editor]);

  const goToHeading = (item: TocItem) => {
    const heading = editor.state.doc.nodeAt(item.pos);
    if (heading?.type.name !== "heading") return;
    // Reveal hidden parents, including headings in nested columns. A jump
    // changes the local view only and must not become an undo step.
    const parents = outlineOf(editor.state.doc)
      .filter(row => row.titleEnd <= item.pos && item.pos < row.end)
      .map(row => row.id);
    editor
      .chain()
      .focus(null, { scrollIntoView: false })
      .setMeta(toggleHeadingPluginKey, { set: parents, open: true })
      .setTextSelection(item.pos + 1)
      .run();
    const el =
      headingElementAt(editor, item.pos) ??
      document.getElementById(tocAnchorId(item.slug));
    if (!el) return;
    // Run after TipTap's delayed focus to avoid fighting the browser scroll.
    requestAnimationFrame(() => jumpToHeading(el));
  };

  return (
    <NodeViewWrapper className="latent-toc" data-toc="" contentEditable={false}>
      {items.length === 0 ? (
        <p className="latent-toc-empty">{t(locale, "tocEmpty")}</p>
      ) : (
        <nav aria-label={t(locale, "blockTableOfContents")}>
          {items.map(item => (
            <button
              key={item.slug}
              type="button"
              className="focus-ring"
              style={{ paddingInlineStart: 2 + (item.level - 1) * 24 }}
              onClick={() => goToHeading(item)}
            >
              <span dir="auto">{item.text}</span>
            </button>
          ))}
        </nav>
      )}
    </NodeViewWrapper>
  );
}
