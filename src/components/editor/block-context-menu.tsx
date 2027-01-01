"use client";

import { keepOpenDuringComposition } from "./use-composed-input";

import { useWorkspacePages } from "@/components/workspace-pages";
import { childPageRow, pageRowToText } from "./page-row";
import { orderedMarkers,bulletMarkers,listMarker } from "@/lib/list-markers";
import { formatListItem } from "./extensions/list-presentation";
import { tableActions } from "./table-actions";
import { presentPage } from "@/lib/presentation";
import { characterCount, wordCount } from "@/lib/text-stats";
import { isSuggesting } from "./extensions/suggestions";
import { suggestSelection,selectionMenuKey } from "./selection-actions";
import { applyBlockType } from "./turn-block";
import { TurnChoices, numberTargets } from "./turn-choices";
import { TurnPagePicker } from "./turn-page-picker";
import { equationBlock, requestBlockEquation } from "./turn-equation";
import { indentBlocks } from "./indent-edit";
import { isList, listForRow } from "./list-edit";
import { blockTypesByDigit, blockShortcut } from "@/lib/block-type-keys";
import { IndentIncrease, IndentDecrease, FilePlus } from "lucide-react";
import { parsePaint, rememberPaint, repeatPaint, type Paint } from "./repeat-paint";
import { blockPaintOptions, BlockColorMenu } from "./block-color-menu";
export { BlockColorMenu } from "./block-color-menu";
import { lineTitle } from "@/lib/line-page";
import { prepareTransform, turnIntoToggle } from "./toggle-edit";
import {SkillRows,useEditorSkills} from "./skill-commands";
import {Zap} from "lucide-react";
import { desktopLabel } from "@/lib/desktop-locale";
import { blockMove, liveBlockPosition, nodeAtOffset } from "./block-target";
import { applyBlockAction, type PaintRange } from "./block-command-keys";
import { bookmarkForLine, changeLinkStyle } from "./link-block";
import { MarqueeRows, editRows, indentRows } from "./marquee-rows";
import { ListSelection } from "./list-selection";
import { selectedBlocks } from "./block-commands";
import { requestMove } from "./transfer-editor";
import { useIsMac } from "@/lib/use-is-mac";
import { formatShortcut } from "@/lib/keyboard-shortcuts";

