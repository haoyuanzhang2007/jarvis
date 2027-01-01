"use client";
import { flushVisuals, hasPendingVisual } from "@/lib/visuals/pending";
import { savedRow } from "@/lib/autofill-rules";

import { blockTypeDigit } from "@/lib/block-type-keys";
import { desktopLabel } from "@/lib/desktop-locale";
import { ChatShare } from "./extensions/chat-share";
import { XPost, importPastedPost } from "./extensions/x-post";
import { conversationLink } from "@/lib/chat-import/share-link";
import { xPostLink } from "@/lib/x-post";
import { clipboardAddress, pastedHref, pasteLink, type PasteTarget } from "./paste-link";
import { PasteLinkMenu } from "./paste-link-menu";
import { separateEdit, separateInsertion } from "./edit-history";
import { linkSelection } from "./link-actions";
import { editorLinkOptions, preserveClipboardMarks } from "./extensions/text-links";
import { commentSelection } from "./comment-selection";
import { blockIdsPluginKey } from "./extensions/block-ids";
import { clipboardSelectionHandlers, selectionBeforeKey, syncNativeSelection, type PendingSelection } from "./live-selection";
import { selectionMenuKey, selectionReference, selectionShortcut } from "./selection-actions";
import { selectionPaintRule, watchTextSelection } from "./text-selection-paint";
import { isFormatRange, watchSelectionMenu } from "./selection-menu-timing";
import { currentLine,turnIntoPage } from "./turn-page";
import { applyBlockType } from "./turn-block";
import { toggleKey } from "./toggle-edit";
import { indentBlocks, exitIndent, listTab } from "./indent-edit";
import { retainPasteAnchor } from "./list-paste";
import { literalPaste, pasteTextLines } from "./literal-paste";
import { pasteClipboardText } from "./clipboard-text";
import { pasteShortcut, takeTextPasteMode } from "./plain-paste-intent";
import { pasteTable } from "./table-clipboard";
import { IndentGroup } from "./extensions/indent-group";
import { TabSet } from "./extensions/tabs";
import { dropIntoPanel } from "./tab-edit";
import { moveInColumns } from "./column-edit";
import { editorTool, EditorTools } from "./tool-recovery";
import { createPortal } from "react-dom";
import { useDiscussionDocument } from "@/components/discussions/document";
import { useRouter } from "next/navigation";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from "react";
import { nodeAtOffset, replacesBlocks } from "./block-target";
import { handleBlockKey, retainBlockSelection } from "./block-command-keys";
import { selectedItem } from "./list-selection";
import { WholeBlockSelection, wholeBlockSelection, resumeAfterBookmark } from "./whole-block-selection";
import { createdBookmarkId } from "./bookmark-preview";
import { copySelectedBlocks, hasUnloadedRows, pasteLocalBlocks } from "./block-clipboard";
import { AgentEdits, externalEdit } from "./extensions/agent-edits";
import { BlockHighlights } from "./extensions/block-highlights";
import { BlockComposition, committedDocument, deleteBlockInput, replaceBlockInput } from "./block-composition";
import { compositionSave } from "./composition-save";
import { compositionContentGuard } from "./composition-content";
import { FindHighlights } from "@/components/editor/extensions/find-highlights";
import { PageFind } from "@/components/editor/page-find";
import { useSkills } from "@/components/skill-context";
import { PageStarter } from "@/components/editor/page-starter";
import { DocumentLead } from "./document-lead";
import { InlineWriter } from "@/components/editor/inline-writer";
import { shouldOpenWriter, writingSession, type WritingSession } from "@/components/editor/writing-session";
import { MentionView } from "@/components/editor/mention-view";
import { followBlock, revealBlock, useBlockNavigation } from "./block-navigation";
import { clickEditorLink } from "./editor-links";
import { trackReadingPosition } from "./reading-position";
import { PageOutline } from "./page-outline";
import { PageRowPreview } from "./page-row-preview";
import { isDesktop } from "@/lib/runtime-mode";
import { documentFeatures } from "./document-features";
import { MIN_WINDOW_BLOCKS } from "@/lib/document-chunks";
import { createBlockWindow } from "./block-window";
import { DocumentContent, prepareDocumentView } from "./document-content";
import { ReactNodeViewRenderer, useEditor, type Editor } from "@tiptap/react";
import { Extension, type JSONContent } from "@tiptap/core";
import { BubbleMenu } from "@tiptap/react/menus";
import { blockMarquee } from "./block-marquee";
import { MarqueeRows, marqueeKey } from "./marquee-rows";
import { extendToRow } from "./row-selection";
import { handleDrags } from "./handle-drag";
import { followDocumentMargins, inDocumentMargin, rowHandleKey } from "./block-gutter";
import { nestedBlockDrag, TABLE_WIDTH_CHANGE } from "./simple-table";
import { createdTableId, editingSimpleCell, tableInputCursor, tableKeySelection } from "./table-navigation";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import TaskList from "@tiptap/extension-task-list";
import { taskItem } from "./extensions/task-item";
import {
  ImageBlock,
} from "@/components/editor/extensions/image-block";
import { MediaSlot } from "./extensions/media-slot";
import { MediaPicker } from "./media-picker";
import { acceptsMedia, mapWhileUploading, placeMedia, type MediaRequest } from "./media-insert";
import { BlockColors } from "@/components/editor/extensions/block-colors";
import { Autocorrect } from "@/components/editor/extensions/autocorrect";
import { preparePageVisuals } from "@/components/visuals/visual-block";
import {PresentationLauncher} from "./presentation-launcher";
import {InteractiveVisual} from "./extensions/interactive-visual";
import { MeetingNotes } from "./extensions/meeting-notes";
import { CalendarBlock } from "@/components/editor/extensions/calendar-block";
import { CodeBlock } from "@/components/editor/extensions/code-block";
import { UmlDiagram } from "@/components/editor/extensions/uml-diagram";
import { DiagramPresenceProvider } from "@/components/editor/diagram-presence";
import { TextStyle } from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import { TableControls } from "./table-controls";
import { CellSelection } from "@tiptap/pm/tables";
import { ListPresentation } from "./extensions/list-presentation";
import { DocumentTableView, TablePresentation } from "./extensions/table-presentation";
import { TableKit } from "@tiptap/extension-table/kit";
import { Mathematics } from "@/components/editor/extensions/math-node";
import { toast } from "sonner";
import { scheduleChanged } from "../database/local-template-clock";
import { contentHashOf } from "@/lib/page-snapshots";
import { SELECTION_CHANGED, notifyPageEdits } from "@/lib/live-pages";
import { conflictEdit } from "./conflict-edit";
import { pageSelection } from "@/lib/agent-selection";
import { registerTransferEditor } from "./transfer-editor";
import { MoveBlocksDialog } from "./move-blocks-dialog";
import { BlockContextMenu } from "@/components/editor/block-context-menu";
import {
  AUTOCORRECT_EVENT,
  COMMENT_ANCHOR_STATE_EVENT,
  COMMENT_JUMP_EVENT,
  COMMENT_JUMP_READY,
  EQUATION_EVENT,
  FOCUS_PAGE_BODY_EVENT,
  MATERIALIZE_BLOCK_EVENT,
  OPEN_BLOCK_PICKER,
  OPEN_BLOCK_MENU,
  OPEN_PAGE_SOURCE_EVENT,
  pageCommandAllowed,
  readAutocorrectPreference,
  type CommentAnchorStateRequest,
  type CommentJumpRequest,
} from "@/lib/editor-events";
const PageSourceDialog = editorTool(
  () => import("@/components/editor/source-dialog").then(mod => mod.PageSourceDialog),
);
const SaveReviewDialog = editorTool(
  () => import("./save-review-dialog").then(mod => mod.SaveReviewDialog),
);
import { useUndoRedo } from "@/components/providers/undo-redo-provider";
import {
  CommentHighlights,
  setActiveCommentHighlight,
  setDraftCommentHighlight,
  setCommentHighlightAnchors,
  type CommentHighlightAnchor,
} from "@/components/editor/extensions/comment-highlights";
import {
  blockContentStart,
  rangeFromAnchor,
  staleAnchorIds,
} from "@/components/editor/comment-anchor";
import { MathAutoDetect, pasteEquation } from "@/components/editor/extensions/math-input";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import {
  type EditorState,
  Plugin,
  Selection,
  type SelectionBookmark,
} from "@tiptap/pm/state";
import { dropCursor } from "@tiptap/pm/dropcursor";
import type { EditorView } from "@tiptap/pm/view";
import { normalizePasteHtml, pastePlan } from "@/lib/paste";
import { analyzeBlockDrop, dropZone } from "@/lib/drag-indent";
import { trackDocumentMotion } from "./document-motion";
import { FLIP_ID_ATTRIBUTE, nearViewport } from "@/lib/layout-shift";
import { dropVerdict } from "@/components/editor/drop-rejection";
import {
  resolveRange,
  type BlockRange as SelectionRange,
} from "@/lib/block-selection";
import { blankClickPlan } from "@/lib/blank-click";
import { restrictCommands } from "@/lib/math-render";
import { createStack, push as pushSnapshot, type UndoStack } from "@/lib/undo-stack";
import {
  assignColor,
  cursorLabel,
  upsertParticipant,
  visibleParticipants,
  type Participant,
} from "@/lib/presence";
import {
  coalesce,
  enqueue,
  markDone,
  markFailed,
  nextBatch,
  type QueuedMutation,
} from "@/lib/offline-queue";
import { initials } from "@/lib/utils";
import { OPTION_FOREGROUND } from "@/components/database/database-types";

/** Clicking an equation anywhere in the document reopens the LaTeX editor. */
const editEquation = (node: { type: { name: string }; attrs: { latex?: string } }, pos: number,owner?:HTMLElement) => {
  window.dispatchEvent(
    new CustomEvent(EQUATION_EVENT, {
      detail: {
        kind: node.type.name === "blockMath" ? "block" : "inline",
        owner,
        latex: node.attrs.latex ?? "",
        pos,
      },
    }),
  );
};
import { actionError, safeAction } from "@/lib/actions-client";
import {
  clearMatchingDraft,
  keepLocalVersion,
  localVersions,
  readDraft,
  writeDraft,
  type RecoverableDraft,
  type DraftSnapshot,
} from "@/lib/draft-store";
import { addressImportedDocument, DocumentParts } from "./document-parts";
import { documentSnapshot, editingDocument, writableEndBlocks } from "./document-snapshot";
import type { DesktopViewType as ViewType } from "@/lib/dashboard";
import { readDesktopDocument, saveDesktopDocument } from "@/lib/desktop-document";
import { PAGE_SAVE_CONFLICT, pageSaveSnapshot, saveInOrder, staleDesktopPage, waitForPageSave } from "@/lib/page-save";
import { createPageAction, getPageContentAction, updatePageAction } from "@/server/actions/pages";
import { createRowAction } from "@/server/actions/database";
import type { NewMentionPage } from "@/lib/mention-trigger";
import { uploadFile } from "@/lib/upload-client";
import { planUploadedAssetRender } from "@/lib/uploaded-media";
import { extractClipboardImageFiles } from "@/lib/clipboard-files";
import { Z } from "@/lib/design-tokens";
import {
  Callout,
  Column,
  Columns,
  TableOfContents,
  Toggle,
  animateTaskTick,
  toggleHeadingPluginKey,
} from "@/components/editor/extensions/custom-blocks";
import { InlineEmoji } from "./extensions/inline-emoji";
import { InlinePicker } from "./inline-picker";
import { Mention } from "@/components/editor/extensions/mention";
import {
  collaborationUrl,
  loadCollaborationSession,
  type CollaborationSession,
} from "@/components/editor/collaboration-session";
import { Bookmark, Embed, MapBlock, PdfPreview } from "@/components/editor/extensions/bookmark";
import { Breadcrumb, type BreadcrumbCrumb } from "@/components/editor/extensions/breadcrumb";
import { PageEmbed } from "@/components/editor/extensions/page-embed";
import { TemplateButton, ButtonBlock } from "@/components/editor/extensions/template-button";
import { AskAi } from "@/components/editor/extensions/ask-ai";
import { SyncedBlock } from "@/components/editor/extensions/synced-block";
import {
  AnimatedImage,
  prefersReducedMotion,
  resolveAnimatedMediaAttrs,
} from "@/components/editor/extensions/animated-image";
import { LinkedDatabase } from "@/components/editor/extensions/linked-database-node";
// B18: markdown shortcut long tail + emoji shortcodes (one-line registration).
import { InputRules } from "@/components/editor/extensions/input-rules";

import { t } from "@/lib/i18n";

import {
  EditorRowChrome,
  blockMotionClass,
  blockMotionFrames,
  blockMotionOptions,
  dragActiveClass,
  dropIndicatorOptions,
} from "@/components/editor/page-editor-motion";
import {
  cleanClipboardHtml,
  planClipboardImages,
  dataUrlUploadFile,
  type ClipboardImagePlan,
} from "@/components/editor/page-editor-clipboard";
import {
  topLevelBlockIds,
  blockIdAt,
  descendantBlockIds,
  brokenBlockReferences,
  planBlockReorder,
  reorderTopLevelBlocks,
} from "@/components/editor/page-editor-blockrefs";
export * from "@/components/editor/page-editor-motion";
export * from "@/components/editor/page-editor-clipboard";
export * from "@/components/editor/page-editor-blockrefs";

const bubblePlacement = {
  placement: "bottom-start" as const,
  offset: 0,
  // The document's sticky header consumes the first 44px of its scrollport.
  shift: { padding: { top: 44 }, crossAxis: true },
  flip: { padding: { top: 44 }, fallbackAxisSideDirection: "end" as const },
  hide: true,
};

type SaveState = "idle" | "saving" | "saved" | "error" | "conflict";

/** How many document snapshots the shadow history retains (F8). */
const SNAPSHOT_HISTORY_LIMIT = 50;
/** Rapid edits inside this window merge into one snapshot step. */
const SNAPSHOT_COALESCE_MS = 500;

/**
 * The collaboration awareness protocol drops a silent peer after its 30s
 * timeout; hold a little longer before the avatar stack drops someone, so a
 * slow heartbeat never blinks a collaborator out of the room.
 */
const PRESENCE_TTL_MS = 45_000;

/** Buffered offline writes are dropped after this many failed replays. */
const OFFLINE_MAX_ATTEMPTS = 5;

/** The three transport states surfaced by the y-websocket provider. */
type CollabStatus = "connecting" | "connected" | "disconnected";

/** True when the browser reports no network — writes must be buffered. */
function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** Start with the caller's selection, then map it inside insertFiles. */
function selectionMarker(editor: Editor | null | undefined): SelectionBookmark | null {
  if (!editor || !editor.state?.selection) return null;
  try {
    return editor.state.selection.getBookmark();
  } catch {
    return null;
  }
}

/** Resolve a presence palette name (`assignColor`) to its avatar CSS colour. */
function presenceColor(name: string | undefined): string {
  if (typeof name === "string") {
    const hex = OPTION_FOREGROUND[name];
    if (hex) return hex;
  }
  return OPTION_FOREGROUND.gray;
}

/**
 * Does this mousedown land in the empty canvas *under* the last block, and if so
 * start a paragraph there? Returns true when it consumed the event.
 *
 * The canvas' breathing room lives inside `.ProseMirror` (`.latent-page-canvas`),
 * so a click below the content targets the editable element itself rather than a
 * child block. What to do about it is `blankClickPlan`'s call; this is the
 * geometry and the transaction: reuse the trailing empty paragraph or append a
 * new one, then put the caret in it. Treated as handled, so ProseMirror does not
 * then move the caret to the end of the *previous* block as well.
 */
