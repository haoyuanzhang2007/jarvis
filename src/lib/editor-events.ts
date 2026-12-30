/**
 * Editor event names and their payloads.
 *
 * These constants live outside the components that consume them so a toolbar or
 * menu does not pull the whole comment/equation panel into its module graph just
 * to dispatch an event. The component modules re-export them for compatibility.
 */
/** The drag handle dispatches on its own editor, never another split view. */
export const OPEN_BLOCK_MENU = "latent:open-block-menu";
export const OPEN_BLOCK_PICKER = "latent:open-block-picker";
export type BlockMenuRequest = {
  fromHandle?: boolean;
  pos: number;
  x: number;
  y: number;
  range?: import("./block-selection").MaybeRange;
};
export const EDIT_LINK_EVENT = "latent:link-selection";
export function openSelectedLink() {
  const root = document.activeElement?.closest('.ProseMirror[contenteditable="true"]');
  return root ? !root.dispatchEvent(new Event(EDIT_LINK_EVENT, {cancelable:true})) : false;
}

export const COMMENT_EVENT = "latent:comment";
/** Panel → editor: jump to a persisted anchor and flash its exact range. */
export const COMMENT_JUMP_EVENT = "latent:comment-jump";
/** The document can mount after a deep-linked discussion pane. */
export const COMMENT_JUMP_READY = "latent:comment-jump-ready";
/** Editor → panel: which persisted ranges no longer match the live document. */
export const COMMENT_ANCHOR_STATE_EVENT = "latent:comment-anchor-state";
export const EQUATION_EVENT = "latent:equation";
/** A successful insert needs the page visible for focus and Cmd+Z. */
export const REVEAL_INSERTION_EVENT = "latent:reveal-insertion";

/** Page header → body editor: put the caret in the first body block. */
export const FOCUS_PAGE_BODY_EVENT = "latent:focus-page-body";
/** Page header → body editor: turn automatic word correction on/off. */
export const AUTOCORRECT_EVENT = "latent:autocorrect";
/** Bottom editor bar → body editor: open the Markdown source panel. */
export const OPEN_PAGE_SOURCE_EVENT = "latent:open-page-source";

/**
 * A captured selection handed to the comment composer. `from`/`to` are UTF-16
 * offsets inside `blockId`'s plain text, or omitted for a block/page comment.
 */
export type CommentRequest = {
  /** Choose an emoji for a text range without creating a written reply. */
  reaction?: boolean;
  /** Explicit selection of a workspace agent in the editor, never a sent instruction. */
  agentToken?: string;
  /** Identifies one explicit @agent chip within its page and block. */
  agentMentionKey?: string;
  origin?:HTMLElement;
  spans?: import("./discussion-spans").DiscussionSpan[];
  propertyId?: string;
  /** The composer explains a selection over the range limit. */
  oversized?: boolean;
  bounds?:()=>{top:number;bottom:number;left:number;right:number}|null;
  pageId?:string;
  quote?: string;
  blockId?: string;
  from?: number;
  to?: number;
};

/** The panel's jump request for an existing root comment. */
export type CommentJumpRequest = {
  pageId?:string;
  /** The discussions pane owns the active decoration and keeps focus. */
  revealOnly?: boolean;
  commentId: string;
  blockId: string;
  quote?: string | null;
  from?: number | null;
  to?: number | null;
};

/** Live staleness report from the editor after a document change. */
export type CommentAnchorStateRequest = {
  pageId?:string;
  /** Comment ids whose quote no longer matches their block's live text. */
  staleIds: string[];
};

export type EquationRequest = {
  owner?: HTMLElement;
  kind: "inline" | "block";
  latex?: string;
  selectAll?: boolean;
  /** Position of an existing equation node being edited. */
  pos?: number | null;
  /**
   * Selection replaced by an inline equation, or complete block boundaries
   * for Turn into → Block equation. For inline math, when omitted the
   * equation editor captures the live editor selection as the dialog opens, so
   * confirming replaces the selected text instead of duplicating it.
   */
  from?: number;
  to?: number;
};

/** localStorage key holding the per-page autocorrect preference. */
export function autocorrectStorageKey(pageId: string): string {
  return `latent:autocorrect:${pageId}`;
}

/** Read the persisted autocorrect preference; storage failures fail closed. */
export function readAutocorrectPreference(pageId: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(autocorrectStorageKey(pageId)) === "1";
  } catch {
    return false;
  }
}

/** Persist the preference and notify the editor in the same tick. */
export function writeAutocorrectPreference(pageId: string, enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(autocorrectStorageKey(pageId), enabled ? "1" : "0");
  } catch {
    // storage unavailable: the toggle still applies for this session
  }
  window.dispatchEvent(
    new CustomEvent(AUTOCORRECT_EVENT, { detail: { pageId, enabled } }),
  );
}

/** Ask the editor to put the caret in the first body block. */
export function focusPageBody(pageId: string): boolean {
  if (typeof window === "undefined") return false;
  return !window.dispatchEvent(new CustomEvent(FOCUS_PAGE_BODY_EVENT, { detail: { pageId }, cancelable: true }));
}

/** Ask the editor to open the Markdown source view. */
export function openPageSource(pageId?: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_PAGE_SOURCE_EVENT, { detail: { pageId } }));
}

/** A title can hand off focus after a blur/save tick. If the user has
 * switched panes in that time, neither document should steal it back. */
export function pageCommandAllowed(event: Event, pageId: string, inPeek: boolean, owner: HTMLElement) {
  const target = (event as CustomEvent<{ pageId?: string }>).detail?.pageId;
  return (target === undefined || target === pageId) && pageFindAllowed(inPeek, owner);
}

/** Find in the active document or the visible database. */
// A DOM-dependent block jump must resolve against a live node, even when
// its position is currently represented by a reading-window placeholder.
export const MATERIALIZE_BLOCK_EVENT = "latent:materialize-block";
export const FIND_PAGE_EVENT = "latent:find-page";

export function isPageFindKey(event: KeyboardEvent): boolean {
  return (event.metaKey || event.ctrlKey) && !(event.metaKey && event.ctrlKey) && !event.shiftKey && !event.isComposing &&
    (event.code === "KeyF" || event.key.toLowerCase() === "f");
}

export function pageFindAllowed(inPeek: boolean, owner?: HTMLElement | null) {
  if (owner?.closest('[data-document-active="false"]')) return false;
  if (!!document.querySelector('.db-peek[data-state="open"]') !== inPeek) return false;
  if (document.querySelector('[role="dialog"]:not([data-state="closed"]):not([data-center-peek]), [role="menu"][data-state="open"]')) return false;
  return !document.activeElement?.closest(".assistant-dock, .sidebar-view input");
}