import { TOGGLE_LEVELS, formatHeading } from "./block-format";
import { Fragment, useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import type { Editor } from "@tiptap/react";
import { OPEN_BLOCK_MENU, type BlockMenuRequest } from "@/lib/editor-events";
import { toast } from "sonner";
import {
  ArrowDown,
  Bookmark,
  CornerUpRight,
  CornerDownLeft, Captions, Braces, CopyPlus, Smile,
  ArrowUp,
  ClipboardCopy,
  Copy,
  Layers,
  Repeat2, Presentation,
  Link2,
  ListOrdered, List, Quote as QuoteIcon,
  MessageSquare,
  PaintRoller,
  Sigma,
  Sparkles,
  Trash2,
  Type,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AI_SKILLS, type AiSkillId } from "@/lib/ai-skills";
import { aiSkillMenuEntries } from "@/lib/ai-skill-menu";
import { runAiSkill, type AiSkillRunOptions } from "@/lib/ai-client";
import {
  aiInsertMode,
  applySkillResult,
  blockSkillTarget,
  pageSkillTarget,
} from "@/components/editor/ai-skill-actions";
import {
  COMMENT_EVENT,
  EQUATION_EVENT,
  type CommentRequest,
} from "@/lib/editor-events";
import { blockComment } from "@/components/editor/comment-selection";
import {
  BLOCK_COLOR_CATALOGUE,
  BLOCK_COLOR_TYPES,
} from "@/components/editor/extensions/block-colors";
import {
  canUndoViaHistory,
  restoreBlockDeletion,
  snapshotBlockDeletion,
  type BlockDeletion,
  type BlockDoc,
} from "@/lib/blocks";
import { closeHistory } from "@tiptap/pm/history";
import { formatBlockInWorker, parserForBlock } from "@/lib/code-format";
import { rememberCodeLanguage } from "@/lib/code-languages";
import { CodeLanguageMenu } from "./code-language-menu";
import { editCodeCaption } from "./code-caption";
import { buildBlockDeepLink } from "@/lib/deep-links";
import { prepareBlockAnchors } from "./extensions/block-ids";
import { selectionToMarkdown, type RichBlock } from "@/lib/markdown";
import { t } from "@/lib/i18n";
import { FloatingLayer } from "@/components/ui/floating-layer";
import {
  CONVERSION_GROUPS,
  allowedTargets,
  convertBlock,
  type BlockAttrs,
  type BlockType,
  type ConvertibleBlock,
} from "@/lib/block-conversion";

type I18nKey = Parameters<typeof t>[1];

const BLOCK_SELECTOR =
  "p, h1, h2, h3, h4, h5, h6, pre, blockquote, li, [data-callout], .latent-toggle, .latent-bookmark";

function ensureBlockAnchor(editor: Editor, pos: number) {
  if (editor.isEditable) {
    const tr = prepareBlockAnchors(editor.state.tr);
    if (tr.docChanged) editor.view.dispatch(tr);
  }
  return blockAnchorId(editor.state.doc, pos);
}

/**
 * The `#<blockId>` anchor `buildBlockDeepLink` should use for the block at
 * `at`. `BlockIds` stamps an id on top-level blocks only (`block-ids.ts`), so
 * the node under the pointer is id-less for a nested node (a list item, a
 * callout paragraph); climb to the nearest top-level ancestor instead and
 * return `undefined` when none carries one, leaving the page-link fallback to
 * the caller.
 */
function blockAnchorId(doc: Editor["state"]["doc"], at: number): string | undefined {
  const readId = (node: { attrs?: { id?: unknown } } | null | undefined): string | undefined => {
    const id = node?.attrs?.id;
    return typeof id === "string" && id.trim() !== "" ? id : undefined;
  };
  const $pos = doc.resolve(at);
  // A top-level block's start resolves at doc level (depth 0) — `nodeAt` reads
  // it there; a nested block resolves inside its ancestor, and `node(1)` is the
  // top-level node that wraps it.
  const node = $pos.depth >= 1 ? $pos.node(1) : doc.nodeAt(at);
  return readId(node);
}

/**
 * "Turn into" targets. The pure graph in `@/lib/block-conversion` owns the
 * canonical block list, the menu sections (`CONVERSION_GROUPS`) and the
 * target-attribute mapping (`convertBlock`); this file only adapts a
 * ProseMirror node to that model and routes the result to editor commands.
 */

/** Graph type ⇄ editor node name. Headings carry a `level` instead of a name. */
function blockTypeOfNode(name: string, attrs: Record<string, unknown>): BlockType | null {
  switch (name) {
    case "paragraph":
      return "paragraph";
    case "heading": {
      const level = Number(attrs.level);
      return level === 1
        ? "h1"
        : level === 2
          ? "h2"
          : level === 3
            ? "h3"
            : level === 4
              ? "h4"
              : level === 5
                ? "h5"
                : level === 6
                  ? "h6"
                  : null;
    }
    case "bulletList":
      return "bulletedList";
    case "orderedList":
      return "numberedList";
    case "taskList":
      return "todoList";
    case "toggle":
      return "toggle";
    case "blockquote":
      return "quote";
    case "callout":
      return "callout";
    case "codeBlock":
      return "code";
    default:
      return null;
  }
}

/** Project a node's type + attrs into the shape {@link convertBlock} reads. */
function toConvertible(name: string, attrs: Record<string, unknown>): ConvertibleBlock {
  const blockAttrs: BlockAttrs = {};
  const level = Number(attrs.level);
  if (Number.isInteger(level) && level > 0) blockAttrs.level = level;
  if (typeof attrs.checked === "boolean") blockAttrs.checked = attrs.checked;
  if (typeof attrs.language === "string") blockAttrs.language = attrs.language;
  if (typeof attrs.emoji === "string") blockAttrs.emoji = attrs.emoji;
  if (typeof attrs.open === "boolean") blockAttrs.open = attrs.open;
  // Only the *target* decides which attributes survive, and the editor command
  // preserves the inline content, so a source the graph does not name (h4–h6)
  // safely falls back to `paragraph` without changing the outcome.
  return { type: blockTypeOfNode(name, attrs) ?? "paragraph", attrs: blockAttrs };
}

/**
 * i18n label for each convertible target. `pullQuote` is deliberately unmapped:
 * the editor has no pull-quote node yet (`@/lib/pull-quote` is only a data
 * model), so offering it would silently no-op. It returns to the menu once the
 * node and its label land.
 */
const TURN_TARGET_LABELS: Partial<Record<BlockType, I18nKey>> = {
  paragraph: "blockText",
  h1: "blockHeading1",
  h2: "blockHeading2",
  h3: "blockHeading3",
  h4: "blockHeading4",
  h5: "blockHeading5",
  h6: "blockHeading6",
  bulletedList: "blockBulletedList",
  numberedList: "blockNumberedList",
  todoList: "blockTodoList",
  toggle: "blockToggleList",
  quote: "blockQuote",
  callout: "blockCallout",
  code: "code",
};

/** Every graph type in canonical menu order (the union of `CONVERSION_GROUPS`). */
const ALL_TARGET_TYPES: readonly BlockType[] = CONVERSION_GROUPS.flatMap((group) => group.types);

/**
 * Notion-style block menu: right-click anywhere in the editor to act on the
 * block under the pointer (turn into, duplicate, move, colour, comment, AI).
 */
export function BlockContextMenu({
  editor,
  editable,
  workspaceId,
  pageId,
  workspaceSlug,
  canTransfer,
  template = false,
  getBlockRange,
  paintBlockRange,
  onTurnPage,
  onWrite,
  flush,
  locale = "en",
  children,
}: {
  editor: Editor;
  editable: boolean;
  workspaceId?: string;
  workspaceSlug: string;
  canTransfer: boolean;
  template?: boolean;
  getBlockRange?: () => BlockMenuRequest["range"] | null;
  paintBlockRange?: PaintRange;
  onTurnPage?: (pos:number,destination?:string|null)=>void;
  onWrite?:()=>void;
  flush: () => Promise<boolean>;
  /** Current page id, so a synced copy can name its source page. */
  pageId: string;
  locale?: string;
  children: ReactNode;
}) {
  const pages = useWorkspacePages();
  const [open, setOpen] = useState(false);
  const [point, setPoint] = useState({ x: 0, y: 0, fromHandle: false });
  const skillMenu=useEditorSkills(editor,locale);
  const [target, setTarget] = useState<{
    pos: number;
    node: Editor["state"]["doc"];
    box?: MarqueeRows;
    range?: BlockMenuRequest["range"];
  } | null>();
  const [filter, setFilter] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const relinquish=useRef(false);
  const restoreOnEscape = useRef(false);
  // Radix unmounts the closing menu after its exit animation. Give the next
  // keystroke to the editor immediately, without waiting for that animation.
  useEffect(() => {
    if (open || !restoreOnEscape.current) return;
    restoreOnEscape.current = false;
    if (editor.isDestroyed || !editor.isEditable || !editor.view.dom.isConnected) return;
    const owner = editor.view.dom.ownerDocument;
    if (owner.activeElement !== owner.body && !owner.activeElement?.closest(".block-action-menu")) return;
    editor.view.focus();
    if (editor.view.hasFocus()) relinquish.current = true;
  }, [editor, open]);
  const openAfterClose=useRef<(()=>void)|null>(null);
  const previous = useRef<Editor["state"]["selection"] | null>(null);
  const cancel = (outside: boolean) => {
    const before = previous.current;
    previous.current = null;
    if (outside) relinquish.current = true;
    if (!before || editor.isDestroyed || before.$from.doc !== editor.state.doc) return;
    const { state } = editor;
    if (state.selection.from !== pos || state.selection.to !== pos + (target?.node.nodeSize ?? 0)) return;
    editor.view.dispatch(state.tr.setSelection(before)
      .setMeta("addToHistory", false).setMeta(selectionMenuKey, "hide"));
  };
  const zh=locale.startsWith("zh");
  const isMac = useIsMac();
  const range = target?.range;
  const box = target?.box;
  const multiple = !!box || !!range && range.anchorId !== range.headId;
  useEffect(() => {
    if (!open) {
      setFilter("");
      return;
    }
    const frame = requestAnimationFrame(() => search.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [open]);
  const [, startTransition] = useTransition();
  const pos = target && open && editable && !editor.isDestroyed
    ? liveBlockPosition(editor.state.doc, target)
    : null;

  useEffect(() => {
    if (!target) return;
    if (!open || pos === null) {
      setTarget(null);
      setOpen(false);
      return;
    }
    const changed = () => {
      if (!target.box && !target.range && liveBlockPosition(editor.state.doc, target) !== null) return;
      setTarget(null);
      setOpen(false);
    };
    editor.on("update", changed);
    return () => { editor.off("update", changed); };
  }, [open, target, editor, pos]);

  const resolveBlock = useCallback(
    (target: HTMLElement | null): number | null => {
      const dom = target?.closest(BLOCK_SELECTOR) as HTMLElement | null;
      if (!dom) return null;
      try {
        const at = editor.view.posAtDOM(dom, 0);
        if (dom.matches(".latent-bookmark")) {
          return nodeAtOffset(editor.state.doc, at)?.type.name === "bookmark" ? at : null;
        }
        const $pos = editor.state.doc.resolve(at);
        const depth = Math.max(1, $pos.depth);
        if(depth>1&&$pos.index(depth-1)===0&&["listItem","taskItem"].includes($pos.node(depth-1).type.name))
          return $pos.before(depth-1);
        return $pos.before(depth);
      } catch {
        return null;
      }
    },
    [editor],
  );

  useEffect(() => {
    if (!editable) return;
    const root = editor.view.dom;
    const show = (event: Event) => {
      const { pos: at, x, y, range: requested, fromHandle = false } = (event as CustomEvent<BlockMenuRequest>).detail;
      const node = nodeAtOffset(editor.state.doc, at);
      if (!node || !editor.isEditable) return;
      const active = requested ?? getBlockRange?.();
      const run = active && selectedBlocks(editor.state, active);
      const range = run && at >= run.from && at < run.to ? active : undefined;
      const current = editor.state.selection;
      let box: MarqueeRows | undefined;
      if (current instanceof MarqueeRows ? current.includes(at) : at >= current.from && at < current.to) {
        if (current instanceof MarqueeRows) box = current;
        if (current instanceof ListSelection) {
          // A keyboard range inside a list has the same row boundaries as a
          // marquee. Opening the menu must not replace it with its first item.
          box = new MarqueeRows(current.$anchor, current.$head);
          editor.view.dispatch(editor.state.tr.setSelection(box).setMeta("addToHistory", false));
        }
      }
      previous.current = range || box ? null : current;
      setPoint({ x, y, fromHandle });
      setTarget({ pos: at, node, range, box });
      if (!range && !box) editor.chain().setNodeSelection(at).run();
      setOpen(true);
    };
    root.addEventListener(OPEN_BLOCK_MENU, show);
    return () => root.removeEventListener(OPEN_BLOCK_MENU, show);
  }, [editor, editable, getBlockRange]);

  const onContextMenu = (event: React.MouseEvent) => {
    if (!editable || event.defaultPrevented || (event.target instanceof Element && event.target.closest(".db-inline .database-content, [data-tab-switcher], .latent-column-resize"))) return;
    const next = resolveBlock(event.target as HTMLElement);
    if (next === null || !editor.isEditable) return;
    const node = nodeAtOffset(editor.state.doc, next);
    if (!node) return;
    event.preventDefault();
    editor.view.dom.dispatchEvent(new CustomEvent<BlockMenuRequest>(OPEN_BLOCK_MENU, {
      detail: { pos: next, x: event.clientX, y: event.clientY },
    }));
  };

  const innerRange = (at: number) => {
    const node = nodeAtOffset(editor.state.doc, at);
    if (!node) return null;
    return { from: at + 1, to: at + node.nodeSize - 1 };
  };

  /**
   * Turn the block under the menu into `target`. `convertBlock` derives the
   * target's attributes (heading level, to-do `checked`, toggle `open`, callout
   * `emoji`, code `language`); this only routes that result to the matching
   * TipTap command, keeping the node selection taken on right-click so the
   * inline content survives.
   */
  const turnInto = (target: BlockType) => {
    if (pos === null) return;
    const node = nodeAtOffset(editor.state.doc, pos);
    if (!node) return;
    if (child && target === "paragraph") {
      const tr = pageRowToText(editor.state, pos, child, workspaceSlug);
      if (tr && editor.isEditable) {
        editor.view.dispatch(tr);
        editor.view.focus();
      }
      return;
    }
    const digit=numberTargets[target];
    if (box) { if(digit!==undefined)editRows(editor.view,box,{digit});return; }
    if (digit!==undefined && (multiple || node.isTextblock ||
        ["taskList","orderedList","bulletList","toggle","taskItem","listItem"].includes(node.type.name))) {
      applyBlockType(editor,digit,multiple?range:null,pos);
      return;
    }
    if(multiple)return;
    const converted = convertBlock(toConvertible(node.type.name, node.attrs), target);
    if (!converted) return;
    const chain = editor.chain().focus().setNodeSelection(pos);
    if (target !== 'toggle') chain.command(prepareTransform);
    switch (converted.type) {
      case "paragraph":
        chain.setParagraph().run();
        break;
      case "h1":
      case "h2":
      case "h3":
      case "h4":
      case "h5":
      case "h6": {
        const level = converted.attrs?.level;
        const headingLevel =
          level === 2 || level === 3 || level === 4 || level === 5 || level === 6
            ? level
            : 1;
        chain.command(formatHeading(headingLevel)).run();
        break;
      }
      case "bulletedList":
        chain.toggleBulletList().run();
        break;
      case "numberedList":
        chain.toggleOrderedList().run();
        break;
      case "todoList":
        chain.toggleTaskList().run();
        break;
      case "toggle":
        chain.command(turnIntoToggle).run();
        break;
      case "quote":
        chain.toggleBlockquote().run();
        break;
      case "callout":
        chain.wrapIn("callout", { emoji: converted.attrs?.emoji }).run();
        break;
      case "code":
        chain.setCodeBlock({ language: converted.attrs?.language ?? "" }).run();
        break;
      default:
        // `pullQuote` has no editor node yet; the menu never offers it.
        break;
    }
  };

  const duplicate = () => {
    if (pos === null) return;
    if (box) return editRows(editor.view,box,"duplicate");
    if (applyBlockAction(editor.view, "duplicate", range, paintBlockRange, pos)) {
      editor.view.focus();
      toast.success(t(locale, "blockDuplicated"));
    }
  };

  /**
   * Insert a read-only mirror of the block under the menu immediately after its
   * top-level ancestor. The source stays editable; `SyncedBlock`'s propagation
   * plugin refreshes the mirror snapshot on every same-page edit, and a mirror
   * copied to another page re-fetches its source on mount.
   */
  const createSyncedCopy = () => {
    if (pos === null) return;
    const node = nodeAtOffset(editor.state.doc, pos);
    if (!node) return;
    if (node.type.name === "syncedBlock") {
      const sourceBlockId =
        typeof node.attrs.sourceBlockId === "string" ? node.attrs.sourceBlockId : "";
      const sourcePageId =
        typeof node.attrs.sourcePageId === "string" ? node.attrs.sourcePageId : "";
      if (sourceBlockId === "" || sourcePageId === "") {
        toast.error(t(locale, "syncedBlockNeedsId"));
        return;
      }
      const at = pos + node.nodeSize;
      editor
        .chain()
        .focus()
        .insertSyncedBlock(
          {
            sourceBlockId,
            sourcePageId,
            sourcePageTitle:
              typeof node.attrs.sourcePageTitle === "string"
                ? node.attrs.sourcePageTitle
                : null,
            content: typeof node.attrs.content === "string" ? node.attrs.content : "",
          },
          { at },
        )
        .run();
      toast.success(t(locale, "syncedCopyCreated"));
      return;
    }

    const sourceId = blockAnchorId(editor.state.doc, pos);
    if (!sourceId) {
      toast.error(t(locale, "syncedBlockNeedsId"));
      return;
    }
    let sourceContent: string | null = null;
    let insertAt: number | null = null;
    editor.state.doc.forEach((candidate, offset) => {
      if (insertAt !== null) return;
      if (typeof candidate.attrs?.id === "string" && candidate.attrs.id === sourceId) {
        sourceContent = JSON.stringify(candidate.toJSON());
        insertAt = offset + candidate.nodeSize;
      }
    });
    const at = insertAt ?? pos + node.nodeSize;
    editor
      .chain()
      .focus()
      .insertSyncedBlock(
        {
          sourceBlockId: sourceId,
          sourcePageId: pageId,
          content: sourceContent ?? JSON.stringify(node.toJSON()),
        },
        { at },
      )
      .run();
    toast.success(t(locale, "syncedCopyCreated"));
  };

  /**
   * Delete the block under the menu and offer a Notion-style Undo affordance.
   * Undo goes through the history extension when it is registered; with
   * history disabled (collaborative sessions) it re-inserts the captured
   * block at its original path from the doc-level snapshot instead.
   */
  const remove = () => {
    if (pos === null) return;
    if (box) return editRows(editor.view,box,"delete");
    if (range) {
      applyBlockAction(editor.view, "delete", range);
      editor.view.focus();
      return;
    }
    const deletion = snapshotBlockDeletion(editor.state.doc, pos);
    editor.chain().focus().setNodeSelection(pos).deleteSelection().run();
    if (!deletion) return;
    toast.success(t(locale, "blockDeleted"), {
      duration: 8000,
      action: { label: t(locale, "undo"), onClick: () => undoDeletion(deletion) },
    });
  };

  const undoDeletion = (deletion: BlockDeletion) => {
    const names = editor.extensionManager.extensions.map((extension) => extension.name);
    if (canUndoViaHistory(names) && editor.can().undo()) {
      editor.chain().focus().undo().run();
      return;
    }
    // History is disabled (collaboration): restore from the doc-level
    // snapshot, re-inserting the block at its original (clamped) path.
    const restored = restoreBlockDeletion(editor.getJSON() as unknown as BlockDoc, deletion);
    editor.chain().focus().setContent(restored, { emitUpdate: true }).run();
  };

  /** A row peek shares its database's URL. Always use the actual editor
   * document as the owner, and give legacy blocks a stable id on demand. */
  const copyLinkAt = useCallback(async (pos:number) => {
    if (!editable || editor.isDestroyed) return;
    const id = ensureBlockAnchor(editor, pos);
    if (!id) { toast.error("This block does not have a link."); return; }
    const url = buildBlockDeepLink(pageId, id, { origin: location.origin, workspaceSlug });
    try {
      // Start the clipboard write in the click gesture for WebKit.
      await navigator.clipboard.writeText(url);
      if (await flush()) toast.success(t(locale, "copied"));
      else toast.error(t(locale, "saveFailed"));
    } catch {
      toast.error("Could not copy the block link.");
    }
  },[editor,editable,flush,pageId,workspaceSlug,locale]);
  const copyLink=()=>{if(pos!==null)void copyLinkAt(pos)};
  useEffect(()=>{
    if(!editable||editor.isDestroyed)return;
    const root=editor.view.dom;
    const shortcut=(event:KeyboardEvent)=>{
      if(event.defaultPrevented||event.isComposing||event.keyCode===229||event.repeat||editor.isDestroyed||
        !editor.isEditable||editor.view.composing||!(event.metaKey||event.ctrlKey)||event.altKey||
        (event.target instanceof Element && event.target.closest("input,textarea,select,[contenteditable=false]")))return;
      const key=event.key.toLowerCase();
      if(!template && key==="l" && !event.shiftKey && event.metaKey&&event.ctrlKey){
        const { $from }=editor.state.selection;
        void copyLinkAt($from.depth ? $from.before(1):$from.pos);
      } else if(key==="p" && event.shiftKey&&canTransfer && !(editor.state.selection instanceof MarqueeRows)){
        requestMove(editor,getBlockRange?.() ?? range);
      } else if(key==="j"&&!event.shiftKey&&onWrite) {
        // A selected passage belongs to inline editing. With only a caret,
        // let the workspace open the page conversation instead.
        if(editor.state.selection.empty&&!getBlockRange?.()&&!range)return;
        onWrite();
      } else return;
      event.preventDefault();
      event.stopPropagation();
    };
    root.addEventListener("keydown",shortcut,true);
    return ()=>root.removeEventListener("keydown",shortcut,true);
  },[copyLinkAt,onWrite,editor,editable,canTransfer,range,getBlockRange,template]);

  // Leave the editor and its shortcuts mounted, but only build the menu
  // on first use. Keep it mounted after close for Radix focus restoration.
  if (target === undefined) {
    return <div onContextMenuCapture={onContextMenu} className="relative">{children}</div>;
  }

  /**
   * Copy the block under the menu — or every top-level block the current
   * selection spans — as Markdown. Delegates to `selectionToMarkdown` in
   * `src/lib/markdown.ts`, the same serializer the export path uses, so the
   * clipboard reads exactly like the exported page (nested lists/quotes/tables
   * included). A right-click leaves a node selection on the block, so the range
   * is normally that one block; a wider text selection copies its range. Empty
   * output (a blank block) reports instead of writing an empty clipboard.
   */
  const copyMarkdown = async () => {
    const { doc, selection } = editor.state;
    const { from, to } = (range && selectedBlocks(editor.state, range)) || selection;
    const blocks: RichBlock[] = box ? box.content().content.toJSON() : [];
    const list = !box && !range && pos !== null && listForRow(doc, pos);
    if (list) blocks.push(list.toJSON());
    let start = 0;
    for (let i = 0; !box && !list && i < doc.childCount; i += 1) {
      const child = doc.child(i);
      const end = start + child.nodeSize;
      const inRange =
        from === to ? start <= from && from < end : end > from && start < to;
      if (inRange) blocks.push(child.toJSON() as RichBlock);
      start = end;
    }
    if (blocks.length === 0 && pos !== null) {
      const node = nodeAtOffset(doc, pos);
      if (node) blocks.push(node.toJSON() as RichBlock);
    }
    const markdown = selectionToMarkdown(blocks);
    if (blocks.length === 0 || markdown.trim() === "") {
      toast.error(t(locale, "nothingToWorkWith"));
      return;
    }
    try {
      await navigator.clipboard.writeText(markdown);
      toast.success(t(locale, "copiedWord"));
    } catch {
      toast.error(zh ? "无法复制 Markdown" : "Could not copy Markdown");
    }
  };

  const paint = (value: string | null, kind: "text" | "highlight" | "background") => {
    if (pos === null) return;
    if (kind === "background") {
      // Block-level tint: set the attribute on the block the menu opened on.
      // `pos` already points at that block's start (resolveBlock rounds there).
      const node = nodeAtOffset(editor.state.doc, pos);
      if (!node || !(BLOCK_COLOR_TYPES as readonly string[]).includes(node.type.name)) {
        return;
      }
      const at = pos;
      rememberPaint("background",value);
      const attrs = { ...node.attrs, blockColor: value };
      editor
        .chain()
        .focus()
        .command(({ tr }) => {
          tr.setNodeMarkup(at, undefined, attrs);
          return true;
        })
        .run();
      return;
    }
    const range = innerRange(pos);
    if (!range) return;
    rememberPaint(kind,value);
    const chain = editor.chain().focus().setTextSelection(range);
    if (kind === "text") {
      if (value) chain.setColor(value).run();
      else chain.unsetColor().run();
    } else if (value) {
      chain.setHighlight({ color: value }).run();
    } else {
      chain.unsetHighlight().run();
    }
  };

  /**
   * Merge `patch` into the code block under the menu, preserving every other
   * attribute. Mirrors the block-background path in {@link paint}: a node
   * markup transaction keeps the node selection and the inline content, and it
   * writes exactly the attributes the code-block node view reads
   * (`lineNumbers`, `caption`). No-op unless the block is still a `codeBlock`.
   */
  const setCodeBlockAttr = (patch: Record<string, unknown>) => {
    if (pos === null) return;
    const node = nodeAtOffset(editor.state.doc, pos);
    if (!node || node.type.name !== "codeBlock") return;
    const at = pos;
    const attrs = { ...node.attrs, ...patch };
    editor
      .chain()
      .focus()
      .command(({ tr }) => {
        tr.setNodeMarkup(at, undefined, attrs);
        return true;
      })
      .run();
  };

  const showCaption=()=>{
    if(pos===null||editor.isDestroyed||!editor.isEditable)return;
    relinquish.current=true;
    const captured=editor.state.doc.nodeAt(pos);
    requestAnimationFrame(()=>{
      if(!editor.isDestroyed&&editor.state.doc.nodeAt(pos)===captured)editCodeCaption(editor,pos);
    });
  };

  const copyCode=async()=>{
    if(pos===null||editor.isDestroyed)return;
    const node=nodeAtOffset(editor.state.doc,pos);
    if(node?.type.name!=="codeBlock")return;
    try{
      await navigator.clipboard.writeText(node.textContent);
      toast.success(t(locale,"copied"));
    }catch{toast.error(zh?"无法复制代码":"Could not copy code");}
  };

  const formatCode=async()=>{
    if(pos===null||editor.isDestroyed||!editor.isEditable)return;
    const node=nodeAtOffset(editor.state.doc,pos);
    if(node?.type.name!=="codeBlock")return;
    const parser=parserForBlock(node.attrs.language);
    if(!parser||!node.textContent.trim())return;
    const result=await formatBlockInWorker({parser,text:node.textContent});
    if(editor.isDestroyed||!editor.isEditable)return;
    if("error" in result){
      toast.error(result.error==="size"?(zh?"代码超过 128 KB":"Code exceeds 128 KB"):
        result.error==="invalid"?(zh?"请先检查代码语法":"Check the syntax before formatting"):
        (zh?"暂时无法格式化代码":"Formatting is unavailable"));
      return;
    }
    if(node.textContent===result.formatted)return;
    // Identity also protects the case where the original block was deleted
    // and replaced by a different one in the same position.
    if(nodeAtOffset(editor.state.doc,pos)!==node){
      toast(zh?"代码已更新，跳过本次格式化":"Code changed while formatting. Your latest edit was kept.");
      return;
    }
    const tr=closeHistory(editor.state.tr);
    editor.view.dispatch(tr.insertText(result.formatted,pos+1,pos+node.nodeSize-1));
  };

  const move = (direction: -1 | 1) => {
    if (pos === null || editor.isDestroyed || !editor.isEditable) return;
    if (box) return editRows(editor.view,box,direction===-1?"up":"down");
    applyBlockAction(editor.view, direction === -1 ? "up" : "down", range, paintBlockRange, pos);
    editor.view.focus();
  };

  const aiSkill = (id: AiSkillId, options?: AiSkillRunOptions) => {
    if (pos === null) return;
    const target = blockSkillTarget(editor, pos);
    if (!target) {
      toast.error(t(locale, "nothingToWorkWith"));
      return;
    }
    const skill = AI_SKILLS.find((candidate) => candidate.id === id);
    if (!skill) return;
    const doc = editor.state.doc;
    startTransition(async () => {
      const result = await runAiSkill(id, target.text, workspaceId, options, locale);
      if (editor.isDestroyed || !editor.isEditable || !editor.state.doc.eq(doc)) {
        toast.error("The document changed. Select the text again to retry.");
        return;
      }
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      const mode = aiInsertMode({
        skillId: id,
        replacesSelection: result.replacesSelection,
        scope: target.scope,
      });
      if (!applySkillResult(editor, { target, mode, text: result.text })) {
        toast.error(t(locale, "aiRequestFailed"));
        return;
      }
      toast.success(locale.startsWith("zh") ? "已应用“" + desktopLabel(locale, skill.label) + "”" : skill.label + " applied");
    });
  };

  /**
   * Run a skill on the whole page instead of the block under the menu. The
   * result appends at the end of the document, so "Summarize page" /
   * "Translate page" can never overwrite the page they describe.
   */
  const aiPageSkill = (id: AiSkillId, options?: AiSkillRunOptions) => {
    const target = pageSkillTarget(editor);
    if (!target) {
      toast.error(t(locale, "nothingToWorkWith"));
      return;
    }
    const skill = AI_SKILLS.find((candidate) => candidate.id === id);
    if (!skill) return;
    const doc = editor.state.doc;
    startTransition(async () => {
      const result = await runAiSkill(id, target.text, workspaceId, options, locale);
      if (editor.isDestroyed || !editor.isEditable || !editor.state.doc.eq(doc)) {
        toast.error("The document changed. Select the text again to retry.");
        return;
      }
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      const mode = aiInsertMode({
        skillId: id,
        replacesSelection: result.replacesSelection,
        scope: target.scope,
      });
      if (!applySkillResult(editor, { target, mode, text: result.text })) {
        toast.error(t(locale, "aiRequestFailed"));
        return;
      }
      toast.success(locale.startsWith("zh") ? "已应用“" + desktopLabel(locale, skill.label) + "”" : skill.label + " applied");
    });
  };

  const comment = () => {
    const node = pos === null ? null : nodeAtOffset(editor.state.doc, pos);
    const blockId = pos === null ? undefined : ensureBlockAnchor(editor, pos);
    const detail:CommentRequest=blockId?blockComment(editor.state.doc,blockId,pageId):{pageId,quote:(node?.textContent??"").trim().slice(0,300)};
    window.dispatchEvent(new CustomEvent(COMMENT_EVENT, { detail: {...detail,pageId} }));
  };

  const selectedNode = pos === null ? null : nodeAtOffset(editor.state.doc, pos);
  const convertLink = () => {
    if (pos === null || multiple || editor.isDestroyed || !editor.isEditable || !selectedNode ||
        nodeAtOffset(editor.state.doc, pos) !== selectedNode || isSuggesting(editor.state)) return null;
    return selectedNode.type.name === "bookmark" && typeof selectedNode.attrs.url === "string"
      ? changeLinkStyle(editor.state, pos, selectedNode.attrs.url, location.origin, "link")
      : bookmarkForLine(editor.state, pos);
  };
  const toLink = selectedNode?.type.name === "bookmark";
  const linkAction = convertLink() ? {
    label: toLink ? (zh ? "显示为网址" : "Display as URL") : (zh ? "转为书签" : "Turn into bookmark"),
    icon: toLink ? Link2 : Bookmark,
    keywords: "link bookmark url 书签 链接 网址",
    run: () => {
      const tr = convertLink();
      if (tr) editor.view.dispatch(tr);
    },
  } : null;
  const child = multiple ? null : childPageRow(selectedNode, pages, pageId);
  const paintable = blockPaintOptions(selectedNode);
  const isEquation =
    selectedNode?.type.name === "inlineMath" || selectedNode?.type.name === "blockMath";

  const isTable=selectedNode?.type.name==="table";
  const tableItems=isTable&&pos!==null&&!multiple ? tableActions(editor,{pos,node:selectedNode},pageId,
    !template&&canTransfer&&!isSuggesting(editor.state)?workspaceId:undefined,zh,flush):[];
  const isCodeBlock=selectedNode?.type.name==="codeBlock";
  const language=isCodeBlock?String(selectedNode.attrs.language??""):"";
  const codeActions=isCodeBlock?[
    {label:t(locale,"codeCaption"),keywords:"caption description 题注 说明",icon:Captions,run:showCaption,keys:isMac?"⌘⌥M":"Ctrl+Alt+M"},
    {label:t(locale,"copyCode"),keywords:"copy code source 复制代码",icon:CopyPlus,run:copyCode},
    {label:zh?"自动换行":"Wrap code",keywords:"wrap lines 换行",icon:CornerDownLeft,run:()=>setCodeBlockAttr({wrap:!selectedNode.attrs.wrap}),toggle:!!selectedNode.attrs.wrap},
    ...(parserForBlock(language)?[{label:zh?"格式化代码":"Format code",keywords:"format prettify 格式化",icon:Zap,run:formatCode,disabled:!selectedNode.textContent.trim()}]:[]),
    {label:t(locale,"codeLineNumbers"),keywords:"line numbers 行号",icon:ListOrdered,run:()=>setCodeBlockAttr({lineNumbers:!selectedNode.attrs.lineNumbers}),toggle:!!selectedNode.attrs.lineNumbers},
  ]:[];
  const languageLabel=zh?"语言":"Language";
  const languages=isCodeBlock&&<DropdownMenuSub>
    <DropdownMenuSubTrigger><Braces/>{languageLabel}</DropdownMenuSubTrigger>
    <DropdownMenuSubContent className="code-language-menu" sideOffset={-3} collisionPadding={9}>
      <CodeLanguageMenu language={language} locale={locale} onChange={value=>{
        rememberCodeLanguage(value);
        setCodeBlockAttr({language:value});
      }}/>
    </DropdownMenuSubContent>
  </DropdownMenuSub>;

  const whole = pos !== null && range ? selectedBlocks(editor.state, range) : null;
  const selection = box ? {nodes: box.content().content.content} : whole;
  const palette = multiple && selection ? {
    text: selection.nodes.some(node => !node.isAtom && blockPaintOptions(node).text),
    background: selection.nodes.some(node => "blockColor" in node.attrs),
  } : null;
  const paintSelection = (kind: Paint["kind"], value: string | null) => {
    const color = parsePaint(kind,value);
    if (!color || editor.isDestroyed || !editor.isEditable || editor.view.composing ||
        (box ? editor.state.selection !== box : !range)) return;
    const tr = repeatPaint(editor.state, color, range);
    if (tr) {
      rememberPaint(kind,value);
      editor.view.dispatch(tr);
    }
    editor.view.focus();
  };
  const rowItem=selectedNode?.type.name==="listItem"||selectedNode?.type.name==="taskItem";
  const currentType = selectedNode && !isTable && !toLink
    ? blockTypeOfNode(rowItem&&pos!==null?editor.state.doc.resolve(pos).parent.type.name:selectedNode.type.name,selectedNode.attrs)
    : null;
  const numbered=currentType==="numberedList";
  const markerNames=zh?
    {"decimal":"数字","lower-alpha":"字母","lower-roman":"罗马数字",disc:"实心圆",circle:"空心圆",square:"方块"}:
    {"decimal":"Numbers","lower-alpha":"Letters","lower-roman":"Roman numerals",disc:"Disc",circle:"Circle",square:"Square"};
  const quote=selectedNode?.type.name==="blockquote";
  const markerLabel=quote?(zh?"引用大小":"Quote size"):(zh?"列表格式":"List format");
  const markerChoices=quote&&pos!==null&&!multiple?
    [null,"large"].map(size=>({
      label:size?(zh?"大号":"Large"):(zh?"默认":"Default"),keywords:markerLabel+" quote size 引用大小",icon:QuoteIcon,
      active:(selectedNode.attrs.size??null)===size,
      run:()=>{
        if(editor.isDestroyed||!editor.isEditable||nodeAtOffset(editor.state.doc,pos)!==selectedNode||size===selectedNode.attrs.size)return;
        editor.view.dispatch(closeHistory(editor.state.tr).setNodeMarkup(pos,undefined,{...selectedNode.attrs,size}));
      },
    })):selectedNode?.type.name==="listItem"&&pos!==null&&!multiple&&
    (numbered||currentType==="bulletedList")?
      [null,...(numbered?orderedMarkers:bulletMarkers)].map(value=>({
        label:value?markerNames[value]:zh?"默认":"Default",keywords:markerLabel+" list format 列表格式",
        icon:numbered?ListOrdered:List,active:listMarker(selectedNode.attrs.listFormat)===value,
        run:()=>{
          if(editor.isDestroyed||!editor.isEditable)return;
          const tr=formatListItem(editor.state,pos,selectedNode,value);
          if(tr)editor.view.dispatch(tr);
        },
      })):[];
  const MarkerIcon=quote?QuoteIcon:numbered?ListOrdered:List;
  const allowed = new Set<BlockType>(
    multiple ? (selection?.nodes.every(node=>node.isTextblock||["taskList","bulletList","orderedList"].includes(node.type.name))
      ? ALL_TARGET_TYPES.filter(type=>numberTargets[type]!==undefined):[]) :
    !currentType ? [] : child || selectedNode?.attrs.toggleHeading ? ALL_TARGET_TYPES : allowedTargets(currentType),
  );

  const count = box ? box.rows().length : whole?.nodes.reduce<number>(
    (sum, node) => sum + (isList(node) ? node.childCount : 1), 0,
  );
  const term = filter.trim().toLowerCase();
  const matches = (...labels: string[]) => !term || labels.some(label => label.toLowerCase().includes(term));
  const sourceLine = onTurnPage && pos!==null && !multiple && selectedNode ? lineTitle(selectedNode.toJSON()) : null;
  const pageOption = onTurnPage && pos!==null && sourceLine!==null && matches("page in","turn into","页面","转换") ? <>
    <DropdownMenuItem onSelect={()=>onTurnPage(pos)}>
      <FilePlus className="size-4 text-muted" />{desktopLabel(locale,"Page")}
    </DropdownMenuItem>
    {sourceLine&&<TurnPagePicker pageId={pageId} locale={locale} choose={destination=>onTurnPage(pos,destination)}/>}
  </>:null;
  const headingOptions = !multiple && pos !== null && selectedNode?.isTextblock
    ? TOGGLE_LEVELS.map(level => {
        if (selectedNode.attrs.toggleHeading && selectedNode.attrs.level === level) return null;
        const label = desktopLabel(locale, "Toggle heading " + level);
        return matches(label, "toggle heading " + level, "turn into 转换") ? (
          <DropdownMenuItem key={"toggle-heading-" + level} onSelect={() =>
            editor.chain().focus().setNodeSelection(pos).command(prepareTransform).command(formatHeading(level, true)).run()}>
            {label}
          </DropdownMenuItem>
        ) : null;
      }) : null;
  const canMove = (step: 1 | -1) => {
    if (box) {
      const { $from, $to } = box.edges;
      if ($from.depth > 1 && $from.sameParent($to))
        return step < 0 ? $from.index() > 0 : $to.index() < $to.parent.childCount;
      return step < 0 ? $from.pos > $from.depth : $to.pos + $to.depth < $to.doc.content.size;
    }
    return whole
      ? (step === -1 ? whole.first > 0 : whole.last + 1 < whole.parent.childCount)
      : pos !== null && !!blockMove(editor.state.doc, pos, step);
  };
  const transfer = () => {
    if (pos !== null && canTransfer) requestMove(editor, range, pos);
  };
  const moveLabel = locale.startsWith("zh") ? "移动到" : "Move to";
  const nesting = pos===null || (!term && !multiple && !rowItem) ? [] : [false,true].flatMap(lift=>{
    if(!(box ? indentRows(editor.state,box,lift) : indentBlocks(editor.state,lift,range,pos)))return [];
    const label=lift?(locale.startsWith("zh")?"减少缩进":"Unindent"):(locale.startsWith("zh")?"增加缩进":"Indent");
    return [{label,keywords: lift?"outdent unindent 减少缩进":"indent tab 增加缩进",icon:lift?IndentDecrease:IndentIncrease,
      run:()=>{
        if(editor.isDestroyed||!editor.isEditable||(!range && nodeAtOffset(editor.state.doc,pos)!==selectedNode))return;
        if (box) return editRows(editor.view, box, { lift });
        const transaction=indentBlocks(editor.state,lift,range,pos);
        if(transaction)editor.view.dispatch(transaction);
        editor.view.focus();
      },keys:lift?"⇧ Tab":"Tab"}];
  });
  const key=(mac:string,other:string)=> isMac ? mac:other;
  const present=()=>{
    if(pos===null||editor.isDestroyed)return;
    relinquish.current=true;
    presentPage(pageId,editor.state.doc.resolve(pos).index(0));
  };
  const ask=(suggest:boolean)=>{
    if(!onWrite||pos===null||editor.isDestroyed||!selectedNode)return;
    relinquish.current=true;
    if(selectedNode.isTextblock) {
      editor.chain().setTextSelection({from:pos+1,to:pos+1+selectedNode.content.size}).setMeta(selectionMenuKey,"hide").run();
    }
    if(suggest){
      suggestSelection(editor);
    }else onWrite();
  };
  const presentLabel=zh?"从这里演示":"Present from here";
  const askLabel=zh?"询问 AI":"Ask AI";
  const suggestLabel=selectedNode&&isSuggesting(editor.state) ? (zh ? "退出建议模式" : "Stop suggesting") : desktopLabel(locale,"Suggest edits");
  const canSuggest=!!(onWrite && (isTable || rowItem || quote || selectedNode?.type.name === "tabSet" || (selectedNode?.isTextblock&&selectedNode.textContent.trim())));
  const typeLabel=child ? desktopLabel(locale, "Page") : isTable ? t(locale,"blockTable") : selectedNode?.type.name==="tabSet" ? desktopLabel(locale,"Tabs") : currentType && TURN_TARGET_LABELS[currentType] ? t(locale,TURN_TARGET_LABELS[currentType]!) :
    selectedNode?.type.name==="interactiveVisual"?String(selectedNode.attrs.kind??"").toUpperCase():(zh?"内容块":"Block");
  const iconAction = selectedNode?.type.name==="callout"&&pos!==null&&!multiple?{
    label:zh?"编辑图标":"Edit icon",keywords:"edit icon emoji callout 图标 表情",icon:Smile,
    run:()=>{
      if(editor.isDestroyed||!editor.isEditable)return;
      const dom=editor.view.nodeDOM(pos);
      if(!(dom instanceof HTMLElement))return;
      // Wait for Radix to release the menu's focus lock. Its final focus
      // event would dismiss a popover opened in the same click.
      openAfterClose.current=()=>dom.querySelector<HTMLButtonElement>("[data-edit-callout]")?.click();
    },
  }:null;
  // Keep secondary commands searchable without a second menu in the
  // attribution footer. Avoid building the whole list while the menu is idle.
  const writing = (label: string, run: () => void, suffix = "") => ({
    label: desktopLabel(locale, label) + suffix,
    keywords: "writing tools 写作工具 " + label,
    icon: Sparkles,
    run,
  });
  const writingActions = !term || multiple ? [] : [
    ...aiSkillMenuEntries().flatMap(entry => entry.kind === "translate"
      ? entry.locales.flatMap(({ code, label }) => [
          writing(entry.label, () => aiSkill("translate", { targetLocale: code }), " · " + label),
          writing("Translate page", () => aiPageSkill("translate", { targetLocale: code }), " · " + label),
        ])
      : [writing(entry.label, () => aiSkill(entry.id))]),
    writing("Summarize page", () => aiPageSkill("summarize")),
    writing("Continue page", () => aiPageSkill("continue")),
  ];
  const searchedActions = !term && !multiple ? [] : [
    ...(linkAction ? [linkAction] : []),
    ...(iconAction?[iconAction]:[]),
    ...tableItems,
    ...markerChoices,
    ...(!multiple?codeActions:[]),
    ...nesting,
    ...(!box && canTransfer ? [{ label: moveLabel, keywords: "move to page moveto 移动到 页面", icon: CornerUpRight, run: transfer }] : []),
    { label: t(locale, "duplicate"), keywords: "duplicate copy 复制", icon: Copy, run: duplicate, shortcut: "duplicate-block" },
    { label: t(locale, "moveUp"), keywords: "move up 上移", icon: ArrowUp, run: () => move(-1), disabled: !canMove(-1) },
    { label: t(locale, "moveDown"), keywords: "move down 下移", icon: ArrowDown, run: () => move(1), disabled: !canMove(1) },
    { label: desktopLabel(locale, "Copy as Markdown"), keywords: "copy markdown 复制", icon: ClipboardCopy, run: copyMarkdown },
    ...(!multiple && !template ? [
      { label: t(locale, "copyLinkToBlock"), keywords: "copy link 链接", icon: Link2, run: copyLink },
      { label: t(locale, "comment"), keywords: "comment 评论", icon: MessageSquare, run: comment },
      { label:presentLabel,keywords:"present slides presentation 演示 幻灯片",icon:Presentation,run:present,keys:key("⌘⌥P","Ctrl+Alt+P") },
      ...(onWrite?[{label:askLabel,keywords:"ask ai 人工智能",icon:Sparkles,run:()=>ask(false),keys:key("⌘J","Ctrl+J")}]:[]),
      ...(canSuggest?[{label:suggestLabel,keywords:"suggest edits 修改 建议",icon:MessageSquare,run:()=>ask(true),keys:key("⌘⇧⌥X","Ctrl+Shift+Alt+X")}]:[]),
      { label: t(locale, "createSyncedCopy"), keywords: "sync 同步", icon: Layers, run: createSyncedCopy },
    ] : []),
    ...writingActions,
    { label: t(locale, "delete"), keywords: "delete remove 删除", icon: Trash2, run: remove },
  ].filter(action => matches(action.label, action.keywords));

  return (
    <div onContextMenuCapture={onContextMenu} className="relative">
      {children}
      {/* The anchor span below is `position: fixed` at the pointer, so it has to
          be a child of <body>: an ancestor with a `transform` (the editor animates
          blocks) would make "fixed" mean "fixed inside that ancestor", and the menu
          would open away from the click. */}
      <FloatingLayer>
      <DropdownMenu open={open && pos !== null} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden
            className="fixed h-0 w-0"
            style={{ left: point.x, top: point.y }}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="block-action-menu w-64"
          side={point.fromHandle ? "left" : "right"} align={point.fromHandle ? "center" : "start"}
          sticky="always" sideOffset={point.fromHandle ? 3 : 0} collisionPadding={{top:46,bottom:8,left:8,right:8}}
          onEscapeKeyDown={(event) => {
            if (keepOpenDuringComposition(event)) return;
            restoreOnEscape.current = true;
            cancel(false);
          }}
          onPointerDownOutside={() => cancel(true)}
          onCloseAutoFocus={event => {
            event.preventDefault();
            previous.current = null;
            const pending=openAfterClose.current;
            openAfterClose.current=null;
            if(pending){relinquish.current=false;requestAnimationFrame(pending);return;}
            if (relinquish.current) {relinquish.current=false;return}
            if (!editor.isDestroyed &&
                !document.querySelector('[role=dialog][data-state=open]:not([data-center-peek])')) editor.view.focus();
          }}>
          <div className="block-action-search">
            <label>
              <input ref={search} value={filter} placeholder={desktopLabel(locale, "Search actions…")} aria-label={desktopLabel(locale, "Search block actions")}
                onChange={event => setFilter(event.target.value)}
                onKeyDown={event => {
                  if (event.key === "Escape" && !event.nativeEvent.isComposing) return;
                  event.stopPropagation();
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return;
                  event.preventDefault();
                  const entries = event.currentTarget.closest('[role=menu]')?.querySelectorAll<HTMLElement>(
                    '[role=menuitem]:not([data-disabled])',
                  );
                  const item = entries?.[event.key === "ArrowUp" ? entries.length - 1 : 0];
                  if (event.key === "Enter") item?.click();
                  else item?.focus();
                }} />
            </label>
            {!term && <small>{multiple && selection ? (zh ? "已选中 "+count+" 个内容块" : count+(count===1?" block selected":" blocks selected")) : typeLabel}</small>}
          </div>
          {term || multiple ? (
            <div className="block-action-results">
              {!multiple&&matches(languageLabel,"language 语言")&&languages}
              {palette && !term && (palette.text || palette.background) && <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <PaintRoller className="size-4 text-muted"/> {t(locale, "colorLabel")}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="block-color-menu scrollbar-thin" sideOffset={-2} collisionPadding={10}>
                  <BlockColorMenu
                    options={palette}
                    isMac={isMac}
                    locale={locale}
                    onPickText={value => paintSelection("text",value)}
                    onPickBackground={value => paintSelection("background",value)}
                    onClearHighlight={() => paintSelection("highlight",null)}
                  />
                </DropdownMenuSubContent>
              </DropdownMenuSub>}
              {searchedActions.map(action => (
                <DropdownMenuItem key={action.label} disabled={"disabled" in action && action.disabled}
                  onSelect={action.run}>
                  <action.icon className="size-4 text-muted" />{action.label}
                  {"keys" in action && typeof action.keys==="string" && <kbd>{action.keys}</kbd>}
                  {"shortcut" in action && action.shortcut && <kbd>{formatShortcut(action.shortcut, { isMac })}</kbd>}
                </DropdownMenuItem>
              ))}
              {multiple && !term && allowed.size>0 && <DropdownMenuSub>
                <DropdownMenuSubTrigger><Type className="size-4 text-muted"/>{t(locale, "turnInto")}</DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  {Array.from(allowed).map(type=>{
                    const digit=numberTargets[type],label=TURN_TARGET_LABELS[type];
                    if(digit===undefined||!label)return null;
                    return <DropdownMenuItem key={type} onSelect={()=>turnInto(type)}>
                      {t(locale,label)}
                      <kbd>{blockShortcut(blockTypesByDigit[digit][0],isMac)}</kbd>
                    </DropdownMenuItem>;
                  })}
                </DropdownMenuSubContent>
              </DropdownMenuSub>}
              {term && ALL_TARGET_TYPES.map(type => {
                const label = TURN_TARGET_LABELS[type];
                if (!label || !allowed.has(type) || !matches(t(locale, label), type, "turn into 转换")) return null;
                return <DropdownMenuItem key={type} onSelect={() => turnInto(type)}>
                  <Type className="size-4 text-muted" /> {t(locale, label)}
                </DropdownMenuItem>;
              })}
              {headingOptions}
              {pageOption}
              {pos!==null && !multiple && matches("block equation","latex","公式") && equationBlock(editor.state,pos) &&
                <DropdownMenuItem onSelect={()=>requestBlockEquation(editor.view,pos)}>
                  <Sigma/> {locale.startsWith("zh")?"块级公式":"Block equation"}
                </DropdownMenuItem>}
              {(palette ? term && palette.background : paintable.background) && BLOCK_COLOR_CATALOGUE.filter(color => matches(color.label, desktopLabel(locale, color.label + " background"), "color background 颜色 背景")).map(color => (
                <DropdownMenuItem key={color.label} onSelect={() => multiple
                  ? paintSelection("background",color.hue) : paint(color.hue, "background")}>
                  <span className="block-swatch" style={{ backgroundColor: color.tint }}>A</span>
                  {desktopLabel(locale, color.label + " background")}
                </DropdownMenuItem>
              ))}
              <div className="block-action-empty">{t(locale, "noResultsDot")}</div>
              {multiple && selection && !term && <>
                <DropdownMenuSeparator/>
                <BlockDetails editor={editor} locale={locale} text={selection.nodes
                  .map(node => node.textBetween(0, node.content.size, "\n")).join("\n")}/>
              </>}
            </div>
          ) : <>
          {currentType && <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Repeat2 className="h-4 w-4 text-muted" /> {t(locale, "turnInto")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="selection-turn scrollbar-thin" sideOffset={-2}>
              {pos!==null&&<TurnChoices editor={editor} locale={locale} pageId={pageId} at={pos} current={child ? "page" : currentType}
                allowed={allowed} convert={turnInto} extras create={onTurnPage?destination=>onTurnPage(pos,destination):undefined}/>}
            </DropdownMenuSubContent>
          </DropdownMenuSub>}

          {selectedNode && !isCodeBlock && !isTable && (paintable.text || paintable.background) && <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <PaintRoller className="h-4 w-4 text-muted" /> {t(locale, "colorLabel")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="block-color-menu scrollbar-thin" sideOffset={-2} collisionPadding={10}>
              <BlockColorMenu
                node={selectedNode}
                isMac={isMac}
                locale={locale}
                onPickText={(value) => paint(value, "text")}
                onPickBackground={(value) => paint(value, "background")}
                onClearHighlight={() => paint(null, "highlight")}
              />
            </DropdownMenuSubContent>
          </DropdownMenuSub>}

          {markerChoices.length>0&&<DropdownMenuSub>
            <DropdownMenuSubTrigger data-list-menu=""><MarkerIcon/>{markerLabel}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="list-format-options" sideOffset={-2} collisionPadding={10}>
              <small>{markerLabel}</small>
              {markerChoices.map(item=><DropdownMenuItem key={item.label} onSelect={item.run}
                data-current={item.active||undefined}>{item.label}</DropdownMenuItem>)}
            </DropdownMenuSubContent>
          </DropdownMenuSub>}
          {linkAction && <DropdownMenuItem onSelect={linkAction.run}>
            <linkAction.icon />{linkAction.label}
          </DropdownMenuItem>}
          {nesting.map(action=><DropdownMenuItem key={action.label} onSelect={action.run}>
            <action.icon/>{action.label}<kbd>{action.keys}</kbd>
          </DropdownMenuItem>)}
          {iconAction&&<DropdownMenuItem onSelect={iconAction.run}><Smile/>{iconAction.label}</DropdownMenuItem>}
          {tableItems.map(action=><DropdownMenuItem key={action.label} onSelect={action.run}
            disabled={"disabled" in action&&action.disabled} aria-label={action.label}>
            <action.icon/>{action.label}
            {"toggle" in action&&<span aria-hidden className="code-action-switch" data-on={action.toggle}/>}
          </DropdownMenuItem>)}
          {codeActions.map((action,index)=><Fragment key={action.label}>
            <DropdownMenuItem onSelect={action.run} disabled={"disabled" in action&&action.disabled}
              aria-label={action.label} data-testid={action.icon===ListOrdered?"code-line-numbers":undefined}>
              <action.icon/>{action.label}
              {"keys" in action&&<kbd>{action.keys}</kbd>}
              {"toggle" in action&&<span aria-hidden className="code-action-switch" data-on={action.toggle}/>}
            </DropdownMenuItem>
            {index===2&&languages}
          </Fragment>)}
          <DropdownMenuSeparator />

          {isEquation && pos !== null && (
            <DropdownMenuItem
              onSelect={() => {
                const node = nodeAtOffset(editor.state.doc, pos);
                window.dispatchEvent(
                  new CustomEvent(EQUATION_EVENT, {
                    detail: {
                      kind: node?.type.name === "blockMath" ? "block" : "inline",
                      latex: String(node?.attrs?.latex ?? ""),
                      pos,
                    },
                  }),
                );
              }}
            >
              <Sigma className="h-4 w-4 text-muted" /> {t(locale, "editEquation")}
            </DropdownMenuItem>
          )}

          {!template && <><DropdownMenuItem onSelect={copyLink}>
            <Link2/>{t(locale,"copyLinkToBlock")}
            {isMac&&<kbd>⌘⌃L</kbd>}
          </DropdownMenuItem></>}
          <DropdownMenuItem onSelect={duplicate}>
            <Copy/>{t(locale,"duplicate")}<kbd>{formatShortcut("duplicate-block",{isMac})}</kbd>
          </DropdownMenuItem>
          {canTransfer&&<DropdownMenuItem onSelect={transfer}>
            <CornerUpRight/>{moveLabel}<kbd>{key("⌘⇧P","Ctrl+Shift+P")}</kbd>
          </DropdownMenuItem>}
          <DropdownMenuItem onSelect={remove} data-command="delete">
            <Trash2/>{t(locale,"delete")}<kbd>Del</kbd>
          </DropdownMenuItem>
          {!template && <><DropdownMenuSeparator/>
          <DropdownMenuItem onSelect={comment}>
            <MessageSquare/>{t(locale,"comment")}<kbd>{key("⌘⇧M","Ctrl+Shift+M")}</kbd>
          </DropdownMenuItem>
          {canSuggest&&<DropdownMenuItem data-command="suggest" onSelect={()=>ask(true)}>
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M13 3H3a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h2v4l4-4h7a1 1 0 0 0 1-1V8M9 10l9-9"/>
            </svg>
            {suggestLabel}<kbd>{key("⌘⇧⌥X","Ctrl+Shift+Alt+X")}</kbd>
          </DropdownMenuItem>}
          <DropdownMenuSeparator/>
          <DropdownMenuItem data-command="present" onSelect={present}>
            <Presentation/>{presentLabel}<span className="block-action-beta">Beta</span><kbd>{key("⌘⌥P","Ctrl+Alt+P")}</kbd>
          </DropdownMenuItem><DropdownMenuSeparator/></>}
          {onWrite&&<DropdownMenuItem data-command="ask" onSelect={()=>ask(false)}>
            <Sparkles/>{askLabel}<kbd>{key("⌘J","Ctrl+J")}</kbd>
          </DropdownMenuItem>}
          {!template&&skillMenu.commands.length>0&&pos!==null&&(range||selectedNode?.textContent.trim())&&(
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Zap className="size-4 text-muted"/>{locale.startsWith("zh")?"技能":"Skills"}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-60 max-h-80 overflow-auto scrollbar-thin">
                <SkillRows commands={skillMenu.commands} choose={s=>skillMenu.apply(s,range?undefined:{block:pos})}/>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          {selectedNode && <>
            <DropdownMenuSeparator/>
            <BlockDetails editor={editor} locale={locale} text={child?.title ?? selectedNode.textContent}/>
          </>}
          </>}
        </DropdownMenuContent>
      </DropdownMenu>
      </FloatingLayer>

    </div>
  );
}

// The page header has already loaded the revision metadata. Do not fetch a
// second copy when opening a block menu, or attribute a page edit to a block.
function BlockDetails({editor,locale,text}:{editor:Editor;locale:string;text:string}){
  const zh=locale.startsWith("zh");
  const title=editor.view.dom.closest(".document-root")?.querySelector<HTMLElement>("[data-page-updated]");
  const who=title?.dataset.pageEditor,stamp=title?.dataset.pageUpdated;
  const date=stamp?new Date(stamp):null;
  const words=wordCount(text),characters=characterCount(text);
  return <div className="block-action-meta">
    {date&&Number.isFinite(date.getTime())&&<>
      <span>{zh?"最后编辑":"Last edited"}</span>
      {who&&<span className="block-action-author"><i aria-hidden>{Array.from(who)[0]}</i>{who}</span>}
      <time dateTime={stamp}>{date.toLocaleString(zh?"zh-CN":"en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})}</time>
    </>}
    <span>{zh?`${words} 个词，${characters} 个字符`:`${words} ${words===1?"word":"words"}, ${characters} ${characters===1?"character":"characters"}`}</span>
  </div>
}