function clickUnderContent(view: EditorView, event: MouseEvent): boolean {
  if (event.target !== view.dom) return false;
  const last = view.dom.lastElementChild;
  const contentBottom = last
    ? last.getBoundingClientRect().bottom
    : view.dom.getBoundingClientRect().top;
  if (event.clientY < contentBottom) return false;

  const tail = view.state.doc.lastChild;
  const plan = blankClickPlan({
    lastBlockType: tail?.type.name,
    lastBlockEmpty: tail !== null && tail.content.size === 0,
  });

  const { tr, schema } = view.state;
  if (plan.kind === "append") {
    tr.insert(tr.doc.content.size, schema.nodes.paragraph.create());
  }
  tr.setSelection(Selection.near(tr.doc.resolve(tr.doc.content.size), -1));
  view.dispatch(tr);
  view.focus();
  event.preventDefault();
  return true;
}

/**
 * The local user's collaboration-cursor colour, resolved from the `--accent`
 * token at runtime.
 *
 * The collaboration caret is protocol data, not theme styling: y-prosemirror
 * validates it with `/^#[0-9a-fA-F]{6}$/` and paints the accepted value
 * straight onto the caret border and name label, so a `var(--accent)` reference
 * would be rejected and the cursor would fall back to transparent. Reading the
 * token's computed value keeps the presence colour on the design system (and
 * correct across light / dark / high-contrast) while still handing the library
 * the concrete hex it demands. Outside a DOM (SSR) it returns `""`, which the
 * caret already treats as "no colour" — no caret renders there anyway.
 */
export function presenceCursorColor(): string {
  if (typeof window === "undefined" || typeof document === "undefined") return "";
  try {
    return getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
  } catch {
    return "";
  }
}

/* ---------------------------------------------------------- block motion plugin */

/** Id/offset view of a document's top-level blocks (ids come from BlockIds). */
function topLevelBlocks(doc: PMNode): Array<{ id: string; pos: number }> {
  const blocks: Array<{ id: string; pos: number }> = [];
  doc.forEach((node, offset, index) => {
    const id =
      typeof node.attrs?.id === "string" && node.attrs.id !== ""
        ? node.attrs.id
        : `#${index}`;
    blocks.push({ id, pos: offset });
  });
  return blocks;
}

/**
 * Keep presentation out of the editable DOM. A classList change on a paragraph
 * wakes ProseMirror's mutation observer and can cause a second selection/layout
 * pass for the entire document. Animations carry their own id and expire once
 * the unanimated appearance is reached.
 */
function animateBlockMotion(view: EditorView, prevDoc: PMNode): void {
  const doc = view.state.doc;
  const caret = view.state.selection.empty ? view.state.selection.$from.index(0) : -1;
  const before = topLevelBlocks(prevDoc);
  const after = topLevelBlocks(doc);
  const beforeIds = new Set(before.map((block) => block.id));
  const afterIds = new Set(after.map((block) => block.id));
  const inserted = after.filter((block) => !beforeIds.has(block.id));
  const viewport = view.dom.ownerDocument.defaultView;
  const options = blockMotionOptions();
  const pending: { el: HTMLElement; frames: Keyframe[] }[] = [];

  // Batch reads before writes. Large pastes should only animate near the
  // viewport. Most single inserts don't even require a geometry read.
  for (const block of inserted) {
    const atCaret = after[caret] === block;
    if (atCaret && !doc.child(caret).content.size) continue;
    const el = view.nodeDOM(block.pos);
    if (!(el instanceof HTMLElement) || typeof el.animate !== "function") continue;
    const tracked = el.hasAttribute(FLIP_ID_ATTRIBUTE);
    const box = !tracked || inserted.length > 1 ? el.getBoundingClientRect() : null;
    if (box && viewport && !nearViewport(box, viewport)) continue;
    // Zero-height React views and lazy charts need to retain their intrinsic
    // size so their visibility observer can start loading them.
    // A split can leave the first few characters of the new line under the
    // caret. Keep them readable immediately, including at the first frame.
    const frames = atCaret ? [{ opacity: 0.9 }, { opacity: 1 }]
      : (box && box.height < 1) || el.classList.contains("node-interactiveVisual")
      ? [{ opacity: 0 }, { opacity: 1 }]
      : blockMotionFrames("insert", tracked ? "reveal" : box?.height ?? 0);
    pending.push({ el, frames });
  }
  for (const { el, frames } of pending) {
    el.animate(frames, { ...options, id: blockMotionClass("insert") });
  }

  const removed = before.find((block) => !afterIds.has(block.id));
  if (!removed) return;
  const survivor = after.find((block) => block.pos >= removed.pos) ?? after[after.length - 1];
  if (!survivor || after[caret] === survivor || !beforeIds.has(survivor.id)) return;
  const el = view.nodeDOM(survivor.pos);
  if (!(el instanceof HTMLElement) || typeof el.animate !== "function") return;
  el.animate([{ opacity: 0.9 }, { opacity: 1 }], { ...options, id: blockMotionClass("remove") });
}

/** Drop indicator: a 2px accent line at the drag destination. */
const DropIndicator = Extension.create({
  name: "dropIndicator",
  addProseMirrorPlugins() {
    const { color, width, class: className } = dropIndicatorOptions();
    return [dropCursor({ color, width, class: className })];
  },
});

/**
 * The math engine's banned-command guard (`restrictCommands`): strips
 * `\input`/`\include`/`\write18` and their arguments, leaving every other
 * equation byte-for-byte intact. Idempotent, so it settles in one pass.
 */
export function restrictMathLatex(latex: string): string {
  return restrictCommands(latex);
}

/** Document guard: no equation node may retain a banned command. */
const MathSafety = Extension.create({
  name: "mathSafety",
  addProseMirrorPlugins() {
    // Cache only successful checks of this exact node and source. Pasting,
    // editing or replacing an equation must still run the complete guard.
    const checked = new WeakMap<PMNode, string>();
    return [
      new Plugin({
        appendTransaction: (transactions, _oldState, newState) => {
          if (!transactions.some((transaction) => transaction.docChanged)) return null;
          const tr = newState.tr;
          let changed = false;
          for (const { node, pos } of documentFeatures(newState.doc).equations) {
            const latex = typeof node.attrs.latex === "string" ? node.attrs.latex : "";
            if (checked.get(node) === latex) continue;
            const next = restrictMathLatex(latex);
            if (next === latex) checked.set(node, latex);
            else {
              tr.setNodeMarkup(pos, undefined, { ...node.attrs, latex: next });
              changed = true;
            }
          }
          return changed ? tr : null;
        },
      }),
    ];
  },
});

const DragHandle = editorTool(
  () => import("@tiptap/extension-drag-handle-react").then(mod => mod.DragHandle),
);
const BubbleToolbar = editorTool(
  () => import("@/components/editor/bubble-toolbar").then(mod => mod.BubbleToolbar),
);
const SlashMenu = editorTool(
  () => import("@/components/editor/slash-menu").then(mod => mod.SlashMenu),
);
const MentionMenu = editorTool(
  () => import("@/components/editor/mention-menu").then(mod => mod.MentionMenu),
);
const EquationEditor = editorTool(
  () => import("@/components/editor/equation-editor").then(mod => mod.EquationEditor),
);
const HistoryControls = editorTool(
  () => import("@/components/editor/history-controls").then(mod => mod.HistoryControls),
);
const SuggestionsControls = editorTool(
  () => import("@/components/editor/suggestions-controls").then(mod => mod.SuggestionsControls),
);

// These controls subscribe on the first editable page. On desktop, resolve
// their chunks together while Home is open. lazyClient retries a failed
// preload when its control actually mounts.
export function preloadEditingTools() {
  return Promise.all([
    DragHandle, BubbleToolbar, SlashMenu, MentionMenu, EquationEditor,
    HistoryControls, SuggestionsControls, PageSourceDialog,
  ].map(tool => tool.preload()));
}

const EMPTY_COMMENT_ANCHORS: CommentHighlightAnchor[] = [];
const EMPTY_BREADCRUMBS: BreadcrumbCrumb[] = [];

export type PageEditorProps = {
  pageId: string;
  workspaceId: string;
  workspaceSlug: string;
  breadcrumbTrail?: BreadcrumbCrumb[];
  initialContent: unknown;
  /** Same server value, reused only while this exact seed is current. */
  sourceJson?: string;
  directoryJson?: string;
  pageVersion?: string;
  /** Read timestamp for this local owner document only. */
  desktopReadAt?: number;
  /** Owner-only desktop snapshot with no pending suggestion session. */
  emptyReviewAt?: number;
  /** Detached template bodies commit with their defaults, never to a Page. */
  onTemplateUpdate?: (payload: string) => void;
  /** Persisted exact-range comment anchors for the decoration layer. */
  commentAnchors?: CommentHighlightAnchor[];
  editorPlaceholder?: string;
  /** A database entry has a property grid above its body and no page starter. */
  inPeek?: boolean;
  locale?: string;
  editable?: boolean;
};

function EditorLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      className="mx-auto min-h-[60vh] w-full max-w-[1100px] animate-pulse-soft"
    >
      <span className="sr-only">Loading.</span>
    </div>
  );
}

function EditorRetry({ locale, retry }: { locale: string; retry: () => void }) {
  return (
    <div role="alert" className="m-6 rounded-card border border-border p-4">
      <p>{t(locale, "somethingWentWrong")}</p>
      <button
        type="button"
        onClick={retry}
        className="focus-ring u-interactive mt-2 rounded-control border border-border px-2 py-1 text-sm hover:bg-surface-2"
      >
        {t(locale, "retry")}
      </button>
    </div>
  );
}

export function PageEditor(props: PageEditorProps) {
  const url = props.onTemplateUpdate ? null : collaborationUrl();
  if (url) return <CollaborativePageEditor {...props} url={url} />;
  if (props.desktopReadAt !== undefined) {
    // The server snapshot is the lead, with the same initial anchors.
    // Interactive extensions and undo snapshots belong to the client.
    if (typeof window === "undefined")
      return <DocumentLead content={props.initialContent} anchors={props.commentAnchors} />;
    return <DesktopPageEditor key={props.pageId} {...props} readAt={props.desktopReadAt} />;
  }
  return <PageEditorBody {...props} collab={null} />;
}

// Next may mount the history entry before the fresh route arrives. TipTap
// consumes its seed only once. Gate just the stale remount, never replace a
// live editor in response to a save or a background route refresh.
function DesktopPageEditor({ readAt, ...props }: PageEditorProps & { readAt: number }) {
  const { pageId, workspaceId, locale = "en" } = props;
  const [stale] = useState(() => staleDesktopPage(pageId, readAt));
  const [fresh, setFresh] = useState<{ content: unknown; editable: boolean }>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!stale) return;
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      await waitForPageSave(pageId);
      if (signal.aborted) return;
      const page = await readDesktopDocument(workspaceId, pageId, signal).catch(() => null);
      if (signal.aborted) return;
      if (page) setFresh(page);
      else setFailed(true);
    })();
    return () => controller.abort();
  }, [attempt, stale, workspaceId, pageId]);

  if (!stale) return <PageEditorBody {...props} collab={null} />;
  if (failed) return <EditorRetry locale={locale} retry={() => { setFailed(false); setAttempt(value => value + 1); }} />;
  if (!fresh) return <EditorLoading />;
  return <PageEditorBody {...props} collab={null} pageVersion={undefined} initialContent={fresh.content} sourceJson={undefined} directoryJson={undefined} editable={props.editable !== false && fresh.editable} />;
}

function CollaborativePageEditor({
  url,
  ...props
}: PageEditorProps & { url: string }) {
  const [session, setSession] = useState<CollaborationSession | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    setSession(null);
    loadCollaborationSession(url, props.pageId, {
      name: "You",
      color: presenceCursorColor(),
    })
      .then((next) => {
        if (!cancelled) setSession(next);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt, props.pageId, url]);

  if (failed) return <EditorRetry locale={props.locale ?? "en"} retry={() => { setFailed(false); setAttempt(value => value + 1); }} />;
  if (!session) return <EditorLoading />;

  return <PageEditorBody {...props} collab={session} />;
}

function PageEditorBody({
  locale = "en",
  editorPlaceholder,
  inPeek = false,
  onTemplateUpdate,
  pageId,
  workspaceId,
  workspaceSlug,
  breadcrumbTrail = EMPTY_BREADCRUMBS,
  /** Localised empty-paragraph hint. */
  initialContent,
  sourceJson,
  directoryJson,
  pageVersion,
  desktopReadAt,
  emptyReviewAt,
  commentAnchors: initialAnchors = EMPTY_COMMENT_ANCHORS,
  editable = true,
  collab,
}: PageEditorProps & { collab: CollaborationSession | null }) {
  const router = useRouter();
  const documentDiscussions = useDiscussionDocument(pageId);
  const commentAnchors = documentDiscussions?.snapshot?.commentAnchors ?? initialAnchors;
  const isSkillPage=useSkills().skills.some(skill=>skill.pageId===pageId);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [review, setReview] = useState<"conflict" | "versions" | "recovery" | null>(null);
  const [hasVersions, setHasVersions] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const undoRedo = useUndoRedo();
  const undoRedoRef = useRef(undoRedo);
  useEffect(() => {
    undoRedoRef.current = undoRedo;
  }, [undoRedo]);
  const [recoverableDraft, setRecoverableDraft] =
    useState<RecoverableDraft | null>(null);
  const draftCheckedRef = useRef(false);
  const offeredDraft = useRef<RecoverableDraft | null>(null);
  const [writing, setWriting] = useState<WritingSession | null>(null);
  const [bubblePanelOpen, setBubblePanelOpen] = useState(false);
  // Tiptap dispatches an options transaction from a React effect whenever
  // these references change. A new node view must mount in its own edit,
  // never while the parent is committing unrelated toolbar state.
  // Tiptap inserts the menu before Floating UI computes its coordinates.
  // Keep its layout measurable but suppress the frame at the prior selection.
  const bubbleElement = useRef<HTMLDivElement>(null);
  const menuPlacement = useMemo(() => {
    const positioned = () => {
      if (bubbleElement.current) delete bubbleElement.current.dataset.positioning;
    };
    return {
      ...bubblePlacement,
      onShow: () => {
        if (bubbleElement.current) bubbleElement.current.dataset.positioning = "true";
      },
      onUpdate: positioned,
      onHide: positioned,
    };
  }, []);
  // Automatic opens are scheduled after release. Let Tiptap keep positioning
  // an existing menu on formatting edits, but hide it on a new selection.
  const keepBubbleMenu = useCallback(
    ({ editor, element, oldState }: { editor: Editor; element: HTMLElement; oldState?: EditorState }) =>
      element.isConnected && editor.isEditable && !writing && (bubblePanelOpen ||
        (isFormatRange(editor.state.selection) && (!oldState || oldState.selection.eq(editor.state.selection)) &&
          (editor.isFocused || element.contains(document.activeElement)))),
    [bubblePanelOpen, writing],
  );
  const [snapshotDepth, setSnapshotDepth] = useState({ undoable: 0, redoable: 0 });
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [composition] = useState(compositionSave);
  const [compositionContent] = useState(compositionContentGuard);
  const editorRef = useRef<Editor | null>(null);
  const bubbleAnchor = useCallback(() => selectionReference(editorRef.current), []);
  const [pastedLink,setPastedLink]=useState<PasteTarget|null>(null);
  const dismissLink=useCallback(()=>setPastedLink(null),[]);
  const pendingSelection = useRef<PendingSelection | null>(null);
  const writeHere = useCallback(() => {
    const editor = editorRef.current;
    if (editor && !editor.isDestroyed && editor.isEditable) {
      editor.commands.setMeta(selectionMenuKey, "hide");
      setWriting(writingSession(editor.state));
    }
  }, []);
  const [parts] = useState(() => directoryJson
    ? new DocumentParts(workspaceId, pageId, initialContent as JSONContent, JSON.parse(directoryJson))
    : undefined);
  const initialBodyJson = useMemo(
    () => parts ? "" : sourceJson ??
      JSON.stringify(
        (initialContent as object) ?? {
          type: "doc",
          content: [{ type: "paragraph" }],
        },
      ),
    [initialContent, sourceJson, parts],
  );
  /**
   * Global history bridge. The topbar undo/history surfaces use the app-wide
   * command stack, while the body used to live only in TipTap's local history.
   * This records a coalesced body command after a short typing pause and
   * restores the exact before/after document from the topbar.
   */
  const historyBaseRef = useRef(initialBodyJson);
  const historyGeneration = useRef(0);
  const historyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const historyApplyingRef = useRef(false);
  const historySeqRef = useRef(0);
  /**
   * Shadow document-snapshot history (F8). TipTap owns the live undo/redo —
   * its `undoRedo` plugin, or the collaboration extension in a shared session —
   * so this bounded `UndoStack` never dispatches editor commands (that would
   * fork history against the editor). It records a JSON snapshot of the
   * document on every change and exposes its depth on the wrapper, giving the
   * history chrome a bounded, collision-free seam to grow extra levels from.
   */
  const snapshotsRef = useRef<UndoStack<string>>(
    createStack<string>({ limit: SNAPSHOT_HISTORY_LIMIT }),
  );
  /** Editor instance whose initial state was already seeded into the stack. */
  const seededEditorRef = useRef<Editor | null>(null);
  const historySeed = useRef<PMNode | null>(null);
  /** Pointer X where the drag handle drag started, for indent-by-offset. */
  const dragStartXRef = useRef<number | null>(null);
  /** Row-chrome visibility (⋮⋮ + add) for the block the DragHandle targets. */
  const [chromeVisible, setChromeVisible] = useState(false);
  const [headingLevel, setHeadingLevel] = useState(0);
  const [tableHandle, setTableHandle] = useState(false);
  /** Whether the editor holds focus, so the chrome stays visible for keyboard. */
  const [editorFocused, setEditorFocused] = useState(false);
  /** Live HTML5 drag state; drives the 1:1 (no-transition) root class. */
  const [dragging, setDragging] = useState(false);
  /** Document position of the block the DragHandle currently targets. */
  const chromePosRef = useRef<number | null>(null);
  /** DOM element lifted during a drag, restored (with a spring settle) on drop. */

  /** The dragged top-level block's id, plus its subtree (invalid-drop guard). */
  const draggingIdRef = useRef<string | null>(null);
  const draggingDescendantsRef = useRef<string[]>([]);
  /** Viewport point for the danger-tinted invalid-drop indicator, or `null`. */
  const [dropRejection, setDropRejection] = useState<{ x: number; y: number } | null>(null);
  /** Signature of the rejected target, so re-renders happen per target not per px. */
  const dropRejectionKeyRef = useRef("");
  /**
   * The multi-block range selection (block-selection engine), authoritative in
   * a ref so the `editorProps` closures created once by `useEditor` never read
   * a stale value. Shift-click / Shift-Arrow extend it, Escape clears it, and
   * `handleDrop`/`handleKeyDown` act on it.
   */
  const blockRangeRef = useRef<SelectionRange | null>(null);
  const getBlockRange = useCallback(() => blockRangeRef.current, []);
  /** How many top-level blocks the range currently covers (for the wrapper). */
  const [blockSelected, setBlockSelected] = useState(0);
  /** Referenced block ids whose target block no longer exists (`block-refs`). */
  const [brokenRefs, setBrokenRefs] = useState(0);
  const [mediaRequest, setMediaRequest] = useState<MediaRequest|null>(null);
  const closeMedia=useCallback(()=>setMediaRequest(null),[]);
  const lastSavedRef = useRef(initialBodyJson);
  const awaitingComparison = useRef(false);
  /** Latest document payload not yet acknowledged by the server. */
  const pendingPayloadRef = useRef<string | null>(null);
  /** Local buffer of writes made while offline; replayed once back online. */
  const offlineRef = useRef<QueuedMutation[]>([]);
  /** Monotonic counter so each buffered write gets a unique queue id. */
  const offlineSeqRef = useRef(0);

  /**
   * Admit a document snapshot to the local offline buffer. Every entry is a
   * full snapshot, so `coalesce` collapses a burst of offline keystrokes into
   * one write that is replayed when connectivity returns.
   */
  const bufferSave = useCallback(
    (payload: string) => {
      offlineSeqRef.current += 1;
      offlineRef.current = coalesce(
        enqueue(offlineRef.current, {
          id: `${pageId}:${offlineSeqRef.current}`,
          kind: "update",
          targetId: pageId,
          payload: { content: payload },
          createdAt: Date.now(),
        }),
      );
    },
    [pageId],
  );

  const localSave = desktopReadAt !== undefined && !collab && !onTemplateUpdate && !inPeek;
  // Keep a first edit immutable while its versioned baseline arrives. The
  // route-leave flush joins this same work, including very rapid tab changes.
  const waitingEdit = useRef<(() => void) | null>(null);
  const baselineRead = useRef<Promise<boolean> | null>(null);
  const finishEdit = useCallback(() => {
    if (baselineRead.current) return baselineRead.current;
    if (!parts || parts.ready) {
      waitingEdit.current?.();
      waitingEdit.current = null;
      return Promise.resolve(true);
    }
    setSaveState("saving");
    return baselineRead.current = Promise.resolve(parts.load()).then(() => {
      waitingEdit.current?.();
      waitingEdit.current = null;
      return true;
    }).catch(() => {
      setSaveState("error");
      toast.error(t(locale, "saveFailed"));
      return false;
    }).finally(() => { baselineRead.current = null; });
  }, [locale, parts]);
  const runSave = useCallback(() => saveInOrder(pageId, async () => {
    // A route change alone must never write a stale or read-only document.
    // onUpdate captures the JSON while the editor is still mounted.
    flushVisuals(editorRef.current);
    composition.flush();
    if (waitingEdit.current && !await finishEdit()) return false;
    let payload = pendingPayloadRef.current;
    if (payload === null) return !composition.pending();
    // Undoing back to the local seed does not prove the server is still
    // showing that seed. Do not retry the same rejected revision on each key.
    if (awaitingComparison.current) {
      setSaveState("conflict");
      return false;
    }
    if (collab && isOffline()) {
      bufferSave(payload);
      return false;
    }
    const batch = nextBatch(offlineRef.current, { max: Number.POSITIVE_INFINITY });
    let snapshot = pageSaveSnapshot(payload);
    if (!snapshot.ok) {
      setSaveState("error");
      toast.error(snapshot.error);
      return false;
    }
    if (snapshot.payload !== lastSavedRef.current) {
      let localUpdatedAt: string | undefined;
      const write = async (body: string, base: string) => {
        const revision = collab ? undefined : contentHashOf(JSON.parse(base));
        const outcome = await safeAction(() => localSave && revision
          ? saveDesktopDocument(workspaceId, pageId, body, revision, locale)
          : updatePageAction(pageId, { content: body, ...(revision ? { ifContentMatches: revision } : {}) }),
        { locale });
        if (outcome.ok && "ok" in outcome.value) localUpdatedAt = outcome.value.updatedAt;
        return outcome.ok ? actionError(outcome.value) : outcome.error || t(locale, "saveFailed");
      };
      const original = lastSavedRef.current;
      let failure = await write(snapshot.payload, original);
      if (failure === PAGE_SAVE_CONFLICT && !collab && (!parts || original.includes('"interactiveVisual"'))) {
        // Different WebViews cannot share a BroadcastChannel. Retry once on
        // the exact fresh revision, keeping unrelated edits and draft recovery.
        const latest = await safeAction(() => getPageContentAction(pageId, false, workspaceId), { retries: 0 });
        const instance = editorRef.current;
        if (latest.ok && !("error" in latest.value) && latest.value.editable && latest.value.content &&
            instance && !instance.isDestroyed && !instance.view.composing && !composition.pending() &&
            !hasPendingVisual(instance) && original === lastSavedRef.current &&
            payload === pendingPayloadRef.current) {
          const fresh = latest.value.content;
          const tr = conflictEdit(instance.state, original, snapshot.payload, fresh);
          if (tr) {
            instance.view.dispatch(tr);
            parts?.replaceBase();
            if (historyTimerRef.current) clearTimeout(historyTimerRef.current);
            historyTimerRef.current = null;
            historyGeneration.current++;
            lastSavedRef.current = JSON.stringify(fresh);
            historyBaseRef.current = JSON.stringify(instance.getJSON());
            const draft = historyBaseRef.current;
            pendingPayloadRef.current = draft;
            try {
              if (readDraft(window.localStorage,pageId)?.payload === payload)
                writeDraft(window.localStorage,pageId,draft);
            } catch { /* Storage unavailable */ }
            payload = draft;
            snapshot = pageSaveSnapshot(draft);
            if (!snapshot.ok) {
              setSaveState("error");toast.error(snapshot.error);return false;
            }
            failure = await write(snapshot.payload, lastSavedRef.current);
          }
        }
      }
      if (failure) {
        const latest = batch[batch.length - 1];
        if (latest) {
          offlineRef.current = markFailed(offlineRef.current, latest.id, {
            maxAttempts: OFFLINE_MAX_ATTEMPTS,
          });
        }
        if (failure === PAGE_SAVE_CONFLICT && !collab) {
          awaitingComparison.current = true;
          setSaveState("conflict");
          const zh = locale.startsWith("zh");
          const instance = editorRef.current;
          if (instance && !instance.isDestroyed) {
            toast.error(zh ? "此页在别处更新了。你的修改尚未保存。" : "This page changed elsewhere. Your edits haven’t been saved.", {
              id: "save-conflict-" + pageId,
              action: { label: zh ? "查看差异" : "Compare", onClick: () => setReview("conflict") },
            });
          }
        } else {
          setSaveState("error");
          toast.error(failure || t(locale, "saveFailed"));
        }
        return false;
      }
      lastSavedRef.current = snapshot.payload;
      if(!collab){
        savedRow({rowId:pageId});notifyPageEdits([pageId], localUpdatedAt);
        if (original.includes('"reminder":') || snapshot.payload.includes('"reminder":')) scheduleChanged();
      }
    }
    if (batch.length) {
      offlineRef.current = markDone(offlineRef.current, batch.map(mutation => mutation.id));
    }
    // Preserve a later edit and its draft, even if another tab made it.
    if (pendingPayloadRef.current !== payload) return false;
    pendingPayloadRef.current = null;
    try {
      clearMatchingDraft(window.localStorage, pageId, payload);
    } catch {
      // Storage unavailable.
    }
    const complete = !composition.pending();
    setSaveState(complete ? "saved" : "idle");
    return complete;
  }), [pageId, workspaceId, bufferSave, collab, locale, localSave, finishEdit, composition, parts]);

  const flushOffline = useCallback(() => {
    if (offlineRef.current.length && !isOffline()) void runSave();
  }, [runSave]);

  const persist = useCallback(
    (snapshot: string | DraftSnapshot, commitNow = false) => {
      pendingPayloadRef.current = typeof snapshot === "string" ? snapshot : snapshot.payload;
      try {
        // Typing while a recovered draft is still offered must not consume
        // the only copy of that draft in the shared autosave slot.
        const offered = offeredDraft.current;
        if (offered && offered.payload !== pendingPayloadRef.current &&
            keepLocalVersion(window.localStorage, workspaceId, pageId, offered.payload)) {
          offeredDraft.current = null;
          setHasVersions(true);
          setRecoverableDraft(null);
        }
        if (!offeredDraft.current || offered?.payload === pendingPayloadRef.current) {
          writeDraft(window.localStorage, pageId, snapshot);
        }
      } catch {
        // storage unavailable
      }
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (awaitingComparison.current) {
        setSaveState("conflict");
        return;
      }
      setSaveState("saving");
      saveTimer.current = setTimeout(() => {
        saveTimer.current = null;
        void runSave();
      }, commitNow ? 0 : 600);
    },
    [pageId, runSave, workspaceId],
  );

  /**
   * Record the current document into the shadow snapshot history, coalescing a
   * run of rapid edits (typing) into a single bounded step. `at` is supplied
   * here because `undo-stack` is deliberately clock-free. Only the derived
   * depth reaches React state, and only when it actually moves.
   */
  const recordSnapshot = useCallback((json: string) => {
    // Preserve the exact normalized ProseMirror baseline. A read-only
    // visit never needs to serialize a second copy for shadow history.
    if (historySeed.current) {
      snapshotsRef.current = pushSnapshot(snapshotsRef.current, documentSnapshot(parts ? parts.complete(historySeed.current) : historySeed.current).payload);
      historySeed.current = null;
    }
    const next = pushSnapshot(snapshotsRef.current, json, {
      coalesceKey: "edit",
      coalesceWindowMs: SNAPSHOT_COALESCE_MS,
      at: Date.now(),
    });
    snapshotsRef.current = next;
    const undoable = Math.max(0, next.entries.length - 1);
    const redoable = next.future.length;
    setSnapshotDepth((prev) =>
      prev.undoable === undoable && prev.redoable === redoable ? prev : { undoable, redoable },
    );
  }, [parts]);

  /**
   * Record the body's next state into the global undo stack after a typing
   * pause. The before snapshot is the last recorded state, so a burst of
   * keystrokes is one entry rather than one per character. A collaborator's
   * session stays on Yjs history and does not write this local stack.
   */
  const recordGlobalHistory = useCallback(
    (after: string) => {
      if (collab || historyApplyingRef.current) return;
      if (historyTimerRef.current) clearTimeout(historyTimerRef.current);
      historyTimerRef.current = setTimeout(() => {
        historyTimerRef.current = null;
        const before = historyBaseRef.current;
        if (before === after) return;
        const generation = historyGeneration.current;
        const restore = (payload: string) => {
          // An old full-document snapshot cannot undo a newer external edit.
          if (generation !== historyGeneration.current) return;
          if (historyTimerRef.current) {
            clearTimeout(historyTimerRef.current);
            historyTimerRef.current = null;
          }
          historyApplyingRef.current = true;
          try {
            editorRef.current?.commands.setContent(JSON.parse(payload));
          } catch {
            // A malformed snapshot is already unreachable via the editor, so
            // there is nothing safe to restore.
          } finally {
            historyApplyingRef.current = false;
            historyBaseRef.current = payload;
          }
        };
        undoRedoRef.current.push({
          id: `${pageId}:body:${Date.now()}:${historySeqRef.current++}`,
          label: "Edit page body",
          apply: (state) => ({ ...state, [`body:${pageId}`]: after }),
          invert: (state) => ({ ...state, [`body:${pageId}`]: before }),
          coalesceKey: `body:${pageId}:${generation}`,
          at: Date.now(),
          onUndo: () => restore(before),
          onRedo: () => restore(after),
        });
        historyBaseRef.current = after;
      }, 650);
    },
    [collab, pageId],
  );

  const insertFiles = useCallback(
    async (files: File[], options: { at?: SelectionBookmark | null; slot?:MediaRequest } = {}) => {
      const editor = editorRef.current;
      if (!editor || editor.isDestroyed || !editor.isEditable) return;
      const {slot}=options;
      const tracker=slot ? null : mapWhileUploading(editor,options.at ?? editor.state.selection.getBookmark());
      try {
        const reducedMotion = prefersReducedMotion();
        // Upload first, then insert every successful asset in one transaction at
        // the selection captured by the caller. Uploads are slow and the caret
        // may have moved (or the document changed) by the time they settle; a
        // captured bookmark is mapped through those transactions, so pasted
        // pictures land where the user pasted them, in paste order, exactly once.
        const contents: JSONContent[] = [];
        for (const file of files) {
          if(editor.isDestroyed || editorRef.current!==editor || !editor.isEditable)return;
          try {
            const asset = await uploadFile(file, workspaceId);
            const plan = planUploadedAssetRender(asset);
            if (plan.type === "animatedImage") {
              // A GIF keeps its original bytes. The playback decision is made by
              // `isAnimatedGif` + `playbackPolicy`; the node's `src` is the
              // original URL with any lossy transform params stripped.
              let bytes: Uint8Array | undefined;
              try {
                bytes = new Uint8Array(await file.arrayBuffer());
              } catch {
                bytes = undefined;
              }
              const { attrs } = resolveAnimatedMediaAttrs({
                src: plan.src,
                alt: asset.name,
                mimeType: plan.mimeType,
                ...(bytes === undefined ? {} : { bytes }),
                reducedMotion,
                autoplay: true,
              });
              contents.push({ type: "animatedImage", attrs });
            } else if (plan.type === "image") {
              contents.push({ type: "image", attrs: { src: plan.src, alt: asset.name } });
            } else if (plan.mimeType === "application/pdf") {
              // Uploaded PDFs get the real inline viewer rather than a generic
              // file row. The serving path is same-origin and authenticated.
              contents.push({
                type: "pdfPreview",
                attrs: { url: plan.src, title: asset.name },
              });
            } else {
              // Non-image uploads render through the image block's media
              // variants (video/audio/file); the explicit `mediaType` keeps the
              // element from being inferred wrong off the stored URL.
              contents.push({
                type: "image",
                attrs: {
                  src: plan.src,
                  alt: asset.name,
                  mediaType: plan.mediaType,
                },
              });
            }
            toast.success(`${t(locale, "uploadedPrefix")} ${asset.name}`);
          } catch (error) {
            toast.error(error instanceof Error ? error.message : t(locale, "uploadFailed"));
          }
        }
        if (contents.length === 0) return;

        if(editorRef.current!==editor || editor.isDestroyed || !editor.isEditable)return;
        const range=tracker?.resolve() ?? null;
        if (!placeMedia(editor,contents,range,slot)) {
          toast.message(locale.startsWith("zh")?"插入位置已更改，文件未插入。":"The insertion point changed. Files were not inserted.");
        }
      } finally {tracker?.stop();}
    },
    [workspaceId, locale],
  );

  const activeUploads=useRef(new Set<string>());
  const requestMedia=useCallback((slot:MediaRequest,files?:File[])=>{
    if(activeUploads.current.has(slot.id))return;
    if(!files){setMediaRequest(slot);return;}
    if(slot.original && files.length !== 1){
      toast.error(locale.startsWith("zh")?"请选择一个文件进行替换。":"Choose one replacement file.");
      return;
    }
    if(files.some(file=>!acceptsMedia(slot.kind,file))){
      toast.error(locale.startsWith("zh")?"请选择与内容块类型匹配的文件。":"Choose a file that matches this block.");
      return;
    }
    if(files.some(file=>file.size>10*1024*1024)){
      toast.error(locale.startsWith("zh")?"每个文件最多 10 MB。":"Choose files up to 10 MB each.");
      return;
    }
    setMediaRequest(null);
    const pending=activeUploads.current;
    pending.add(slot.id);
    void insertFiles(files,{slot}).finally(()=>pending.delete(slot.id));
  },[insertFiles,locale]);

  /**
   * Upload the images a paste plan accepted (real files first, otherwise the
   * HTML data URL `extractDataUrl` recovered) through the normal attachment
   * pipeline, and report anything `inspectClipboardItem` refused. All accepted
   * files are inserted in one batch at the paste-time bookmark, so a clipboard
   * that exposes the same image through `files` and `items` cannot insert it
   * twice.
   */
  const uploadClipboardImages = useCallback(
    async (
      plan: ClipboardImagePlan,
      files: File[],
      at?: SelectionBookmark | null,
    ) => {
      const ready: File[] = [];
      for (const upload of plan.uploads) {
        const file =
          upload.source === "data-url"
            ? dataUrlUploadFile(upload)
            : files[upload.fileIndex ?? -1] ?? null;
        if (file) ready.push(file);
      }
      if (ready.length > 0) await insertFiles(ready, { at });
      if (plan.skipped.length > 0) {
        toast.error(`${plan.skipped.length} clipboard image(s) skipped`);
      }
    },
    [insertFiles],
  );

  /**
   * Paint (or clear) the active block range on the top-level DOM nodes and
   * mirror its size onto `blockSelected`. The ids come from the editor's global
   * `id` attribute (the `BlockIds` extension), rendered as `data-block-id`.
   */
  const paintBlockRange = useCallback((range: SelectionRange | null, justInserted = false) => {
    const changed = !!range || !!blockRangeRef.current;
    const editor = editorRef.current;
    if (!editor || !editor.view) {
      blockRangeRef.current = range;
      setBlockSelected(range ? 1 : 0);
      return;
    }
    let blocks = range && wholeBlockSelection(editor.state, range, justInserted);
    if (parts && range && blocks && hasUnloadedRows(blocks, parts)) {
      editor.view.dom.dispatchEvent(new Event(MATERIALIZE_BLOCK_EVENT));
      blocks = wholeBlockSelection(editor.state, range, justInserted);
      if (blocks && hasUnloadedRows(blocks, parts)) return;
    }
    const { state } = editor;
    blockRangeRef.current = blocks ? range : null;
    if (blocks || state.selection instanceof WholeBlockSelection) {
      const tr = state.tr.setMeta("addToHistory", false);
      if (blocks) tr.setSelection(blocks).setMeta(selectionMenuKey, "hide");
      else if (state.selection instanceof WholeBlockSelection) tr.setSelection(state.selection.resume);
      editor.view.dispatch(tr);
    }
    setBlockSelected(blocks ? blocks.$to.index() - blocks.$from.index() : 0);
    if (changed) window.dispatchEvent(new CustomEvent(SELECTION_CHANGED, { detail: pageId }));
  }, [pageId, parts]);

  /**
   * Raise or clear the body-level drag flag the FLIP hook reads. A live drag
   * owns the pointer 1:1, so layout shifts stand down for its whole duration.
   */
  const setDraggingFlag = useCallback((active: boolean) => {
    if (typeof document === "undefined") return;
    if (active) document.body.dataset.dragging = "1";
    else delete document.body.dataset.dragging;
  }, []);

  const beginBlockDrag = useCallback(() => {
    setDragging(true);
    setDraggingFlag(true);
    dropRejectionKeyRef.current = "";
    setDropRejection(null);
    const editor = editorRef.current;
    const pos = chromePosRef.current;
    if (!editor || editor.isDestroyed || pos === null || !nodeAtOffset(editor.state.doc, pos)) {
      draggingIdRef.current = null;
      draggingDescendantsRef.current = [];
      return;
    }
    const blockId = blockIdAt(editor.state.doc, pos);
    draggingIdRef.current = blockId;
    draggingDescendantsRef.current = blockId
      ? descendantBlockIds(editor.state.doc, blockId)
      : [];
    if (bubbleElement.current?.isConnected) editor.commands.setMeta(selectionMenuKey, "hide");
  }, [setDraggingFlag]);

  const endBlockDrag = useCallback(() => {
    setDragging(false);
    setDraggingFlag(false);
    dropRejectionKeyRef.current = "";
    setDropRejection(null);
    draggingIdRef.current = null;
    draggingDescendantsRef.current = [];
  }, [setDraggingFlag]);

  const showBlockMenu = useCallback((anchor: DOMRect) => {
    const current = editorRef.current;
    const pos = chromePosRef.current;
    if (!current?.isEditable || pos === null) return;
    current.view.dom.dispatchEvent(new CustomEvent(OPEN_BLOCK_MENU, {
      detail: { pos, x: anchor.left, y: anchor.top + anchor.height / 2, fromHandle: true },
    }));
  }, []);

  const addAdjacentBlock = useCallback((above: boolean) => {
    const current = editorRef.current;
    const pos = chromePosRef.current;
    if (!current?.isEditable || pos === null) return;
    const node = nodeAtOffset(current.state.doc, pos);
    if (!node) return;
    const insertAt = above ? pos : pos + node.nodeSize;
    current
      .chain()
      .focus()
      .insertContentAt(insertAt, { type: "paragraph" })
      .setTextSelection(insertAt + 1)
      .scrollIntoView()
      .run();
    current.view.dom.dispatchEvent(new Event(OPEN_BLOCK_PICKER));
  }, []);

  const creatingChild = useRef(false);
  const createChild = useCallback(async (type: "PAGE" | "DATABASE", link?: NewMentionPage, initialView?: ViewType,customPage?:boolean) => {
    const current = editorRef.current;
    if (!current?.isEditable || creatingChild.current) return;
    if(type==="DATABASE" && initialView && !link){
      current.commands.setLinkedDatabase({inline:true,initialView});
      return;
    }
    const { doc, selection } = current.state;
    creatingChild.current = true;
    const outcome = await safeAction(
      async () => {
        if (link?.database && link.parentId) {
          // Database rows must also allocate their primary cell and unique IDs.
          const result = await createRowAction(link.parentId, link.title);
          if("ok" in result)savedRow({rowId:result.id,databaseId:link.parentId,created:true});
          return "error" in result ? result : { ...result, slug: workspaceSlug };
        }
        return createPageAction({
          workspaceId, parentId: link ? link.parentId : pageId, type,
          sourcePreset: type === "DATABASE" ? "empty" : undefined, title: link?.title, initialView,customPage,
        });
      },
      { retries: 0, locale },
    );
    creatingChild.current = false;
    if (!outcome.ok) return toast.error(outcome.error);
    if ("error" in outcome.value) return toast.error(outcome.value.error);
    const { id, slug } = outcome.value;
    if (current.isDestroyed || !current.isEditable || current !== editorRef.current) return;
    const openChild = () => router.push("/w/" + slug + "/" + id);
    // A slow create must never replace text, or send the writer away from
    // edits made after invoking the command.
    if (current.state.doc !== doc || !current.state.selection.eq(selection)) {
      toast.success(type === "PAGE" ? "Page created" : "Database created", {
        action: { label: "Open", onClick: openChild },
      });
      return;
    }
    const label = link?.title || t(locale, type === "DATABASE" ? "newDatabase" : "untitled");
    const mention = { type: "mention", attrs: { type: "page", id, label } };
    if (link) {
      current.chain().focus().command(separateInsertion).insertContentAt({ from: link.from, to: link.to },
        [mention, { type: "text", text: " " }]).run();
    } else {
      current.commands.insertContent(mention);
    }
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const linked = current.state.doc;
    const saved = await runSave();
    if (saved && !current.isDestroyed && current.state.doc === linked && !link) openChild();
  }, [workspaceId, workspaceSlug, pageId, locale, router, runSave]);

  const convertLine = useCallback(async (at?:number, destinationId?: string | null) => {
    const current=editorRef.current;
    if(!current?.isEditable || current.isDestroyed || creatingChild.current)return;
    const line=currentLine(current,at);
    if(!line)return toast.error(desktopLabel(locale,"Select one text line of up to 500 characters."));
    if(!line.title){
      if(at!==undefined)current.commands.setTextSelection(at+1);
      await createChild("PAGE");
      return;
    }
    if(collab)return toast.error(desktopLabel(locale,"Turn into page is unavailable during live collaboration."));
    creatingChild.current=true;
    try {
      await turnIntoPage({...line,destinationId},pageId,workspaceId,undoRedoRef.current,locale,
        id=>router.push("/w/"+workspaceSlug+"/"+id),()=>router.refresh());
    } catch {
      toast.error(desktopLabel(locale,"Could not turn the block into a page. Check the page before retrying."));
    } finally {
      creatingChild.current=false;
    }
  },[collab,createChild,locale,pageId,router,workspaceId,workspaceSlug]);

  const [toolsHost, setToolsHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setToolsHost(document.getElementById("editor-tools-" + pageId));
  }, [pageId]);

  const [peers, setPeers] = useState(1);
  /** Transport status, surfaced so a dropped link is visible in the chrome. */
  const [collabStatus, setCollabStatus] = useState<CollabStatus>("connecting");
  /**
   * Live collaborators for the avatar stack, projected from the collab
   * provider's awareness states. The peer count above is kept as-is; the roster
   * is derived alongside it so the presence module (`src/lib/presence.ts`) owns
   * identity colour, recency ordering and idle eviction.
   */
  const [participants, setParticipants] = useState<Participant[]>([]);

  useEffect(() => {
    if (!collab) return;
    const awareness = collab.provider.awareness;
    const update = () => {
      const states = awareness.getStates();
      const now = Date.now();
      let roster: Participant[] = [];
      states.forEach((state, clientId) => {
        const id = String(clientId);
        const user = state["user"] as { name?: unknown } | undefined;
        const seen = awareness.meta.get(clientId)?.lastUpdated;
        roster = upsertParticipant(roster, {
          id,
          name: typeof user?.name === "string" ? user.name : "",
          color: assignColor(id),
          lastSeen: typeof seen === "number" ? seen : now,
        });
      });
      setPeers(states.size);
      setParticipants(visibleParticipants(roster, { now, ttlMs: PRESENCE_TTL_MS }));
    };
    update();
    awareness.on("change", update);
    return () => {
      awareness.off("change", update);
    };
  }, [collab]);

  // Transport lifecycle: open the socket on mount, replay any writes buffered
  // while the link was down, and tear everything down on unmount (or when the
  // room changes). `destroy` releases the awareness heartbeat, the update
  // handler and the broadcast channel, so nothing outlives the editor.
  useEffect(() => {
    if (!collab) return;
    const { provider, ydoc } = collab;
    const onStatus = (event: { status: CollabStatus }) => setCollabStatus(event.status);
    const onSync = (state: boolean) => {
      if (state) void flushOffline();
    };
    const onOnline = () => void flushOffline();
    provider.on("status", onStatus);
    provider.on("sync", onSync);
    window.addEventListener("online", onOnline);
    provider.connect();
    return () => {
      window.removeEventListener("online", onOnline);
      provider.off("status", onStatus);
      provider.off("sync", onSync);
      provider.disconnect();
      provider.destroy();
      ydoc.destroy();
    };
  }, [collab, flushOffline]);

  // One ProseMirror instance per document/session. Updating options during a
  // React commit would mount React node views (e.g. a new subpage) inside
  // that commit. Tiptap keeps onUpdate current through its callback ref.
  useEffect(() => preparePageVisuals(initialContent), [initialContent]);
  useEffect(() => {
    if (editable) void DragHandle.preload();
  }, [editable]);

  const desktopView = !collab && !onTemplateUpdate && (isDesktop() || !!parts);
  const seed = useMemo(() => {
    if (collab && initialContent) return initialContent as object;
    const content = parts?.seed ?? (desktopView && desktopReadAt !== undefined
      ? addressImportedDocument(pageId, initialContent) : initialContent);
    return editingDocument(content);
  }, [collab, desktopReadAt, desktopView, initialContent, pageId, parts]);
  // Keep the same view controller across title-only refreshes. A stale
  // remount uses the ordinary view until the current body is available.
  const [blockWindow] = useState(() => desktopView && desktopReadAt !== undefined &&
    Array.isArray((seed as {content?:unknown[]}).content) &&
    (seed as {content:unknown[]}).content.length >= MIN_WINDOW_BLOCKS
    ? createBlockWindow(pageVersion ? [workspaceId,pageId,parts?.directory.revision ?? pageVersion].join("/") : "", parts)
    : undefined);
  // Keep configured extensions local to this document. Mounting the view,
  // updating its toolbar and saving should not rebuild every block type.
  const extensions = useMemo(
    () => [
      ...(blockWindow ? [blockWindow.extension] : []),
      StarterKit.configure({
        ...(blockWindow ? { paragraph: false as const } : {}),
        trailingNode: { notAfter: writableEndBlocks },
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        link: editorLinkOptions,
        // The lowlight-backed code block below replaces the stock one.
        codeBlock: false,
        // TipTap v3 renamed the StarterKit option: `history` was a no-op, so
        // collab sessions kept the local undo-redo plugin registered (and the
        // Collaboration extension warns about it). `undoRedo: false` actually
        // disables it — the delete-undo toast then falls back to its
        // doc-level snapshot restore (canUndoViaHistory) in collaborative mode.
        ...(collab ? { undoRedo: false } : {}),
      }),
      CodeBlock.configure({ locale, enableTabIndentation: true }),
      Placeholder.configure({
        placeholder: ({ node }) => {
          if (node.type.name === "heading") {
            return t(locale, `blockHeading${node.attrs.level as 1 | 2 | 3 | 4 | 5 | 6}`);
          }
          return editorPlaceholder ?? t(locale, "editorPlaceholder");
        },
        // The empty-block hint fades in instead of popping (DESIGN_SYSTEM §6):
        // `animate-fade` rides on the empty paragraph that owns the ::before.
        emptyEditorClass: "is-editor-empty animate-fade",
      }),
      TaskList,
      taskItem(locale),
      Autocorrect,
      CalendarBlock.configure({ locale }),
      InteractiveVisual.configure({locale}),
      MeetingNotes.configure({ workspaceId, locale, pageId }),
      MediaSlot.configure({locale,request:requestMedia}),
      ImageBlock.configure({ inline: false, allowBase64: true, locale, request:requestMedia }),
      TextStyle,
      Color,
      Highlight.configure({ multicolor: true }),
      BlockColors,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      TableKit.configure({ table: { View: DocumentTableView, resizable:true, handleWidth:6, cellMinWidth:48, allowTableNodeSelection:true } }),
      TablePresentation,
      ListPresentation,
      MathAutoDetect,
      InlineEmoji,
      // Share instant math, local typesetting and localized errors.
      Mathematics.configure({
        locale,
        direct: desktopView,
        inlineOptions: { onClick: editEquation },
        blockOptions: { onClick: editEquation },
      }),
      Callout.configure({ locale,workspaceId }),
      Toggle.configure({ locale, pageId }),
      IndentGroup,
      TabSet.configure({ locale, workspaceId, workspaceSlug, pageId }),
      Columns.configure({locale}),
      Column.configure({locale}),
      TableOfContents.configure({ locale }),
      Mention.extend({
        addOptions: () => ({ workspaceSlug, pageId, inPeek }),
        addNodeView: () => ReactNodeViewRenderer(MentionView, { as: "span" }),
      }),
      ChatShare.configure({locale, pageId, workspaceId}),
      XPost.configure({locale, workspaceId, pageId}),
      Bookmark.configure({ locale, destination: desktopView ? { workspaceId, pageId } : undefined }),
      Embed.configure({ locale,upload:requestMedia }),
      PdfPreview.configure({ locale, request: requestMedia }),
      MapBlock.configure({ locale }),
      Breadcrumb.configure({ trail: breadcrumbTrail, workspaceSlug, locale }),
      PageEmbed.configure({ workspaceId, workspaceSlug, locale }),
      TemplateButton.configure({ locale, workspaceId, pageId }),
      ButtonBlock.configure({ locale, workspaceId, pageId }),
      AskAi.configure({ workspaceId, locale, pageId }),
      SyncedBlock.configure({ locale, pageId, workspaceSlug }),
      AnimatedImage.configure({ locale }),
      LinkedDatabase.configure({ workspaceId, workspaceSlug, locale, pageId }),
      UmlDiagram,
      // B18: `1)` lists, `| a | b |` + Enter tables, `:smile:` emoji.
      InputRules,
      // Math engine guard: strips banned TeX commands from every equation node.
      MathSafety,
      // Presentation: block enter/leave motion + a 2px accent drop indicator.
      DropIndicator,
      FindHighlights,
      BlockHighlights,
      // A temporary input position must never enter a shared Yjs document.
      ...(!collab ? [BlockComposition] : []),
      AgentEdits,
      // Inline comment ranges, projected from persisted anchors as
      // decorations (never document marks).
      CommentHighlights.configure({ anchors: commentAnchors }),
      ...(collab?.extensions ?? []),
    ],
    [blockWindow, breadcrumbTrail, collab, commentAnchors, desktopView, editorPlaceholder, inPeek, locale, pageId, requestMedia, workspaceId, workspaceSlug],
  );
  const editor = useEditor({
    editable,
    onBeforeCreate: desktopView ? ({ editor: instance }) => {
      prepareDocumentView({ editor: instance }, blockWindow);
      if (parts) {
        // Markdown/source view, slides and other synchronous export users
        // must observe the complete model even before the first edit.
        instance.getJSON = () => {
          parts.readForCommand();
          return parts.complete(instance.state.doc).toJSON();
        };
      }
    } : undefined,
    // Both a main-page transition and a peek can yield before commit.
    // Tiptap disposes an uncommitted render-time view on the next timer
    // tick. Keep DocumentLead visible and create the editor after commit,
    // so no toolbar can subscribe to an already-disposed view.
    immediatelyRender: false,
    injectCSS: false, // The shared editor base is already in globals.css.
    extensions,
    content: seed,
    editorProps: {
      decorations: blockWindow?.decorations,
      attributes: {
        class: "focus:outline-none",
        // Labels the editable block list for assistive tech (the element keeps
        // TipTap's default `role="textbox"`, so the description is announced).
        "aria-roledescription": t(locale, "editorRoleDescription"),
        // Native spellcheck is always on, so a misspelling is underlined and
        // the browser's right-click suggestions work. The optional automatic
        // layer is the small Autocorrect extension below; the native
        // autocorrect attribute stays off to avoid double rewrites.
        spellcheck: "true",
        autocorrect: "off",
        autocapitalize: "sentences",
      },
      /**
       * Multi-block range selection (block-selection engine). Shift-click starts
       * or extends a whole-block range; a modifier-click on an active range
       * toggles an endpoint; a plain click clears it and falls through to the
       * stock text selection.
       */
      handleDOMEvents: {
        compositionstart(view) {
          if (view.editable) {
            const cursor = tableInputCursor(view.state);
            if (cursor) view.dispatch(view.state.tr.setSelection(cursor));
            composition.begin(view.state.doc);
            // An acknowledgement for the last edit doesn't include marked
            // text. Preserve any real save error until the next write.
            setSaveState(state => state === "saved" ? "idle" : state);
          }
          return false;
        },
        compositionend() {
          compositionContent.clear();
          composition.end();
          return false;
        },
        input(_view, event) {
          compositionContent.input(event as InputEvent);
          return false;
        },
        // The stock drag handle hides on every keydown, even a bare Option
        // press while hovering the grip. Leave the native modifier untouched.
        keydown: (_view, event) => event.key === "Alt" && chromePosRef.current !== null,
        ...clipboardSelectionHandlers(
          pendingSelection,
          (view, event) => copySelectedBlocks(view, event, workspaceId, pageId, parts),
          (view, event) => pasteClipboardText(view, event, () => {
            toast.error(locale.startsWith("zh")
              ? "未能读取文字，请重新复制后粘贴。"
              : "Couldn’t read the text. Copy it again and paste.", { id: "clipboard-text" });
          }),
        ),
        beforeinput(view, event) {
          const input = event as InputEvent;
          compositionContent.beforeInput(view, input);
          if (!view.editable || view.composing || input.isComposing || input.defaultPrevented || !input.cancelable)
            return false;
          if (input.inputType === "deleteContentBackward" || input.inputType === "deleteContentForward") {
            const deletion = deleteBlockInput(view.state);
            if (!deletion) return false;
            input.preventDefault();
            view.dispatch(deletion.scrollIntoView());
            return true;
          }
          if (input.inputType !== "insertText" || !input.data) return false;
          const cursor = tableInputCursor(view.state);
          const tr = cursor ? view.state.tr.setSelection(cursor).insertText(input.data).scrollIntoView() :
            replaceBlockInput(view.state, input.data);
          if (!tr) return false;
          input.preventDefault();
          view.dispatch(tr);
          return true;
        },
        click(view, event) {
          if (event.shiftKey && (blockRangeRef.current || view.state.selection instanceof MarqueeRows ||
              ((event.metaKey || event.ctrlKey) && view.editable))) {
            event.preventDefault();
            return true;
          }
          return clickEditorLink(event, {
            pageId,
            workspaceSlug,
            reveal: (id) => followBlock(view, id, inPeek),
            navigate: (path) => router.push(path),
          });
        },
        // The cell controls live in a portal between the document and the
        // block handle. Crossing the row grip must not dismiss that handle.
        mouseleave(view, event) {
          return event.relatedTarget instanceof Element &&
            (!!event.relatedTarget.closest("[data-table-grip=row]") ||
             inDocumentMargin(view.dom, event.relatedTarget));
        },
        mousedown(view, event) {
          const mouse = event as MouseEvent;
          const active = blockRangeRef.current;
          if ((active || view.state.selection instanceof MarqueeRows) && mouse.button === 2 && mouse.target instanceof Element &&
              mouse.target.closest(".latent-block-selected")) {
            mouse.preventDefault();
            return true;
          }
          // Opening a bookmark should leave the writer's selection in the
          // note. A default atomic selection would replace the card on return.
          if (mouse.button === 0 && !mouse.shiftKey && mouse.target instanceof Element &&
              mouse.target.closest(".latent-bookmark-link")) {
            if (active) paintBlockRange(null);
            mouse.preventDefault();
            return true;
          }
          // The space under the content is still the page: a click there starts a
          // paragraph at the end instead of landing in the last block.
          if (clickUnderContent(view, mouse)) return true;
          if (!mouse.shiftKey) {
            if (active) paintBlockRange(null);
            return false;
          }
          if (mouse.button !== 0 || view.composing || !view.editable) return false;
          if (parts && !parts.ready) {
            view.dom.dispatchEvent(new Event(MATERIALIZE_BLOCK_EVENT));
            if (!parts.ready) { mouse.preventDefault(); return true; }
          }
          const found = view.posAtCoords({ left: mouse.clientX, top: mouse.clientY });
          // pos may be the gap *after* a card. inside identifies the actual
          // clicked node in both WebKit and Chromium.
          const hit = found && (found.inside >= 0 ? found.inside : found.pos);
          if (hit === null || !extendToRow(view, paintBlockRange, hit))
            return false;
          mouse.preventDefault();
          return true;
        },
        mouseup(view, event) {
          pendingSelection.current = event.button === 0 && !blockRangeRef.current && !view.composing
            ? { previous: view.state.selection, source: "pointer" } : null;
          // A fast click can collapse the DOM range before selectionchange.
          // Commit that caret before ProseMirror's deferred drag sync can
          // restore the old range (and reopen the formatting menu).
          const pending = pendingSelection.current?.previous;
          if (pending && !pending.empty && view.dom.ownerDocument.getSelection()?.isCollapsed) {
            syncNativeSelection(view, pending, "pointer");
          }
          return false;
        },
        // To-do tick: a task checkbox just changed — play the check draw and
        // the strikethrough fade (DESIGN_SYSTEM §6, FRONTEND_PLAN 19.9).
        // Presentation only; the document update itself is untouched.
        change(_view, event) {
          const target = event.target;
          if (target instanceof HTMLInputElement && target.type === "checkbox") {
            animateTaskTick(target);
          }
          return false;
        },
        // Invalid-drop rejection: while a handle drag is live, decide on every
        // dragover whether the block under the pointer may receive it. A refusal
        // paints the danger-tinted indicator; moving onto a valid target clears
        // it. Presentation only — the drop itself is untouched, so returning
        // false keeps ProseMirror's own drop handling intact.
        dragover(view, event) {
          const draggingId = draggingIdRef.current;
          const drag = view.dragging as { node?: { from: number } } | null;
          if (!draggingId || !drag) return false;
          const dragEvent = event as DragEvent;
          const found = view.posAtCoords({
            left: dragEvent.clientX,
            top: dragEvent.clientY,
          });
          const targetId = found ? blockIdAt(view.state.doc, found.pos) : null;
          const verdict = dropVerdict({
            draggingId,
            targetId,
            descendants: draggingDescendantsRef.current,
          });
          if (verdict.valid) {
            if (dropRejectionKeyRef.current !== "") {
              dropRejectionKeyRef.current = "";
              setDropRejection(null);
            }
            return false;
          }
          const key = `${verdict.reason}:${targetId ?? ""}`;
          if (dropRejectionKeyRef.current !== key) {
            dropRejectionKeyRef.current = key;
            setDropRejection({ x: dragEvent.clientX, y: dragEvent.clientY });
          }
          return false;
        },
      },
      handleTextInput(view, _from, _to, text) {
        if (view.composing || !view.editable) return false;
        const cursor = tableInputCursor(view.state);
        const tr = cursor ? view.state.tr.setSelection(cursor).insertText(text).scrollIntoView() :
          replaceBlockInput(view.state, text);
        if (!tr) return false;
        view.dispatch(tr);
        return true;
      },
      handleKeyDown(view, event) {
        pendingSelection.current = blockRangeRef.current ? null :
          selectionBeforeKey(view, event, pendingSelection.current);
        pasteShortcut(view.dom, event);
        // Partial list endpoints do not pass through paintBlockRange's
        // materialization guard. Never extend them into unloaded directory slots.
        if (parts && !parts.ready && !view.composing && !event.isComposing && event.keyCode !== 229 &&
            (event.key === "ArrowUp" || event.key === "ArrowDown") &&
            (blockRangeRef.current || view.state.selection instanceof MarqueeRows || selectedItem(view.state.selection))) {
          view.dom.dispatchEvent(new Event(MATERIALIZE_BLOCK_EVENT));
          if (!parts.ready) { event.preventDefault(); return true; }
        }
        if (marqueeKey(view, event, blockTypeDigit(event))) return true;
        if (view.editable && !view.composing && editorRef.current) {
          const activeBlocks = blockRangeRef.current;
          if (!activeBlocks && selectionShortcut(editorRef.current, event)) {
            event.preventDefault();
            return true;
          }
          if (!onTemplateUpdate && !activeBlocks && (event.metaKey||event.ctrlKey) && event.shiftKey && !event.altKey &&
              !event.defaultPrevented && !event.isComposing && event.keyCode!==229 &&
              event.key.toLowerCase()==="m"){
            event.preventDefault();
            commentSelection(view,pageId);
            return true;
          }
          const digit = blockTypeDigit(event);
          if (digit !== null) {
            event.preventDefault();
            if (digit === 9) {
              if (!activeBlocks && !onTemplateUpdate) void convertLine();
            } else {
              const keep = activeBlocks || selectedItem(view.state.selection);
              if (applyBlockType(editorRef.current,digit,activeBlocks) && keep) {
                retainBlockSelection(view, paintBlockRange);
              }
            }
            return true;
          }
        }
        if (view.editable && !view.composing && event.keyCode !== 229 && !blockRangeRef.current &&
          !onTemplateUpdate && shouldOpenWriter(event, view.state)) {
          writeHere();
          return true;
        }
        const layoutKey=view.editable&&!event.defaultPrevented&&!event.altKey&&!event.metaKey&&!event.ctrlKey&&
          !view.composing&&!event.isComposing&&event.keyCode!==229;
        if (layoutKey && !event.shiftKey && !blockRangeRef.current) {
          const selection = tableKeySelection(view.state, event.key);
          if (selection && (event.key !== "Escape" ||
              !document.querySelector(".page-find, [role=listbox], [role=dialog][data-state=open]"))) {
            event.preventDefault();
            if (!selection.eq(view.state.selection)) view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
            return true;
          }
        }
        if(layoutKey&&!event.shiftKey&&!blockRangeRef.current&&(event.key==="Enter"||event.key==="Backspace")){
          const out=exitIndent(view.state,event.key);
          if(out){event.preventDefault();view.dispatch(out);return true;}
        }
        if (layoutKey && event.key === "Tab" && blockRangeRef.current) {
          const move=indentBlocks(view.state,event.shiftKey,blockRangeRef.current);
          event.preventDefault();
          if (move) {
            view.dispatch(move);
            retainBlockSelection(view, paintBlockRange);
          }
          return true;
        }
        // Keep list, code, table, column and toggle semantics. When there is
        // no parent to nest beneath, a plain first line still accepts spaces.
        if (event.key === "Tab" && layoutKey) {
          const list = listTab(view.state, event.shiftKey);
          if (list) {
            event.preventDefault();
            if (list.docChanged) {
              const keep = selectedItem(view.state.selection);
              view.dispatch(list);
              if (keep) retainBlockSelection(view, paintBlockRange);
            }
            return true;
          }
          const { $from, empty } = view.state.selection;
          let structural = false;
          for (let depth = $from.depth; depth > 0; depth -= 1) {
            const name = $from.node(depth).type.name;
            if (
              name === "listItem" ||
              name === "taskItem" ||
              name === "tableCell" ||
              name === "tableHeader" ||
              $from.node(depth).type.spec.code
            ) {
              structural = true;
              break;
            }
          }
          if (!structural) {
            event.preventDefault();
            const tr = view.state.tr;
            if (toggleKey(tr, event.shiftKey ? "Shift-Tab" : "Tab") || moveInColumns(tr, event.shiftKey ? -1 : 1)) {
              view.dispatch(tr);
              return true;
            }
            const nested=indentBlocks(view.state,event.shiftKey);
            if(nested){view.dispatch(nested);return true;}
            if (!empty || $from.depth!==1 || !$from.parent.isTextblock) return true;
            const from = view.state.selection.from;
            if (event.shiftKey) {
              const start = Math.max(0, from - 4);
              const before = view.state.doc.textBetween(start, from, undefined, "\ufffc");
              if (before.endsWith("\u00a0\u00a0\u00a0\u00a0")) {
                view.dispatch(view.state.tr.delete(from - 4, from));
              } else if (before.endsWith("\u00a0")) {
                view.dispatch(view.state.tr.delete(from - 1, from));
              }
              return true;
            }
            view.dispatch(
              view.state.tr
                .insertText("\u00a0\u00a0\u00a0\u00a0", from)
                .scrollIntoView(),
            );
            return true;
          }
        }

        if (view.state.selection instanceof CellSelection && (event.metaKey || event.ctrlKey) &&
          ["d", "r"].includes(event.key.toLowerCase())) return false;
        if (view.editable && !view.composing && !event.isComposing && event.keyCode !== 229 &&
            (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey &&
            event.key.toLowerCase() === "d" && editingSimpleCell(view.state)) {
          // Duplicate must never add a second paragraph inside a single cell.
          event.preventDefault();
          return true;
        }
        return handleBlockKey(view, event, blockRangeRef.current, paintBlockRange,
          id => router.push("/w/" + encodeURIComponent(workspaceSlug) + "/" + encodeURIComponent(id)));
      },
      handlePaste(view, event, clipboardSlice) {
        const clipboard = event.clipboardData;
        const textMode = takeTextPasteMode(view.dom);
        if (!clipboard || !view.editable || view.composing) return false;
        const cursor = blockRangeRef.current && tableInputCursor(view.state);
        const next = cursor ? view.state.tr.setSelection(cursor) : resumeAfterBookmark(view.state);
        if (next) view.dispatch(next);
        const raw = clipboard.getData("text/plain");
        const literal = literalPaste(view.state, raw, clipboardSlice, textMode);
        if (literal) {
          view.dispatch(literal);
          return true;
        }
        if (textMode) return false;
        if (pasteLocalBlocks(view, clipboard, workspaceId, pageId)) return true;
        const html = clipboard.getData("text/html");
        const grid = pasteTable(view.state, raw, html);
        if (grid) {
          view.dispatch(grid);
          return true;
        }
        if (view.state.selection instanceof CellSelection) return false;

        // Clipboard images: the bitmap may arrive as `files`, as `items` (some
        // Safari/WebView shells) or both. Extract/dedupe first, then gate every
        // real file and any `data:` image embedded in the HTML flavour through
        // the clipboard-image engine before upload.
        const files = extractClipboardImageFiles<File>(clipboard);
        const imagePlan = planClipboardImages({
          files: files.map((file) => ({
            name: file.name,
            mimeType: file.type,
            size: file.size,
          })),
          html,
        });
        if (files.length > 0 || imagePlan.uploads.length > 0) {
          // Snapshot the caret before the async upload: a bookmark is mapped
          // through later transactions, so the image lands at the paste point.
          const at = view.state.selection.getBookmark();
          void uploadClipboardImages(imagePlan, files, at);
          return true;
        }

        if (pasteEquation(view,raw))return true;
        const url = raw.trim();
        const href = pastedHref(url);
        // Only a single URL on an empty line in the local workspace starts
        // an import. Inline links, selections and plain-text paste stay links.
        const { $from, empty } = view.state.selection;
        const autoChat = desktopView && empty && $from.parent.type.name === "paragraph" &&
          !$from.parent.content.size && !!conversationLink(url);
        if (href && !/<(?:pre|code|table|figure|img|li)\b/i.test(html) &&
            (autoChat || !(html && preserveClipboardMarks(clipboardSlice, href)))) {
          if (!empty && !replacesBlocks(view.state.selection)) {
            const link = linkSelection(view.state, href, true);
            if (link) {
              view.dispatch(link.setMeta("paste", true).setMeta("preventAutolink", true));
              return true;
            }
          } else if (clipboardAddress(view.state, raw) === url || xPostLink(url) || conversationLink(url)) {
            const paste = pasteLink(view.state, url);
            if (paste) {
              view.dispatch(paste.tr);
              const target = { ...paste.match, doc: view.state.doc };
              const instance = editorRef.current;
              if (autoChat && instance && instance.view === view) {
                setPastedLink(null);
                void importPastedPost(instance, target, { workspaceId, pageId, locale });
              } else setPastedLink(/^(mailto|tel):/i.test(href) ? null : target);
              return true;
            }
          }
        }
        if (!html) {
          const lines = pasteTextLines(view.state, raw);
          if (!lines) return false;
          view.dispatch(lines);
          return true;
        }
        // Route the HTML through the paste-cleanup engine (source fingerprint +
        // allowlist sanitiser) before the block normaliser sees it.
        const normalized = normalizePasteHtml(cleanClipboardHtml(html).html);
        if (normalized.blocks.length === 0) return false;
        const { state } = view;
        const targetEmpty = empty && $from.parent.type.name === "paragraph" && !$from.parent.content.size;
        const mode = pastePlan(normalized, { empty: targetEmpty });
        const json = mode === "blocks" ? normalized.blocks : normalized.inline;
        let nodes;
        try {
          nodes = json.map((node) => state.schema.nodeFromJSON(node));
          nodes.forEach(node => node.check());
        } catch {
          return false; // unparseable structure: fall back to the stock path
        }
        if (nodes.length === 0) return false;
        if (targetEmpty && mode === "blocks") nodes[0] = retainPasteAnchor($from.parent, nodes[0]);
        const slice =
          mode === "blocks"
            ? new Slice(Fragment.fromArray(nodes), 0, 0)
            : new Slice(
                Fragment.fromArray([state.schema.nodes.paragraph.create(null, nodes)]),
                1,
                1,
              );
        view.dispatch(
          view.state.tr
            .replaceSelection(slice)
            .scrollIntoView()
            .setMeta("paste", true),
        );
        return true;
      },
      handleDrop(view, event, slice, moved) {
        const dragEvent = event as DragEvent;
        const files = Array.from(dragEvent.dataTransfer?.files ?? []);
        if (files.length > 0) {
          event.preventDefault();
          // Same paste-time guarantee as `handlePaste`: capture a mapped
          // bookmark at the drop point before the async upload starts.
          let at: SelectionBookmark | null = null;
          const found = view.posAtCoords({ left: dragEvent.clientX, top: dragEvent.clientY });
          if (found) {
            try {
              at = Selection.near(view.state.doc.resolve(found.pos)).getBookmark();
            } catch {
              at = null;
            }
          }
          if (!at) at = selectionMarker(editorRef.current);
          void insertFiles(files, { at });
          return true;
        }
        const dragging = view.dragging as {
          slice: Slice;
          move: boolean;
          node?: { from: number };
        } | null;
        // A multi-block range (selected with shift-click) moves as a whole
        // through the block-move engine, before the single-block indent path.
        const range = blockRangeRef.current;
        const draggedId = dragging?.node
          ? view.state.doc.nodeAt(dragging.node.from)?.attrs.id ?? blockIdAt(view.state.doc,dragging.node.from)
          : null;
        if (moved && dragging?.node && event.target instanceof Element && event.target.closest("[data-tab-panel],.latent-column,.latent-toggle[data-open=true]")) {
          const empty = event.target.closest(".latent-toggle-empty")?.closest(".latent-toggle")
            ?.querySelector("[data-node-view-content-react]");
          const hit=empty?{pos:view.posAtDOM(empty,empty.childNodes.length)}
            :view.posAtCoords({left:event.clientX,top:event.clientY});
          if (hit) {
            const tr=view.state.tr;
            let from=dragging.node.from;
            let count=1;
            if(range && draggedId && !tr.doc.resolve(from).depth) {
              const ids=topLevelBlockIds(tr.doc);
              const selected=resolveRange(ids,range);
              if(selected.includes(draggedId) && selected.length>1) {
                from=tr.doc.resolve(0).posAtIndex(ids.indexOf(selected[0]));
                count=selected.length;
              }
            }
            if(dropIntoPanel(tr,from,count,hit.pos,at=>{
              const el=view.nodeDOM(at);
              const rect=el instanceof HTMLElement ? el.getBoundingClientRect() : null;
              return rect ? event.clientY > rect.y + rect.height/2 : false;
            })) {
              event.preventDefault();
              if(tr.docChanged) {
                view.dispatch(tr);
                paintBlockRange(null);
                view.focus();
              }
              return true;
            }
          }
        }
        if (moved && range && draggedId !== null) {
          const ids = topLevelBlockIds(view.state.doc);
          const selected = resolveRange(ids, range);
          if (selected.includes(draggedId) && selected.length > 1) {
            const target = view.posAtCoords({ left: event.clientX, top: event.clientY });
            const targetId = target ? blockIdAt(view.state.doc, target.pos) : null;
            const targetIndex = targetId === null ? ids.length : ids.indexOf(targetId);
            const order = planBlockReorder(ids, range, targetIndex);
            if (order) {
              reorderTopLevelBlocks(view, order);
              paintBlockRange(null);
              event.preventDefault();
              return true;
            }
          }
        }
        // Horizontal drag from the handle nests/unnests; a purely vertical
        // drag keeps ProseMirror's stock reorder.
        const startX = dragStartXRef.current;
        if (moved && slice && slice.size > 0 && startX !== null) {
          const found = view.posAtCoords({
            left: event.clientX,
            top: event.clientY,
          });
          const zone = found ? dropZone(event.clientX, startX) : "align";
          const plan =
            found && zone !== "align"
              ? analyzeBlockDrop(view.state, {
                  slice,
                  moved,
                  dropPos: found.pos,
                  zone,
                  sourcePos: dragging?.node ? dragging.node.from : null,
                })
              : null;
          if (plan) {
            const chain = editorRef.current
              ?.chain()
              .command(({ tr }) => {
                tr.delete(plan.source.from, plan.source.to);
                const pos = tr.mapping.map(plan.insertPos);
                tr.replaceRange(pos, pos, new Slice(Fragment.fromArray([plan.node]), 0, 0));
                // Cursor into the moved item (forward from the gap), not the
                // listItem boundary — TextSelection.create(pos+1) there would
                // resolve to a non-inline parent and warn.
                tr.setSelection(Selection.near(tr.doc.resolve(pos)));
                return true;
              })
              .focus()
              .scrollIntoView();
            if (chain) {
              const nested = plan.nest
                ? chain.sinkListItem(plan.nest.itemType)
                : chain;
              if (nested.run()) return true;
            }
          }
        }
        return false;
      },
    },
    onSelectionUpdate: ({ editor: current }) => {
      const selection = current.state.selection;
      if (blockRangeRef.current && !(selection instanceof WholeBlockSelection)) {
        paintBlockRange(null);
      } else if (!blockRangeRef.current && selection instanceof WholeBlockSelection) {
        // A protected IME composition briefly needs a text caret. Restore
        // the same command range once the original block selection returns.
        const first = selection.$from.nodeAfter?.attrs.id, last = selection.$to.nodeBefore?.attrs.id;
        if (first && last) {
          blockRangeRef.current = selection.anchor > selection.head
            ? { anchorId:last, headId:first } : { anchorId:first, headId:last };
          setBlockSelected(selection.$to.index() - selection.$from.index());
        }
      }
      if (current.isFocused) window.dispatchEvent(new CustomEvent(SELECTION_CHANGED, { detail: pageId }));
    },
    onUpdate: ({ editor: e, transaction }) => {
      const current = committedDocument(e.state);
      const canWrite = e.isEditable;
      const commit = () => {
        if (parts && !lastSavedRef.current) {
          lastSavedRef.current = parts.baseline();
          historyBaseRef.current = lastSavedRef.current;
        }
        const snapshot = documentSnapshot(parts ? parts.complete(current) : current);
        if (canWrite) {
          if (onTemplateUpdate) onTemplateUpdate(snapshot.payload);
          else persist(snapshot, transaction.getMeta(TABLE_WIDTH_CHANGE) === true || transaction.getMeta("uiEvent") === "drop");
        }
        if (transaction.getMeta(blockIdsPluginKey) === "anchors") {
          if (!historyTimerRef.current) historyBaseRef.current = snapshot.payload;
          return;
        }
        recordSnapshot(snapshot.payload);
        if (!onTemplateUpdate) recordGlobalHistory(snapshot.payload);
      };
      composition.update(current, () => {
        if (parts && (!parts.ready || baselineRead.current)) {
          waitingEdit.current = commit;
          void finishEdit();
        } else commit();
      });
      // A preview or a formatting pass can update the doc with the same
      // range still selected. The mapped editor selection owns the highlight.
      if (blockRangeRef.current && !(e.state.selection instanceof WholeBlockSelection)) paintBlockRange(null);
      const created = canWrite && (createdBookmarkId(e.state, transaction) || createdTableId(e.state, transaction));
      if (created) paintBlockRange({ anchorId: created, headId: created }, true);
      // Block-reference integrity: a reference whose target block is gone is
      // surfaced so a broken transclusion is visible rather than silent.
      const broken = brokenBlockReferences(e.state.doc).length;
      setBrokenRefs((prev) => (prev === broken ? prev : broken));
    },
  }, [pageId, collab]);

  // Drain a final slider drag before Tiptap removes the node views. The
  // ordinary save cleanup below will persist the resulting editor snapshot.
  useLayoutEffect(() => () => {
    flushVisuals(editor);
    compositionContent.clear();
    composition.dispose();
  }, [editor, composition, compositionContent]);

  useEffect(() => {
    editorRef.current = editor;
    if (editor && !editor.isDestroyed && editor.isEditable !== editable) {
      editor.setEditable(editable, false);
    }
  }, [editor, editable]);

  useEffect(() => {
    if (editor && !editor.isDestroyed) return watchTextSelection(editor);
  }, [editor]);

  useEffect(() => {
    if (!editor || !editable || writing || !bubbleElement.current) return;
    return watchSelectionMenu(editor, bubbleElement.current);
  }, [editor, editable, writing]);

  useEffect(() => {
    historyBaseRef.current = initialBodyJson;
    if (historyTimerRef.current) {
      clearTimeout(historyTimerRef.current);
      historyTimerRef.current = null;
    }
  }, [initialBodyJson, pageId]);

  useEffect(
    () => () => {
      if (historyTimerRef.current) clearTimeout(historyTimerRef.current);
    },
    [],
  );

  // The source diff uses live ProseMirror positions, not editor.getJSON().
  // Do not give it the empty placeholders of a partially loaded document.
  const openSource = useCallback(async () => {
    if (!editor || !editable) return;
    try {
      if (parts && !parts.ready) await parts.load();
      if (editor.isDestroyed || !editor.isEditable || !editor.view.dom.isConnected) return;
      blockWindow?.reveal();
      if (parts && editor.state.doc.content.content.some(node => parts.ref(node))) {
        throw Error("Incomplete source");
      }
      setSourceOpen(true);
    } catch {
      if (!editor.isDestroyed) toast.error(t(locale, "somethingWentWrong"));
    }
  }, [editor, editable, blockWindow, parts, locale]);

  // Both editors remain mounted in a split view. Only the active page
  // may receive the title's caret or open its source panel.
  useEffect(() => {
    if (!editor || !editable) return;
    const accepts = (event: Event) => !editor.isDestroyed && editor.isEditable &&
      pageCommandAllowed(event, pageId, inPeek, editor.view.dom);
    const onFocusBody = (event: Event) => {
      if (!accepts(event)) return;
      event.preventDefault();
      // A second keystroke may arrive before commands.focus's animation frame.
      const { view, state } = editor;
      view.dispatch(state.tr.setSelection(Selection.atStart(state.doc)).scrollIntoView());
      view.focus();
    };
    const onSource = (event: Event) => {
      if (accepts(event)) void openSource();
    };
    window.addEventListener(FOCUS_PAGE_BODY_EVENT, onFocusBody);
    window.addEventListener(OPEN_PAGE_SOURCE_EVENT, onSource);
    return () => {
      window.removeEventListener(FOCUS_PAGE_BODY_EVENT, onFocusBody);
      window.removeEventListener(OPEN_PAGE_SOURCE_EVENT, onSource);
    };
  }, [editor, editable, pageId, inPeek, openSource]);

  // A sidebar or chat transition changes the document's position after
  // window.resize. The menu should track the final selection, even when no
  // text transaction follows. The scrolling container here is main, not window.
  useEffect(() => {
    if (!editor) return;
    const main = editor.view.dom.closest("main");
    let frame = 0;
    const update = () => {
      // Node selections and a hidden toolbar need no positioning transaction.
      if (frame || editor.isDestroyed || editor.state.selection.empty || !bubbleElement.current?.isConnected) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!editor.isDestroyed && bubbleElement.current?.isConnected)
          editor.commands.setMeta(selectionMenuKey, "updatePosition");
      });
    };
    const position = main?.classList.contains("workspace-main") && !inPeek
      ? trackReadingPosition(main, editor.view.dom) : null;
    const observer = new ResizeObserver(() => {
      position?.onResize();
      update();
    });
    observer.observe(editor.view.dom);
    if (main) observer.observe(main);
    main?.addEventListener("scroll", update, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      position?.destroy();
      main?.removeEventListener("scroll", update);
    };
  }, [editor, inPeek]);

  // Restore the per-page autocorrect preference and keep it in sync with the
  // header toggle. The preference is deliberately off on a new page.
  useEffect(() => {
    if (!editor) return;
    const apply = (event: Event) => {
      const detail = (event as CustomEvent<{ pageId?: string; enabled?: boolean }>).detail;
      if (detail?.pageId !== pageId || typeof detail.enabled !== "boolean" || editor.isDestroyed) return;
      editor.commands.setAutocorrect(detail.enabled);
    };
    const enabled = readAutocorrectPreference(pageId);
    if (editor.storage.autocorrect.enabled !== enabled) editor.commands.setAutocorrect(enabled);
    window.addEventListener(AUTOCORRECT_EVENT, apply);
    return () => window.removeEventListener(AUTOCORRECT_EVENT, apply);
  }, [editor, pageId]);

  // Recover a crash/refresh draft once per page. We offer it, never apply it
  // silently: the server copy may be newer than the local one.
  useEffect(() => {
    if (!editor || !editable || onTemplateUpdate || draftCheckedRef.current) return;
    draftCheckedRef.current = true;
    try {
      if (!collab && localVersions(window.localStorage, workspaceId, pageId).length) setHasVersions(true);
      const draft = readDraft(window.localStorage, pageId);
      if (draft && draft.payload !== JSON.stringify(editor.getJSON())) {
        if (!collab) offeredDraft.current = draft;
        setRecoverableDraft(draft);
      }
    } catch {
      // storage unavailable
    }
  }, [editor, editable, collab, onTemplateUpdate, pageId, workspaceId]);

  useEffect(() => {
    if (!editor || !parts || editor.isDestroyed) return;
    const dom = editor.view.dom;
    const failed = () => toast.error(t(locale, "somethingWentWrong"));
    dom.addEventListener("jarvis:part-error", failed);
    return () => dom.removeEventListener("jarvis:part-error", failed);
  }, [editor, locale, parts]);

  useBlockNavigation(editor, pageId, inPeek);

  useEffect(() => {
    if (!editor || !editable || collab || onTemplateUpdate) return;
    return registerTransferEditor(pageId, {
      editor,
      flush: runSave,
      saved: () => {
        if (parts && !lastSavedRef.current) {
          parts.readForCommand();
          return parts.baseline();
        }
        return lastSavedRef.current;
      },
      highlightComment(id) {
        if (!editor.isDestroyed) setActiveCommentHighlight(editor.view, id);
      },
      highlightDraft(spans) {
        if (!editor.isDestroyed) setDraftCommentHighlight(editor.view, spans);
      },
      selection: () => {
        const ids = blockRangeRef.current ? resolveRange(topLevelBlockIds(editor.state.doc), blockRangeRef.current) : [];
        return pageSelection(pageId, editor.state, ids);
      },
      clearSelection() {
        const { state, view } = editor;
        if (!state.selection.empty) {
          view.dispatch(state.tr.setSelection(Selection.near(state.selection.$to, -1))
            .setMeta("addToHistory", false).setMeta(selectionMenuKey, "hide"));
        }
        if (blockRangeRef.current) paintBlockRange(null);
        // The composer owns focus during a send. The normal focused-only
        // selection listener cannot clear this consumed anchor.
        else window.dispatchEvent(new CustomEvent(SELECTION_CHANGED, { detail: pageId }));
      },
      pending: () => composition.pending() || !!waitingEdit.current || pendingPayloadRef.current !== null || hasPendingVisual(editor),
      apply(body, source) {
        historyGeneration.current++;
        awaitingComparison.current = false;
        if (saveTimer.current) clearTimeout(saveTimer.current);
        if (historyTimerRef.current) clearTimeout(historyTimerRef.current);
        waitingEdit.current = null;
        pendingPayloadRef.current = null;
        // The server operation owns undo. Never enqueue another save for
        // its already committed document or move the caret to the end.
        try {
          const next = editor.schema.nodeFromJSON(body);
          const tr = externalEdit(editor.state, next, source === "agent");
          if (tr) editor.view.dispatch(tr);
        } catch {
          // Legacy notes may contain nodes missing from this editor version.
          editor.chain().setContent(body, { emitUpdate: false }).setMeta("addToHistory", false).run();
        }
        if (parts) {
          parts.replaceBase();
          historySeed.current = editor.state.doc;
        }
        lastSavedRef.current = JSON.stringify(body);
        historyBaseRef.current = JSON.stringify(editor.getJSON());
        const hadBlocks = !!blockRangeRef.current;
        paintBlockRange(null);
        // A remote edit can map the next selection, or collapse it, while
        // chat has focus. Never keep an excerpt tied to the previous doc.
        if (!hadBlocks) window.dispatchEvent(new CustomEvent(SELECTION_CHANGED, { detail: pageId }));
        setSaveState("saved");
      },
    });
  }, [collab, editable, editor, onTemplateUpdate, pageId, runSave, paintBlockRange, parts, composition]);

  useLayoutEffect(() => {
    if (editor && !editor.isDestroyed) return trackDocumentMotion(editor, toggleHeadingPluginKey, animateBlockMotion);
  }, [editor]);

  // The drag flag suspends layout animation while the pointer owns
  // the block. Clear it on drop *and* on every abort path (Escape, pointercancel,
  // a native dragend outside the handle) so an aborted drag can never leave
  // layout animations — or the rejection indicator — stuck on.
  useEffect(() => {
    const clear = () => {
      setDraggingFlag(false);
      dropRejectionKeyRef.current = "";
      setDropRejection(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") clear();
    };
    document.addEventListener("dragend", clear);
    document.addEventListener("drop", clear);
    document.addEventListener("pointercancel", clear);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("dragend", clear);
      document.removeEventListener("drop", clear);
      document.removeEventListener("pointercancel", clear);
      document.removeEventListener("keydown", onKeyDown);
      clear();
    };
  }, [setDraggingFlag]);

  useEffect(() => {
    if (!editor || !editable) return;
    return blockMarquee(editor, paintBlockRange, event => clickUnderContent(editor.view, event), () => {
      if (parts && !parts.ready) editor.view.dom.dispatchEvent(new Event(MATERIALIZE_BLOCK_EVENT));
      return !parts || parts.ready;
    });
  }, [editor, editable, parts, paintBlockRange]);

  useEffect(() => {
    if (editor && editable) return followDocumentMargins(editor);
  }, [editor, editable]);

  useEffect(() => {
    if (!editor || !editable) return;
    return handleDrags(editor, {
      position: () => chromePosRef.current,
      selected: () => blockRangeRef.current ? resolveRange(topLevelBlockIds(editor.state.doc), blockRangeRef.current) : [],
      begin: beginBlockDrag,
      end: endBlockDrag,
      moved: span => {
        const {doc,tr}=editor.state;
        if(!span || span.to>doc.content.size) return paintBlockRange(null);
        const a=doc.resolve(span.from), b=doc.resolve(span.to);
        if (!a.depth && !b.depth && a.nodeAfter === b.nodeBefore && a.nodeAfter &&
            ["taskList","orderedList","bulletList"].includes(a.nodeAfter.type.name)) {
          editor.view.dispatch(tr.setSelection(MarqueeRows.between(doc,a.pos+1,b.pos-1)).setMeta("addToHistory",false));
        } else if(!a.depth&&!b.depth&&a.nodeAfter?.attrs.id&&b.nodeBefore?.attrs.id)
          paintBlockRange({anchorId:a.nodeAfter.attrs.id,headId:b.nodeBefore.attrs.id});
        else if(a.depth>0&&a.sameParent(b)&&["taskList","orderedList","bulletList"].includes(a.parent.type.name))
          editor.view.dispatch(tr.setSelection(new MarqueeRows(a,b)).setMeta("addToHistory",false));
        else paintBlockRange(null);
      },
    });
  }, [editor, editable, beginBlockDrag, endBlockDrag, paintBlockRange]);

  // Keyboard parity for the row chrome: keep the ⋮⋮ / + affordances visible
  // while the editor holds focus, not only on pointer hover (DESIGN_SYSTEM §9).
  useEffect(() => {
    if (!editor) return;
    const onFocus = () => setEditorFocused(true);
    const onBlur = () => setEditorFocused(false);
    editor.on("focus", onFocus);
    editor.on("blur", onBlur);
    return () => {
      editor.off("focus", onFocus);
      editor.off("blur", onBlur);
    };
  }, [editor]);

  // Keep the decoration layer in step with a refreshed comment list. The
  // extension filters stale ranges against the live doc, so a local edit cannot
  // repaint text that no longer matches the persisted quote.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (commentAnchors.length) blockWindow?.reveal();
    setCommentHighlightAnchors(editor.view, commentAnchors);
  }, [editor, commentAnchors, blockWindow]);

  /**
   * Tell the panel when a local edit invalidates a persisted range. The quote is
   * kept; only the "exact range" claim is withdrawn. Reporting on every editor
   * update (not just mount) keeps the badge honest while typing, before the
   * next server refresh.
   */
  useEffect(() => {
    if (!editor || typeof window === "undefined") return;
    const report = () => {
      if (editor.isDestroyed) return;
      const detail: CommentAnchorStateRequest = {
        pageId,
        staleIds: staleAnchorIds(editor.state.doc, commentAnchors),
      };
      window.dispatchEvent(
        new CustomEvent(COMMENT_ANCHOR_STATE_EVENT, { detail }),
      );
    };
    report();
    editor.on("update", report);
    return () => {
      editor.off("update", report);
    };
  }, [editor, pageId, commentAnchors]);

  /**
   * Panel → editor jump. A valid range selects and scrolls to the exact words
   * and flashes its decoration; a stale/legacy anchor still lands on the block
   * (jumping stays useful without pretending the range is intact).
   */
  useEffect(() => {
    if (!editor) return;
    let timer: number | null = null;
    const onJump = (event: Event) => {
      const detail = (event as CustomEvent<CommentJumpRequest>).detail;
      if (!detail || (detail.pageId && detail.pageId!==pageId) || typeof detail.blockId !== "string") return;
      // Opening a reply is navigation. Preserve the caret, selection, and
      // focus of the discussion. A text selection would open the formatting toolbar.
      if (detail.revealOnly) {
        if (timer !== null) window.clearTimeout(timer);
        setActiveCommentHighlight(editor.view, detail.commentId);
        revealBlock(editor.view, detail.blockId, detail.commentId);
        return;
      }
      const doc = editor.state.doc;
      const range =
        detail.from !== undefined &&
        detail.from !== null &&
        detail.to !== undefined &&
        detail.to !== null
          ? rangeFromAnchor(doc, {
              blockId: detail.blockId,
              from: detail.from,
              to: detail.to,
              quote: detail.quote,
              relocate:true,
            })
          : null;
      if (range !== null) {
        editor.chain().focus().setTextSelection(range).scrollIntoView().run();
      } else {
        const start = blockContentStart(doc, detail.blockId);
        if (start === null) return;
        editor.chain().focus().setTextSelection(start).scrollIntoView().run();
      }
      setActiveCommentHighlight(editor.view, detail.commentId);
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!editor.isDestroyed) setActiveCommentHighlight(editor.view, null);
      }, 2400);
    };
    window.addEventListener(COMMENT_JUMP_EVENT, onJump);
    window.dispatchEvent(new CustomEvent(COMMENT_JUMP_READY, {detail:pageId}));
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener(COMMENT_JUMP_EVENT, onJump);
    };
  }, [editor,pageId]);

  // Seed the shadow history with the document's initial state, once per editor
  // instance, so the first user edit yields exactly one undoable step.
  useEffect(() => {
    if (!editor || seededEditorRef.current === editor) return;
    seededEditorRef.current = editor;
    historySeed.current = editor.state.doc;
    snapshotsRef.current = createStack<string>({ limit: SNAPSHOT_HISTORY_LIMIT });
  }, [editor]);

  // Test hook: Playwright opts in with an init script (`window.__LATENT_E2E`),
  // so the editor is only reachable from an automation session.
  useEffect(() => {
    if (!editor || typeof window === "undefined") return;
    const w = window as unknown as { __LATENT_E2E?: boolean; __latentEditor?: Editor };
    if (!w.__LATENT_E2E) return;
    w.__latentEditor = editor;
    return () => {
      if (w.__latentEditor === editor) delete w.__latentEditor;
    };
  }, [editor]);

  // Seed a fresh collaborative document from the stored content, once.
  useEffect(() => {
    if (!editor || !collab) return;
    const seed = () => {
      if (editor.isDestroyed || collab.ydoc.getXmlFragment("default").length > 0) return;
      editor.commands.setContent(
        (initialContent as object) ?? {
          type: "doc",
          content: [{ type: "paragraph" }],
        },
        { emitUpdate: false },
      );
    };
    if (collab.provider.synced) queueMicrotask(seed);
    else collab.provider.once("sync", seed);
    return () => { collab.provider.off("sync", seed); };
  }, [editor, collab, initialContent]);

  // Persist the last edit when the editor unmounts: cancel the debounce and
  // flush both the in-flight snapshot and anything buffered offline. Without
  // this the pending write dies with the timer.
  useEffect(
    () => () => {
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
      if (pendingPayloadRef.current !== null || waitingEdit.current) void runSave();
    },
    [runSave],
  );

  if (!editor) {
    return <DocumentLead content={initialContent} anchors={commentAnchors} />;
  }

  const restoreDraft = () => {
    if (!recoverableDraft) return;
    if (!collab) {
      setReview("recovery");
      return;
    }
    try {
      editor.commands.setContent(JSON.parse(recoverableDraft.payload));
      persist(recoverableDraft.payload);
      setRecoverableDraft(null);
    } catch {
      setRecoverableDraft(null);
    }
  };

  const discardDraft = () => {
    offeredDraft.current = null;
    try {
      if (recoverableDraft) clearMatchingDraft(window.localStorage, pageId, recoverableDraft.payload);
    } catch {
      // storage unavailable
    }
    setRecoverableDraft(null);
  };

  const applyReview = (current: string, target: string) => {
    // The dialog has just re-read the latest revision. Keep this final guard,
    // verified backup and dispatch synchronous so no new keystroke can slip in.
    if (!review || editor.isDestroyed || !editor.isEditable || editor.view.composing ||
        composition.pending() || hasPendingVisual(editor) || waitingEdit.current ||
        (parts && !parts.ready)) return "changed" as const;
    const pending = pendingPayloadRef.current;
    const live = committedDocument(editor.state);
    if (documentSnapshot(parts ? parts.complete(live) : live).payload !== current ||
        (review === "conflict" ? pending !== current || saveState !== "conflict" : pending !== null)) {
      return "changed" as const;
    }
    const validated = pageSaveSnapshot(target);
    if (!validated.ok) return "invalid" as const;
    const next = editor.schema.nodeFromJSON(editingDocument(JSON.parse(validated.payload)));
    next.check();
    const restore = review !== "conflict";
    const tr = restore
      ? separateEdit(editor.state.tr.replaceWith(0, live.content.size, next.content))
      : externalEdit(editor.state, next, false);
    try {
      if (!keepLocalVersion(window.localStorage, workspaceId, pageId, current)) return "storage" as const;
    } catch {
      return "storage" as const;
    }
    setHasVersions(true);
    if (review === "recovery") {
      offeredDraft.current = null;
      setRecoverableDraft(null);
    }
    if (tr) editor.view.dispatch(tr);
    paintBlockRange(null);
    if (!restore) {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (historyTimerRef.current) clearTimeout(historyTimerRef.current);
      historyTimerRef.current = null;
      parts?.replaceBase();
      historyGeneration.current++;
      awaitingComparison.current = false;
      lastSavedRef.current = target;
      historyBaseRef.current = JSON.stringify(editor.getJSON());
      historySeed.current = editor.state.doc;
      pendingPayloadRef.current = null;
      try { clearMatchingDraft(window.localStorage, pageId, current); } catch { /* Backed up above. */ }
      if (recoverableDraft?.payload === current) setRecoverableDraft(null);
      setSaveState("saved");
      toast.dismiss("save-conflict-" + pageId);
    }
    return "ok" as const;
  };

  // The bottom breathing room (30vh) belongs to the editable area itself — see
  // `.latent-page-canvas .ProseMirror` in globals.css — so a click in it is a click
  // in the document and `clickUnderContent` can start the paragraph there. The
  // caret at the end of a long page can still be scrolled up to the middle of the
  // viewport instead of staying pinned to the bottom edge.
  return (
    <EditorTools pageId={pageId} locale={locale} allowReload={!collab && !onTemplateUpdate && !recoverableDraft}>
    <div
      className={`latent-editor latent-page-canvas relative ${dragActiveClass(dragging)}`.trim()}
      data-editor-page={pageId}
      data-writing={writing ? "true" : undefined}
      data-undo-depth={snapshotDepth.undoable}
      data-redo-depth={snapshotDepth.redoable}
      data-block-selected={blockSelected}
      data-dragging={dragging ? "true" : undefined}
    >
      <style>{selectionPaintRule}</style>
      <PresentationLauncher editor={editor} pageId={pageId} workspaceSlug={workspaceSlug} locale={locale} inPeek={inPeek}/>
      <PageOutline editor={editor} locale={locale} pageId={pageId}/>
      <PageRowPreview editor={editor} pageId={pageId} workspaceId={workspaceId} locale={locale} />
      {editable && (
        <>
          <BubbleMenu
            editor={editor}
            ref={bubbleElement}
            className="selection-anchor"
            options={menuPlacement}
            getReferencedVirtualElement={bubbleAnchor}
            pluginKey={selectionMenuKey}
            updateDelay={0}
            resizeDelay={16}
            shouldShow={keepBubbleMenu}
          >
            <BubbleToolbar
              pageId={pageId}
              workspaceSlug={workspaceSlug}
              editor={editor}
              onWrite={onTemplateUpdate ? undefined : writeHere}
              template={!!onTemplateUpdate}
              locale={locale}
              onPanelOpenChange={setBubblePanelOpen}
              onTurnPage={collab||onTemplateUpdate?undefined:destination=>void convertLine(undefined,destination)}
            />
          </BubbleMenu>

          <DragHandle
            editor={editor}
            pluginKey={rowHandleKey}
            nested={nestedBlockDrag}
            onNodeChange={({ node, pos }) => {
              chromePosRef.current = node ? pos : null;
              setChromeVisible(node !== null);
              // Preserve the last row's offset through the exit animation.
              if (node) {
                setTableHandle(node.type.name === "table");
                setHeadingLevel(node.type.name === "heading" ? node.attrs.level : 0);
              }
            }}
            onElementDragStart={(event) => {
              dragStartXRef.current = event.clientX;
              beginBlockDrag();
            }}
            onElementDragEnd={() => {
              dragStartXRef.current = null;
              endBlockDrag();
            }}
          >
            <EditorRowChrome
              locale={locale}
              state={{ hovered: chromeVisible, focused: editorFocused }}
              onAdd={addAdjacentBlock}
              onMenu={showBlockMenu}
              tableHandle={tableHandle}
              headingLevel={headingLevel}
            />
          </DragHandle>

          {toolsHost && createPortal(
            <>
              <HistoryControls editor={editor} locale={locale} onOpenSource={() => {
                const menu = toolsHost.closest("details");
                if (menu) menu.open = false;
                void openSource();
              }} />
              <SuggestionsControls editor={editor} locale={locale} pageId={pageId} emptyReviewAt={emptyReviewAt} />
            </>, toolsHost
          )}
        </>
      )}

      {editor && editable && !collab && !onTemplateUpdate && (
        <MoveBlocksDialog editor={editor} pageId={pageId} workspaceSlug={workspaceSlug}
          workspaceId={workspaceId} locale={locale} />
      )}
      {editor && <PageFind pageId={pageId} editor={editor} inPeek={inPeek} editable={editable} locale={locale} />}
      <DiagramPresenceProvider awareness={collab?.provider.awareness ?? null}>
        <BlockContextMenu editor={editor} editable={editable} template={!!onTemplateUpdate} workspaceId={workspaceId} pageId={pageId}
          workspaceSlug={workspaceSlug} flush={runSave} canTransfer={!collab && !onTemplateUpdate} getBlockRange={getBlockRange}
          paintBlockRange={paintBlockRange}
          onWrite={onTemplateUpdate ? undefined : writeHere} onTurnPage={collab || onTemplateUpdate ? undefined : (at,destination)=>void convertLine(at,destination)} locale={locale}>
          <DocumentContent editor={editor} desktop={desktopView} blockWindow={blockWindow} />
        </BlockContextMenu>
      </DiagramPresenceProvider>

      {editable && recoverableDraft && (
        <div
          role="status"
          className="mt-3 flex flex-wrap items-center gap-2 rounded-control border border-border bg-surface px-3 py-2 text-sm"
        >
          <span>{locale.startsWith("zh") ? "已找回上次未保存的草稿。" : "Unsaved changes from a previous session were recovered."}</span>
          <button
            type="button"
            onClick={restoreDraft}
            className="focus-ring rounded-control bg-action px-2 py-1 text-xs text-action-fg"
          >
            {collab ? t(locale, "restore") : locale.startsWith("zh") ? "查看草稿" : "Review draft"}
          </button>
          <button
            type="button"
            onClick={discardDraft}
            className="focus-ring rounded-control border border-border px-2 py-1 text-xs"
          >
            {locale.startsWith("zh") ? "丢弃草稿" : "Discard draft"}
          </button>
        </div>
      )}

      {editable && !collab && !onTemplateUpdate && review && (
        <SaveReviewDialog mode={review} draft={recoverableDraft} editor={editor} locale={locale} workspaceId={workspaceId}
          pageId={pageId} parts={parts} desktop={localSave} close={() => setReview(null)} apply={applyReview} />
      )}

      {editable && (
        <PageSourceDialog
          editor={editor}
          locale={locale}
          open={sourceOpen}
          onOpenChange={setSourceOpen}
        />
      )}

      {dropRejection && (
        <div
          data-invalid="true"
          role="status"
          aria-label={t(locale, "invalidDropTarget")}
          className="pointer-events-none fixed flex items-center gap-1 rounded-control border border-danger bg-danger-soft px-1.5 py-0.5 text-xs font-medium text-danger"
          style={{ left: dropRejection.x, top: dropRejection.y, zIndex: Z.drag }}
        >
          <span aria-hidden="true">⊘</span>
          {t(locale, "invalidDropTarget")}
        </div>
      )}

      {editable && (
        <>
          {!writing&&<TableControls editor={editor} locale={locale}/>}
          {!isSkillPage && !inPeek && !recoverableDraft && !writing && (
            <PageStarter editor={editor} locale={locale} workspaceId={workspaceId} pageId={pageId} workspaceSlug={workspaceSlug}
              collaborative={Boolean(collab)} flush={runSave} onWrite={writeHere} />
          )}
          {writing && (
            <InlineWriter editor={editor} session={writing} locale={locale}
              workspaceId={workspaceId} slug={workspaceSlug} onDismiss={() => setWriting(null)} />
          )}
          <EquationEditor editor={editor} locale={locale} />
          {pastedLink && <PasteLinkMenu editor={editor} target={pastedLink} locale={locale}
            workspaceSlug={workspaceSlug} close={dismissLink}
            onImportPost={onTemplateUpdate||collab?undefined:()=>void importPastedPost(editor,pastedLink,{workspaceId,pageId,locale})} />}
          <SlashMenu
            template={!!onTemplateUpdate} editor={editor} pageId={pageId}
            canTransfer={!collab && !onTemplateUpdate}
            workspaceId={workspaceId}
            onWrite={writeHere}
            locale={locale}
            onCreate={(type, layout, turn,customPage) => { if(turn) void convertLine(); else void createChild(type, undefined, layout,customPage); }}
            onPickFile={(kind) => {
              const slot={id:crypto.randomUUID(),kind};
              if(editor.commands.insertContent({type:"mediaSlot",attrs:slot}))requestMedia(slot);
            }}
          />
          {mediaRequest && <MediaPicker key={mediaRequest.id} editor={editor} locale={locale} workspaceId={workspaceId}
            slot={mediaRequest} upload={requestMedia} onClose={closeMedia} />}
          <InlinePicker editor={editor} workspaceId={workspaceId} locale={locale}/>
          <MentionMenu editor={editor} workspaceId={workspaceId} pageId={pageId} locale={locale}
            onCreate={link => { void createChild("PAGE", link); }} />
        </>
      )}

      <div className="document-status pointer-events-none absolute right-0 flex items-center gap-2 text-xs text-muted" role="status">
        {collab && participants.length > 0 && (
          <div
            className="pointer-events-auto flex items-center"
            aria-label={t(locale, "liveWord")}
          >
            {participants.map((participant) => {
              const label = cursorLabel(participant);
              return (
                <span
                  key={participant.id}
                  role="img"
                  aria-label={label}
                  title={label}
                  className="-ml-1.5 grid h-6 w-6 place-items-center rounded-full border-2 border-bg text-3xs font-medium text-white first:ml-0"
                  style={{ backgroundColor: presenceColor(participant.color) }}
                >
                  {initials(label)}
                </span>
              );
            })}
          </div>
        )}
        {collab && (
          <span
            className="flex items-center gap-1 rounded-chip bg-surface px-1.5 py-0.5"
            data-collab-status={collabStatus}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                collabStatus === "connected" ? "bg-success" : "bg-warning"
              }`}
            />
            {t(locale, "liveWord")} · {peers}
          </span>
        )}
        {brokenRefs > 0 && (
          <span
            className="pointer-events-auto flex items-center gap-1 rounded-chip bg-surface px-1.5 py-0.5 text-danger"
            data-broken-refs={brokenRefs}
            title={t(locale, "somethingWentWrongDot")}
          >
            {t(locale, "linkedReferences")} · {brokenRefs}
          </span>
        )}
        {saveState === "saving" && <span className="sr-only">{t(locale, "saving")}</span>}
        {saveState === "saved" && <span className="sr-only">{t(locale, "savedWord")}</span>}
        {editable && hasVersions && (saveState === "idle" || saveState === "saved") && (
          <button type="button" data-testid="local-versions" onClick={() => setReview("versions")}
            className="focus-ring pointer-events-auto rounded-control px-1.5 hover:bg-surface-2 hover:text-fg">
            {locale.startsWith("zh") ? "本机备份" : "Local backups"}
          </button>
        )}
        {saveState === "conflict" && (
          <button type="button" data-testid="save-conflict" onClick={() => setReview("conflict")}
            className="focus-ring pointer-events-auto rounded-control border border-border bg-bg px-1.5 text-danger hover:bg-surface-2">
            {locale.startsWith("zh") ? "保存冲突 · 查看差异" : "Save conflict · Compare"}
          </button>
        )}
        {saveState === "error" && (
          <span className="pointer-events-auto flex items-center gap-1 text-danger">
            {t(locale, "saveFailed")}
            <button
              type="button"
              onClick={() => void runSave()}
              className="rounded-control border border-border px-1 text-xs text-fg hover:bg-surface-2"
            >
              {t(locale, "retry")}
            </button>
          </span>
        )}
      </div>
    </div>
    </EditorTools>
  );
}
