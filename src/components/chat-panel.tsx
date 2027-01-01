"use client";

import { NEWLINE_KEY, sendsMessage, useDevicePreference } from "@/components/device-preferences";

import {ChatImportDialog} from "@/components/chat-import";
import {FileInput as TranscriptIcon, MessagesSquare as ImportChatIcon} from "lucide-react";
import { formatRelativeTime } from "@/lib/i18n-format";
import { desktopLabel } from "@/lib/desktop-locale";
import type { Attachments } from "./use-agent-attachments";
import { AgentAvatar } from "./agent-avatar";
import { useAgentIdentity } from "./agent-profile-context";
import {useCustomAgents} from "./custom-agents-context";
import type {AgentCard} from "@/lib/custom-agent";
import { markChatAction } from "@/server/actions/chat-history";
import { ChatModeItems, useChatLayout } from "./chat-dock";
import { AnswerFeedback, ChatHistoryPicker, pinLabel, useChatPin } from "./chat-history";
import {useChatWindow} from "./use-chat-window";
import { ALL_SOURCES, type AgentSources } from "@/lib/agent-sources";
import { webSources, type WebSource } from "@/lib/web-sources";
import { useChatWeb, WebSearchButton, WebSourceList } from "./chat-web";
import {ChatCodexUsage} from "./chat-codex-usage";
import { hintLocalCodex } from "./read-codex-status";
import { ChatExecutionTarget, CloudAgentLabel, type ExecutionTarget } from "./chat-execution-target";
import {ChatDictation} from "./chat-dictation";
import { ChatSourcesMenu } from "./chat-sources-menu";
import { ChatSourcePicker } from "./chat-source-picker";
import {
  chatMentionAt, insertChatMention, MAX_CHAT_PAGES, storedChatPageIds, type ChatDraft, type ChatMention,
} from "@/lib/chat-mentions";
import { PageGlyph } from "@/components/page-glyph";
import {
  forwardRef,
  memo,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useTransition,
  useSyncExternalStore,
} from "react";
import type { LiHTMLAttributes, ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  ArchiveRestore,
  Pencil,
  ArrowDown,
  ArrowUp,
  ChevronsRight,
  CheckSquare,
  FileText,
  Paperclip,
  TextSelect,
  Rows3,
  FolderKanban,
  FileCode,
  MessageCircle,
  AlignLeft,
  Lightbulb,
  Pin,
  Link2,
  ChevronRight,
  Settings,
  Trash2,
  Undo2,
  NotebookText,Presentation,Table2,ChartNoAxesCombined,CalendarClock,
  BookOpen,
  Zap,
  Check,
  Copy,
  Gauge,
  MessageCirclePlus,
  Minus,
  Minimize2,
  MoreHorizontal,
  RefreshCw,
  Sparkles,
  Square,
  TriangleAlert,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  createChatThreadAction,
  deleteChatThreadAction,
  executeChatActionAction,
  regenerateChatAnswerAction,
} from "@/server/actions/chat";
import type {EditorRequest} from "./editor/skill-commands";
import { ChatSkills } from "./chat-skills";
import { useSkills } from "./skill-context";
import { skillTitle } from "@/lib/agent-skills";
import {chatSlashAt,replaceChatSlash,type ChatSlash} from "@/lib/chat-skills";
import type { ChatActionProposal } from "@/lib/chat-actions";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useWorkspacePages } from "@/components/workspace-pages";
import { Skeleton } from "@/components/ui/skeleton";
import { Tag } from "@/components/ui/tag";
import { Textarea } from "@/components/ui/input";
import { ChatAnswerItems } from "@/components/chat-answer-menu";
import { describeActionError, safeAction } from "@/lib/actions-client";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Markdown } from "@/components/markdown";
import { useReplyMotion } from "./brand/reply-motion";
import { trackReplyMotion } from "./brand/track-reply-motion";
import { JarvisMark, type JarvisMotion } from "@/components/brand/jarvis-mark";
import { attachmentHint } from "@/lib/agent-files";
import { useAgentSelection } from "@/components/use-agent-selection";
import { AgentReads } from "./agent-reads";
import { AgentChanges } from "@/components/agent-changes";
import { AgentSuggestions } from "@/components/agent-suggestions";
import { activitySummary } from "@/lib/agent-verbs";
import { agentUndoLabel, type AgentChange } from "@/lib/agent-changes";
import {observeStage,readFeedback,readSteps,updateSteps,type AgentStep,type LocalFeedback} from "@/lib/agent-progress";
import {defaultPolicy,decodeChoice,encodeChoice,parseDecision,levelNames,taskNames,reviewCandidate,type CodexDecision,type Target} from "@/lib/codex-routing";
import {ChatCodexChoice,DecisionBadge,hasModelSuggestions,useSuggestedDecision} from "./codex-choice";
import {AgentTimeline} from "./agent-timeline";
import { consumeChat } from "@/lib/chat-stream";
import { activeDatabase, activeRowSelection, clearSelectedRows, subscribeView } from "@/lib/agent-view";
import { notifyRowChanges } from "@/lib/row-sync";
import { flushLivePages, syncAgentPages } from "@/lib/live-pages";
import { codexName } from "@/lib/codex-model";
import { saveAnswerTableAction, undoAgentChangesAction } from "@/server/actions/agent";
import { contentHashOf } from "@/lib/page-snapshots";
import { ChatModelPicker } from "@/components/chat-model-picker";
import {
  effectiveChatModel,
  readChatModelPreference,
  writeChatModelPreference,
  chatModelOverride,
  type ChatModelInfo,
} from "@/lib/chat-model";
import {openDiscussions} from "@/lib/discussions";
import { OPEN_CHAT_EVENT } from "@/components/topbar/chat-bridge";
import { clampContextBudget, DEFAULT_CONTEXT_BUDGET, MAX_CONTEXT_BUDGET, MIN_CONTEXT_BUDGET, fitConversation } from "@/lib/conversation-history";
import { Z, TAG_PALETTE, type TagHue } from "@/lib/design-tokens";
import {
  assembleContext,
  estimateTokens,
  type ContextDoc,
} from "@/lib/ai-context";

export type ChatMessageMeta = {
  executionTarget?: ExecutionTarget;
  discussion?:{pageId:string;rootId:string;commentId:string};
  decision?: CodexDecision;
  steps?:AgentStep[];
  localFeedback?:LocalFeedback;
  webSources?: WebSource[];
  elapsedMs?:number;
  changes?: AgentChange[];
  suggestions?: import("@/lib/agent-suggestions").AgentSuggestion[];
  activity?: string[];
  reads?: import("@/lib/agent-changes").AgentRead[];
  clarification?: boolean;
  interrupted?: boolean;
  attachments?: { name: string; size: number }[];
  skill?:{pageId:string;title:string};
  hadView?:boolean;
  hadSelection?:boolean;
  selectedPages?: { id: string; title: string; icon: string | null }[];
  intents?: string[];
  references?: { id: string; title: string; icon: string | null }[];
  model?: string;
  provider?: string;
  savedPageId?: string;
  savedPageTitle?: string;
  /** Context budget accounting stored with the answer, when available. */
  contextTokens?: number;
  budgetTokens?: number;
  droppedTurns?: number;
  truncated?: boolean;
  /** A pending chat action the user can confirm (rendered as a button). */
  proposal?: ChatActionProposal;
  /** Set once a proposal has been applied — the confirm button disappears. */
  applied?: boolean;
  appliedAction?: string;
};

export type PanelMessage = {
  helpful?: boolean|null;
  id: string;
  body: string;
  role?: string;
  createdAt: string | Date;
  meta?: unknown;
  user: { name: string; email: string } | null;
};

export type PanelThread = {
  summaryOnly?: boolean;
  updatedAt?: Date|string;
  unread?: boolean;
  archivedAt?: Date|string|null;
  agentId?: string|null;
  pinnedAt?: string|Date|null;
  messageCount?: number;
  id: string;
  title: string;
  pageId: string | null;
  page: { id: string; title: string; icon: string | null } | null;
  messages: PanelMessage[];
};

const PAGE_PROMPTS = [
  { icon: BookOpen, label: "Explain this lesson", prompt: "Read the whole page. Explain its main relationships with a diagram here in chat. Use an interactive visual when it helps." },
  { icon: AlignLeft, label: "Summarize this page", prompt: "Summarize this page in three bullets and list any open tasks." },
  { icon: MessageCircle, label: "Summarize page comments", prompt: "Read this page and its discussions. Group unresolved comments by topic, quote the relevant passages and suggest next steps." },
  { icon: FileCode, label: "Create HTML", prompt: "Use this page to make an interactive HTML demo in chat. Use real data from the page. Include controls and explain what changes." },
];

const FULL_PROMPTS=[
 {icon:CalendarClock,label:"Plan",prompt:"Review my local notes, meetings and open tasks. Create a realistic plan for "},
 {icon:Presentation,label:"Slides",prompt:"Turn the material into a slide-by-slide presentation with key points, illustrations and speaker notes. Topic or source: "},
 {icon:Table2,label:"Spreadsheets",prompt:"Organize the following data into a spreadsheet with labeled columns, formulas and a summary. Data: "},
 {icon:BookOpen,label:"Research",prompt:"Research the following question using available sources. Distinguish evidence from inference and cite the sources. Question: "},
 {icon:ChartNoAxesCombined,label:"Visualize",prompt:"Explain the following idea with an interactive visual in this conversation. Make the most useful parameters adjustable. Idea: "},
];

const WORKSPACE_PROMPTS = [
  { icon: CheckSquare, label: "What should I do next?", prompt: "Based on my notes, projects and open tasks, what should I focus on next?" },
  { icon: FolderKanban, label: "Summarize my projects", prompt: "List my projects with their status, due dates and milestone progress." },
  { icon: NotebookText, label: "Prepare a study guide", prompt: "Use my notes to prepare a study guide with examples and an interactive diagram for " },
  { icon: Lightbulb, label: "Brainstorm ideas", prompt: "Help me brainstorm ideas for " },
];

/**
 * Button copy for a proposed chat action. Kept local (a plain string map) so the
 * client bundle never imports `@/lib/chat-actions` for anything but its type.
 */
const PROPOSAL_LABELS: Record<ChatActionProposal["kind"], string> = {
  createTicket: "Create ticket",
  updateTicket: "Update ticket",
  moveTicket: "Move ticket",
  deleteTicket: "Delete ticket",
  archiveTicket: "Archive ticket",
  createNote: "Create note",
};

const CHINESE_PROPOSAL_LABELS: Record<ChatActionProposal["kind"], string> = {
  createTicket: "创建工单",
  updateTicket: "更新工单",
  moveTicket: "移动工单",
  deleteTicket: "删除工单",
  archiveTicket: "归档工单",
  createNote: "创建笔记",
};

function isWorkspaceAction(meta?: ChatMessageMeta | null) {
  return Boolean(meta?.proposal || meta?.appliedAction || meta?.clarification ||
    meta?.activity?.includes("Asked a clarifying question"));
}

function ChatProposalCard({
  proposal, applied, locale, onApply, pending,
}: {
  proposal: ChatActionProposal;
  applied: boolean;
  locale: string;
  onApply?: (proposal: ChatActionProposal) => void;
  pending: boolean;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const zh = locale.startsWith("zh");
  const deleting = proposal.kind === "deleteTicket";
  const label = (zh ? CHINESE_PROPOSAL_LABELS : PROPOSAL_LABELS)[proposal.kind];
  const Icon = deleting ? Trash2 : proposal.kind === "createNote" ? FileText : CheckSquare;
  return (
    <div className="assistant-proposal" data-applied={applied} data-danger={deleting}>
      <div className="assistant-proposal-summary">
        <Icon aria-hidden />
        <span dir="auto">{proposal.summary}</span>
      </div>
      {applied ? (
        <div className="assistant-proposal-result">
          <Check aria-hidden />{zh ? "已确认" : "Confirmed"}
        </div>
      ) : (
        <div className="assistant-proposal-footer">
          <span>{zh ? "确认后将更改工作区" : "Confirm to apply changes"}</span>
          {onApply && (
            <Button size="sm" variant={deleting ? "danger" : "primary"}
              disabled={pending}
              onClick={() => deleting ? setConfirmDelete(true) : onApply(proposal)}>
              {label ?? (zh ? "确认" : "Confirm")}
            </Button>
          )}
          {deleting && onApply && (
            <ConfirmDialog open={confirmDelete} onOpenChange={setConfirmDelete}
              title={proposal.summary}
              description={zh ? "工单及关联记录将永久删除，无法撤销。" :
                "This permanently deletes the ticket and its history. You can’t undo this."}
              tone="danger" confirmLabel={label} cancelLabel={zh ? "取消" : "Cancel"}
              pending={pending} onConfirm={() => { setConfirmDelete(false); onApply(proposal); }} />
          )}
        </div>
      )}
    </div>
  );
}

const CONTEXT_BUDGET_STEP = 128;

/** localStorage key holding one workspace's saved context-token budget. */
function contextBudgetStorageKey(workspaceId: string): string {
  return `latent:context-budget:${workspaceId}`;
}

/**
 * Read the workspace's persisted context budget, tolerating absent, blocked
 * (private mode) or corrupt storage by falling back to the default. An
 * out-of-range stored value is clamped so the control always has a legal value.
 */
function loadContextBudget(workspaceId: string): number {
  if (typeof window === "undefined") return DEFAULT_CONTEXT_BUDGET;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(contextBudgetStorageKey(workspaceId));
  } catch {
    return DEFAULT_CONTEXT_BUDGET;
  }
  if (raw === null || raw.trim() === "") return DEFAULT_CONTEXT_BUDGET;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? clampContextBudget(parsed) : DEFAULT_CONTEXT_BUDGET;
}

/** Persist the budget, tolerating private mode / disabled storage. */
function saveContextBudget(workspaceId: string, budget: number): void {
  try {
    window.localStorage.setItem(contextBudgetStorageKey(workspaceId), String(budget));
  } catch {
    // No storage — the in-memory budget still applies this session.
  }
}

/** Standing instruction mirrored from the server prompt (`chat-runtime`). */
const CONTEXT_SYSTEM_HINT =
  "You answer from the workspace data provided, never from the open internet.";

/** Shared empty list so the context memo never allocates a fresh dependency. */
const NO_MESSAGES: readonly PanelMessage[] = [];

/** A locally budgeted view of the conversation context sent with a question. */
type ContextAttachment = {
  /** The assembled prompt: instruction, kept turns, then the question. */
  prompt: string;
  /** `estimateTokens(prompt)`. */
  usedTokens: number;
  /** Tokens spent on the kept conversation turns alone. */
  contextTokens: number;
  /** `estimateTokens(question)`. */
  questionTokens: number;
  keptTurns: number;
  totalTurns: number;
  droppedTurns: number;
  /** True when a kept turn was shortened to fit the budget. */
  truncated: boolean;
};

/**
 * Budget the conversation context that accompanies a question, using the pure
 * sizing layer in `@/lib/ai-context`. The newest turns win the token budget and
 * the oldest are trimmed first, so a long discussion still grounds the question
 * without blowing the window; the survivors are then assembled into one prompt.
 */
function buildContextAttachment(
  messages: readonly PanelMessage[],
  question: string,
  maxTokens: number,
): ContextAttachment {
  const fit = fitConversation(messages, maxTokens);
  const docs: ContextDoc[] = fit.kept.map((chunk) => ({ id: chunk.id, text: chunk.text }));
  const questionTokens = estimateTokens(question);
  // The turns already fit the budget; leave room for the mandatory instruction
  // and question so `assembleContext` keeps exactly what survived above.
  const assembled = assembleContext({
    system: CONTEXT_SYSTEM_HINT,
    docs,
    question,
    maxTokens: maxTokens + estimateTokens(CONTEXT_SYSTEM_HINT) + questionTokens + 4,
  });
  return {
    prompt: assembled.prompt,
    usedTokens: assembled.usedTokens,
    contextTokens: fit.usedTokens,
    questionTokens,
    keptTurns: fit.kept.length,
    totalTurns: messages.length,
    droppedTurns: fit.dropped.length,
    truncated: fit.kept.some((chunk) => chunk.truncated),
  };
}

/** Narrow the stored JSON metadata (Prisma returns JsonValue). */
function asMeta(value: unknown): ChatMessageMeta | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as ChatMessageMeta;
}

function time(value: string | Date, locale: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function toIso(value: string | Date): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : "";
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  );
}

/* -------------------------------------------------------------------------- *
 * Pure mappings — message bubbles, chips, streaming, scroll, composer
 * -------------------------------------------------------------------------- */

export type MessageRole = "user" | "assistant";

/** Anything that is not explicitly `user` reads as the assistant. */
export function resolveMessageRole(role: string | null | undefined): MessageRole {
  return role === "user" ? "user" : "assistant";
}

export type BubbleSpec = {
  role: MessageRole;
  align: "start" | "end";
  surface: "user" | "assistant";
  /** Classes for the `<li>` row (cardinality + side). */
  rowClassName: string;
  /** Classes for the bubble surface — surface tokens only, never a raw colour. */
  bubbleClassName: string;
};

/** Only the user's question has a bubble. Streamed and saved answers
 * share the same full-width typography, including embedded figures. */
export function messageBubble(role?: string | null): BubbleSpec {
  const resolved = resolveMessageRole(role);
  if (resolved === "user") {
    return {
      role: resolved,
      align: "end",
      surface: "user",
      rowClassName: "group flex justify-end",
      bubbleClassName: "agent-question break-words bg-surface-2 px-3 py-2 text-sm text-fg",
    };
  }
  return {
    role: resolved,
    align: "start",
    surface: "assistant",
    rowClassName: "group",
    bubbleClassName: "agent-answer min-w-0 break-words",
  };
}

export type CitationChip = {
  id: string;
  title: string;
  icon: string | null;
  href: string;
  hue: TagHue;
};

/** Deterministic tag hue for a citation, derived from its page id. */
export function citationHue(seed: string): TagHue {
  let hash = 0;
  const value = typeof seed === "string" ? seed : "";
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return TAG_PALETTE[hash % TAG_PALETTE.length];
}

/** Compact citation chips (links) for the workspace pages an answer cited. */
export function citationChips(
  slug: string,
  references: readonly { id: string; title: string; icon: string | null }[] | null | undefined,
  max = 4,
): CitationChip[] {
  const list = Array.isArray(references) ? references : [];
  return list
    .filter((reference) => reference && typeof reference.id === "string" && reference.id !== "")
    .slice(0, Math.max(0, max))
    .map((reference) => ({
      id: reference.id,
      title: (reference.title ?? "").trim() || "Untitled",
      icon: reference.icon ?? null,
      href: `/w/${slug}/${reference.id}`,
      hue: citationHue(reference.id),
    }));
}

/** A small `Tag` under an answer: tokens or grounding. */
export type AnswerChip = {
  key: "tokens" | "grounding" | "budget";
  label: string;
  hue: TagHue;
  title?: string;
};

/**
 * The chips shown beneath an assistant answer: estimated token cost, whether the
 * answer was grounded in workspace sources, and — when the server recorded it —
 * how much of the context budget the question consumed.
 */
export function answerChips(
  meta: ChatMessageMeta | null | undefined,
  body: string,
  locale = "en",
): AnswerChip[] {
  const zh = locale.startsWith("zh");
  const chips: AnswerChip[] = [];
  const tokens = estimateTokens(body);
  chips.push({
    key: "tokens",
    label: `${tokens} tok`,
    hue: "gray",
    title: zh ? "估计约 " + tokens + " 个 token" : `About ${tokens} estimated tokens`,
  });

  const references = meta?.references ?? [];
  if (references.length > 0) {
    chips.push({
      key: "grounding",
      label: zh ? references.length + " 个来源" : `${references.length} source${references.length === 1 ? "" : "s"}`,
      hue: "green",
      title: zh ? "引用了工作区内容" : "Grounded in your workspace",
    });
  } else {
    chips.push({
      key: "grounding",
      label: zh ? "未引用来源" : "No sources",
      hue: "yellow",
      title: zh ? "此回答没有引用工作区内容" : "Answered without a workspace citation",
    });
  }

  if (typeof meta?.contextTokens === "number" && typeof meta?.budgetTokens === "number") {
    const trimmed = (meta.droppedTurns ?? 0) > 0 || meta.truncated === true;
    chips.push({
      key: "budget",
      label: `${meta.contextTokens}/${meta.budgetTokens} ctx`,
      hue: trimmed ? "red" : "blue",
      title: zh
        ? (trimmed ? "上下文已按预算裁剪" : "上下文在预算内")
        : (trimmed ? "Context was trimmed to fit the budget" : "Context fit the budget"),
    });
  }

  return chips;
}

/* --- Streaming state machine ---------------------------------------------- */

export type StreamPhase = "idle" | "pending" | "streaming";

export const STREAM_PHASES: readonly StreamPhase[] = ["idle", "pending", "streaming"];

/** Streaming state: the phase plus the answer text accumulated so far. */
export type StreamState = { phase: StreamPhase; text: string };

export const STREAM_INITIAL: StreamState = { phase: "idle", text: "" };

export type StreamEvent =
  | { type: "send" }
  | { type: "open" }
  | { type: "chunk"; text: string }
  | { type: "settle" }
  | { type: "reset" };

/**
 * The phase transition table, as a pure function. Sending starts a request;
 * opening the stream and receiving a chunk move it to `streaming`; settling or
 * resetting returns to `idle`. A chunk that arrives while idle is ignored.
 */
export function nextStreamPhase(phase: StreamPhase, event: StreamEvent["type"]): StreamPhase {
  switch (event) {
    case "send":
      return "pending";
    case "open":
    case "chunk":
      return phase === "idle" ? "idle" : "streaming";
    case "settle":
    case "reset":
      return "idle";
    default:
      return phase;
  }
}

/** Reducer over the streaming state. Pure — pinned by the node tests. */
export function streamReducer(state: StreamState, event: StreamEvent): StreamState {
  switch (event.type) {
    case "send":
      return { phase: nextStreamPhase(state.phase, "send"), text: "" };
    case "open":
      return { phase: nextStreamPhase(state.phase, "open"), text: state.text };
    case "chunk":
      if (state.phase === "idle") return state;
      return { phase: "streaming", text: state.text + (event.text ?? "") };
    case "settle":
      return { phase: "idle", text: "" };
    case "reset":
      return STREAM_INITIAL;
    default:
      return state;
  }
}

/* --- Auto-scroll ----------------------------------------------------------- */

/** Pixels from the bottom within which the list is considered "pinned". */
export const SCROLL_STICKY_THRESHOLD = 48;

export type ScrollMetrics = { scrollTop: number; scrollHeight: number; clientHeight: number };

export function distanceFromBottom(metrics: ScrollMetrics): number {
  return Math.max(0, metrics.scrollHeight - metrics.clientHeight - metrics.scrollTop);
}

export function isNearBottom(
  metrics: ScrollMetrics,
  threshold: number = SCROLL_STICKY_THRESHOLD,
): boolean {
  return distanceFromBottom(metrics) <= Math.max(0, threshold);
}

export type AutoscrollDecision = { stick: boolean; showJump: boolean };

/**
 * Whether new content should yank the list to the bottom, and whether the
 * "new messages" pill should appear. Near the bottom we stick; once the user has
 * scrolled up we never yank and offer the pill instead.
 */
export function autoscrollDecision(
  metrics: ScrollMetrics,
  options: { userScrolledUp?: boolean } = {},
  threshold: number = SCROLL_STICKY_THRESHOLD,
): AutoscrollDecision {
  if (isNearBottom(metrics, threshold)) return { stick: true, showJump: false };
  return { stick: false, showJump: Boolean(options.userScrolledUp) };
}

/* --- Composer -------------------------------------------------------------- */

/** Composer height bounds in px (4px grid). */
export const COMPOSER_MIN_HEIGHT = 40;
export const COMPOSER_MAX_HEIGHT = 160;

/** Clamp a textarea's scrollHeight into the composer's min/max window. */
export function composerHeight(scrollHeight: number): number {
  const value = Number.isFinite(scrollHeight) ? scrollHeight : COMPOSER_MIN_HEIGHT;
  return Math.min(COMPOSER_MAX_HEIGHT, Math.max(COMPOSER_MIN_HEIGHT, Math.round(value)));
}

export type ComposerControls = { canSend: boolean; sendDisabled: boolean; showCancel: boolean };

/** Which composer affordances are live for a draft + streaming phase. */
export function composerControls({
  draft,
  phase,
  pending,
}: {
  draft: string;
  phase: StreamPhase;
  pending: boolean;
}): ComposerControls {
  const busy = pending || phase !== "idle";
  return {
    canSend: draft.trim().length > 0 && !busy,
    sendDisabled: draft.trim().length === 0 || busy,
    showCancel: phase !== "idle",
  };
}

/**
 * Append a saved prompt to a composer draft, separated by a blank line so the
 * user's own text is never swallowed. An empty draft becomes the prompt alone.
 * Pure so the insertion rule is pinned without a browser.
 */
export function appendPromptToDraft(draft: string, body: string): string {
  const prompt = typeof body === "string" ? body.trim() : "";
  if (prompt.length === 0) return draft;
  const current = typeof draft === "string" ? draft.trimEnd() : "";
  return current.length === 0 ? prompt : `${current}\n\n${prompt}`;
}

/* -------------------------------------------------------------------------- *
 * Presentational pieces
 * -------------------------------------------------------------------------- */

/**
 * The three-dot "thinking" pulse. The dots are a fixed size, so the indicator
 * never shifts the layout, and the pulse uses the `animate-pulse-soft` token
 * with the `--dur-*` ladder for its stagger.
 */
export function TypingIndicator({
  label,
  modelLabel,
}: {
  label: string;
  modelLabel?: string;
}) {
  return (
    <div
      data-testid="typing-indicator"
      role="status"
      aria-live="polite"
      className="flex items-center gap-2 text-xs text-muted"
    >
      <span aria-hidden className="flex shrink-0 items-center gap-0.5">
        <span className="size-1.5 rounded-full bg-action animate-pulse-soft" />
        <span
          className="size-1.5 rounded-full bg-action animate-pulse-soft"
          style={{ animationDelay: "var(--dur-1)" }}
        />
        <span
          className="size-1.5 rounded-full bg-action animate-pulse-soft"
          style={{ animationDelay: "var(--dur-2)" }}
        />
      </span>
      <span className="truncate">
        {modelLabel ? <span className="font-medium text-fg">{modelLabel} </span> : null}
        {label}
      </span>
    </div>
  );
}

/** The skeleton shown while a conversation's first message is in flight. */
export function ChatPanelSkeleton() {
  return (
    <div data-testid="chat-panel-skeleton" aria-hidden className="space-y-4">
      {[0, 1, 2].map((index) => (
        <div key={index} className={cn("flex", index % 2 === 0 ? "justify-start" : "justify-end")}>
          <div className="w-[70%] space-y-2">
            <Skeleton variant="block" className="h-3" width="40%" />
            <Skeleton variant="block" className="h-12" />
          </div>
        </div>
      ))}
    </div>
  );
}

type PromptProps = {
  locale: string;
  onPrompt: (prompt: string) => void;
  page?: boolean;agent?:AgentCard;
};

function ChatPrompts({ locale, onPrompt, page = true, expanded=false }: PromptProps&{expanded?:boolean}) {
  return (
    <ul className="assistant-prompts">
      {(expanded&&!page?FULL_PROMPTS:page ? PAGE_PROMPTS : WORKSPACE_PROMPTS).map(({ icon: Icon, label, prompt }) => (
        <li key={label}>
          <button type="button" className="focus-ring" onClick={() => onPrompt(desktopLabel(locale, prompt))}>
            <Icon aria-hidden />{desktopLabel(locale, label)}
          </button>
        </li>
      ))}
    </ul>
  );
}

function ChatAvatar({ locale, agent, motion = "idle" }: { locale: string; agent?: AgentCard; motion?: JarvisMotion }) {
  const {edit}=useCustomAgents();
  const {profile, personalize} = useAgentIdentity();
  if(agent)return <button className="assistant-symbol agent-config-trigger focus-ring" type="button"
    title={agent.name} aria-label={desktopLabel(locale,"Agent settings")+" · "+agent.name} onClick={()=>edit?.(agent.id)}>{agent.icon}</button>;
  const avatar = <AgentAvatar accessory={profile.accessory} motion={motion} />;
  if (!personalize) return <div aria-hidden className="assistant-symbol">{avatar}</div>;
  return (
    <button className="assistant-symbol agent-config-trigger focus-ring" type="button"
      onClick={personalize} aria-label={(locale.startsWith("zh") ? "自定义助手 · " : "Customize agent · ") + profile.name} title={profile.name}>
      {avatar}
    </button>
  );
}

export function ChatEmptyState(props: PromptProps) {
  const { mode } = useChatLayout();
  return (
    <div data-testid="chat-empty" className="assistant-intro">
      <ChatAvatar locale={props.locale} agent={props.agent} />
      <h2>{props.agent?.name||t(props.locale, "chatHowCanIHelp")}</h2>
      {props.agent?.description&&<p className="assistant-agent-description">{props.agent.description}</p>}
      {mode !== "full" && <ChatPrompts {...props} />}
    </div>
  );
}

export type ChatMessageItemProps = {
  role?: string | null;
  finishLog?: "fold" | "keep";
  body: string;
  createdAt?: string | Date | null;
  meta?: ChatMessageMeta | null;
  slug: string;
  locale: string;
  modelLabel?: string;
  user?: { name: string; email: string } | null;
  onCopy?: () => void;
  onRegenerate?: () => void;
  onUndoAgent?: (changeId?: string) => void;
  review?: { threadId:string; refresh:()=>Promise<void> };
  onSaveTable?: (index: number) => void;
  origin?: { workspaceId: string; messageId: string };
  visualOrigin?: { workspaceId: string; messageId: string; resume?: boolean };
  insertPageId?:string|null;
  onApplyProposal?: (proposal: ChatActionProposal) => void;
  pending?: boolean;
  /** Slot for the `⋯` dropdown (kept out of the presentational render). */
  feedback?: ReactNode;
  menu?: ReactNode;
} & LiHTMLAttributes<HTMLLIElement>;

/** Markdown parsing and embedded diagrams can be expensive in a long
 * transcript. The next draft and incoming tokens should not rerender
 * finished answers. Only the table command needs the latest handler. */
function SavedAnswer({
  body, slug, locale, pending, onSaveTable, origin, visualOrigin, insertPageId, meta,
}: Pick<ChatMessageItemProps, "body" | "slug" | "locale" | "pending" | "onSaveTable" |
  "origin" | "visualOrigin" | "insertPageId" | "meta">) {
  const save = useRef(onSaveTable);
  useLayoutEffect(() => { save.current = onSaveTable; }, [onSaveTable]);
  const allowSave = !!onSaveTable;
  const visual = visualOrigin ?? origin;
  const visualWorkspace = visual?.workspaceId;
  const visualMessage = visual?.messageId;
  const resume = visualOrigin?.resume;
  const tableWorkspace = origin?.workspaceId;
  const tableMessage = origin?.messageId;
  const changes = meta?.changes;
  return useMemo(() => (
    <Markdown text={body} slug={slug} compact locale={locale} loadImages={false}
      equationPageId={insertPageId}
      visuals={visualWorkspace ? {workspaceId:visualWorkspace, messageId:visualMessage, pageId:insertPageId, resume} : undefined}
      tables={{
        save: allowSave ? (index) => save.current?.(index) : undefined,
        pending, changes,
        origin: tableWorkspace && tableMessage ? {
          workspaceId: tableWorkspace, messageId: tableMessage, version: () => contentHashOf(body),
        } : undefined,
      }}
    />
  ), [body, slug, locale, insertPageId, visualWorkspace, visualMessage, resume, pending,
    changes, allowSave, tableWorkspace, tableMessage]);
}

/** A saved reply, its citations and the actions that belong to that turn. */
export const ChatMessageItem = forwardRef<HTMLLIElement, ChatMessageItemProps>(
  function ChatMessageItem(
    {
      role,
      body,
      createdAt,
      meta,
      slug,
      locale,
      modelLabel,
      user,
      onCopy,
      onRegenerate,
      onApplyProposal,
      onUndoAgent,
      review,
      onSaveTable,
      origin,
      visualOrigin,
      insertPageId,
      pending = false,
      menu,
      feedback,
      finishLog,
      className,
      ...rest
    },
    ref,
  ) {
    const {profile:identity}=useAgentIdentity();
    const spec = messageBubble(role);
    const isAssistant = spec.role === "assistant";
    const pages = useWorkspacePages();
    const sources = isAssistant ? [] : storedChatPageIds(meta).flatMap(id => pages.get(id) ?? []);
    const source=!isAssistant&&meta?.discussion;
    const discussion=source&&/^[\w-]{1,128}$/.test(source.rootId)&&/^[\w-]{1,128}$/.test(source.pageId)?source:null;
    const attached = !isAssistant && Array.isArray(meta?.attachments) ? meta.attachments : [];
    const workspaceAction = isAssistant && Boolean(isWorkspaceAction(meta) || meta?.changes?.length);
    const chips = isAssistant && !workspaceAction && meta?.provider !== "codex" ? answerChips(meta, body, locale) : [];
    const changedPages = new Set(meta?.changes?.flatMap(change => [change.pageId, change.source?.id]));
    // Older transcripts also contain unvisited search candidates.
    const opened=meta?.provider==="codex"&&Array.isArray(meta.reads)&&meta.reads.some(r=>r.name==="search_pages")?
      new Set(meta.reads.flatMap(r=>r.pageId?[r.pageId]:[])):null;
    const references = meta?.references?.filter(ref => !changedPages.has(ref.id)&&(!opened||opened.has(ref.id)||body.includes("[[page:"+ref.id)));
    const citations = isAssistant ? citationChips(slug, references) : [];
    const referenceCount = references?.length ?? 0;
    const decision=meta?.provider==="codex"?parseDecision(meta.decision):undefined;
    const steps=meta?.provider==="codex"?readSteps(meta.steps):[];
    const localFeedback=meta?.provider==="codex"?readFeedback(meta.localFeedback):undefined;
    // A saved import may have no model metadata. Never attribute a past
    // answer to whichever model happens to be selected for the next turn.
    const model = meta?.model || (!createdAt && modelLabel !== "no model" ? modelLabel : undefined);
    const zh = locale.startsWith("zh");
    const stamp = createdAt ? time(createdAt,locale) : "";
    const cloud = meta?.executionTarget === "cloud" ? <CloudAgentLabel zh={zh} /> : undefined;
    const metadata = [stamp, ...chips.map(chip => chip.label)].filter(Boolean).join(" · ");
    const undoLabel = isAssistant && meta?.changes?.some(change => !change.undone)
      ? agentUndoLabel(meta.changes, zh) : null;
    const recordedModel = isAssistant && !decision && model
      ? /^gpt-/i.test(model) ? codexName(model) : model
      : null;
    const reads = isAssistant && meta?.provider === "codex" && Array.isArray(meta.reads) && meta.reads.length ? meta.reads : undefined;
    const activity = meta?.provider === "codex" ? activitySummary(meta.activity ?? [], locale.startsWith("zh")) :
      meta?.activity?.join(" · ");

    return (
      <li
        {...rest}
        ref={ref}
        data-message-role={spec.role}
        data-align={spec.align}
        data-surface={spec.surface}
        className={cn(spec.rowClassName, "animate-rise", className)}
      >
        <div className={cn("flex min-w-0 flex-col", isAssistant ? "w-full" : "relative max-w-[85%] items-end")}>
          {isAssistant && (decision || steps.length || localFeedback) ? (
            <AgentTimeline decision={decision} steps={steps} finishLog={finishLog} feedback={localFeedback} zh={zh} menu={cloud}
              slug={slug} elapsedMs={meta?.elapsedMs} interrupted={meta?.interrupted}/>
          ) : isAssistant && isWorkspaceAction(meta) ? (
            <div className="flex items-center gap-1.5 pb-1 text-xs text-muted">
              <JarvisMark className="size-4" aria-hidden />{identity.name}
            </div>
          ) : isAssistant && !workspaceAction && !reads && activity ? (
            <div className="agent-answer-activity"><Lightbulb aria-hidden />{activity}</div>
          ) : !isAssistant && user?.name ? (
            <span className="sr-only">{user.name}</span>
          ) : null}

          {(sources.length > 0 || attached.length > 0 || discussion || (!isAssistant && meta?.skill)) && (
            <div className="assistant-sources">
              {discussion&&<Link className="focus-ring" prefetch={false}
                href={"/w/"+slug+"/"+discussion.pageId+"?comment="+discussion.rootId}
                onClick={event=>{
                  if(event.button||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
                  if(document.querySelector('[data-disc-page="'+discussion.pageId+'"]')){
                    event.preventDefault();
                    openDiscussions(discussion.pageId,discussion.rootId);
                  }
                }}>
                <ImportChatIcon aria-hidden/><span>{locale.startsWith("zh")?"返回原讨论":"Back to discussion"}</span>
              </Link>}
              {!isAssistant&&meta?.skill?.pageId&&<Link className="focus-ring" href={"/w/"+slug+"/"+meta.skill.pageId}>
                <Zap aria-hidden/><span className="truncate">{meta.skill.title||t(locale,"untitled")}</span>
              </Link>}
              {attached.map((file, i) => (
                <span className="agent-attached" key={i} title={file.name}>
                  <Paperclip aria-hidden /><span className="truncate">{file.name}</span>
                </span>
              ))}
              {sources.map(page => (
                <Link key={page.id} className="focus-ring" href={"/w/" + slug + "/" + page.id}>
                  <PageGlyph icon={page.icon} type={page.type} />
                  <span className="truncate">{page.title || t(locale, "untitled")}</span>
                </Link>
              ))}
            </div>
          )}
          {reads && !steps.some(step=>step.kind==="tool") && <AgentReads reads={reads} slug={slug} zh={locale.startsWith("zh")} />}
          {isAssistant && meta?.changes?.length ? (
            <AgentChanges changes={meta.changes} slug={slug} locale={locale} busy={pending} onUndo={onUndoAgent} undoInFooter workspaceId={origin?.workspaceId} />
          ) : null}
          {isAssistant && meta?.proposal ? (
            <ChatProposalCard proposal={meta.proposal} applied={Boolean(meta.applied)}
              locale={locale} pending={pending} onApply={onApplyProposal} />
          ) : (
            <div className={spec.bubbleClassName}>
              {isAssistant ? (
                <SavedAnswer body={body} slug={slug} locale={locale} meta={meta} pending={pending}
                  onSaveTable={onSaveTable} origin={origin} visualOrigin={visualOrigin} insertPageId={insertPageId} />
              ) : (
                <span className="whitespace-pre-wrap">{body}</span>
              )}
            </div>
          )}

          {isAssistant && review && origin && meta?.suggestions?.length && !meta.interrupted ? (
            <AgentSuggestions {...origin} {...review} suggestions={meta.suggestions} changes={meta.changes}
              slug={slug} locale={locale} busy={pending}/>
          ) : null}
          {isAssistant && meta?.interrupted && (
            <span className="mt-1 text-xs text-muted">{desktopLabel(locale, "Generation stopped")}</span>
          )}
          {isAssistant && meta?.provider === "codex" && meta.webSources && (
            <WebSourceList value={meta.webSources} answer={body} zh={zh} />
          )}
          {isAssistant && citations.length > 0 ? (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {citations.map((citation) => (
                <Link key={citation.id} href={citation.href} className="focus-ring agent-answer-citation rounded-sm">
                  <Tag size="sm" hue="gray" title={citation.title}>
                    {citation.icon && <><PageGlyph icon={citation.icon} />{" "}</>}
                    {citation.title}
                  </Tag>
                </Link>
              ))}
              {referenceCount > citations.length ? (
                <Tag size="sm" hue="gray" title={`${referenceCount} sources`}>
                  +{referenceCount - citations.length}
                </Tag>
              ) : null}
            </div>
          ) : null}

          <div
            className="agent-answer-actions group-hover:opacity-100 group-focus-within:opacity-100"
            title={metadata || undefined}
          >
            {(!isAssistant || (!decision && !steps.length)) && cloud}
            {stamp && <time className={isAssistant ? "sr-only" : "agent-message-time"} dateTime={createdAt ? toIso(createdAt) : undefined}>{stamp}</time>}
            {onCopy && (
              <button type="button" onClick={onCopy} aria-label={t(locale, "copy")}
                title={t(locale, "copy")} className="focus-ring">
                <Copy aria-hidden />
              </button>
            )}
            {feedback}
            {onUndoAgent && undoLabel && (
              <button type="button" className="focus-ring" disabled={pending} onClick={() => onUndoAgent()}>
                <Undo2 aria-hidden />{undoLabel}
              </button>
            )}
            {isAssistant && !workspaceAction && onRegenerate && (
              <button type="button" disabled={pending} onClick={onRegenerate} aria-label={t(locale, "chatRegenerate")}
                title={t(locale, "chatRegenerate")} className="focus-ring">
                <RefreshCw aria-hidden />
              </button>
            )}
            {menu}
            {recordedModel && <span className="ms-auto min-w-0 truncate" title={[recordedModel,metadata].filter(Boolean).join(" · ")}>{recordedModel}</span>}
          </div>
        </div>
      </li>
    );
  },
);

type TranscriptActions = {
  send: (text: string) => void;
  copyMessage: (body: string) => void;
  regenerate: () => void;
  saveTable: (messageId: string, body: string, index: number) => void;
  undoAgent: (messageId: string, changes: AgentChange[], changeId?: string) => void;
  confirmAction: (messageId: string, proposal: ChatActionProposal) => void;
  recordFeedback: (messageId: string, helpful: boolean | null) => void;
  recordSavedNote: (messageId: string, pageId: string, title: string) => void;
  refresh: (messageId: string) => Promise<void>;
};

type TranscriptProps = {
  finishLog?: "fold" | "keep";
  workspaceId: string;
  threadId: string;
  threadPageId: string | null;
  insertPageId: string | null;
  slug: string;
  locale: string;
  modelLabel: string;
  codex: boolean;
  pending: boolean;
};

/** A draft or a streaming delta changes the composer, not the saved turns.
 * Keep callbacks current after each commit, scoped to one conversation.
 * Reference the latest model, sources and pending flags only when invoked. */
function SavedTranscript({
  actions, ...props
}: TranscriptProps & {
  messages: readonly PanelMessage[];
  liveMessageId?: string;
  actions: TranscriptActions;
}) {
  const committed = useRef(actions);
  useLayoutEffect(() => { committed.current = actions; }, [actions]);
  return <TranscriptRows {...props} actions={committed} />;
}

const TranscriptRows = memo(function TranscriptRows({
  messages, liveMessageId, ...props
}: TranscriptProps & {
  messages: readonly PanelMessage[];
  liveMessageId?: string;
  actions: RefObject<TranscriptActions>;
}) {
  return messages.map((message, index) => (
    <SavedTurn
      {...props}
      key={message.id}
      message={message}
      last={index === messages.length - 1}
      question={index === messages.length - 1 ? messages[index - 1] : undefined}
      live={liveMessageId === message.id}
      followedByLive={!!liveMessageId && messages[index + 1]?.id === liveMessageId}
    />
  ));
});

// Pagination and feedback replace only a small part of the transcript.
const SavedTurn = memo(function SavedTurn({
  message, question, last, live, followedByLive, actions, finishLog,
  slug, locale, workspaceId, threadId, threadPageId, insertPageId, codex, pending, modelLabel,
}: TranscriptProps & {
  message: PanelMessage;
  question?: PanelMessage;
  last: boolean;
  live: boolean;
  followedByLive: boolean;
  actions: RefObject<TranscriptActions>;
}) {
  const meta = asMeta(message.meta);
  if (messageBubble(message.role).role !== "assistant") {
    return (
      <ChatMessageItem
        role={message.role}
        body={message.body}
        createdAt={message.createdAt}
        slug={slug}
        locale={locale}
        meta={meta}
        user={message.user}
        onCopy={() => void actions.current.copyMessage(message.body)}
        className={followedByLive ? "animate-none" : "animate-fade"}
      />
    );
  }

  const previous = asMeta(question?.meta);
  const canRegenerate = last && !meta?.changes?.length && !meta?.suggestions?.length &&
    !previous?.discussion && !previous?.hadView && !previous?.hadSelection && !previous?.attachments?.length;
  const onRegenerate = canRegenerate ? () => actions.current.regenerate() : undefined;
  const workspaceAction = isWorkspaceAction(meta);
  const answerMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t(locale, "chatAnswerActions")}
          title={t(locale, "chatAnswerActions")} className="focus-ring"
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <ChatAnswerItems
          Item={DropdownMenuItem}
          Separator={DropdownMenuSeparator}
          message={{
            id: message.id,
            body: message.body,
            savedPageId: meta?.savedPageId,
            savedPageTitle: meta?.savedPageTitle,
            threadPageId,
          }}
          slug={slug}
          locale={locale}
          onRegenerate={pending ? undefined : onRegenerate}
          onFollowUp={(prompt) => actions.current.send(prompt)}
          onSaved={(pageId, title) => actions.current.recordSavedNote(message.id, pageId, title)}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <ChatMessageItem
      role={message.role}
      body={message.body}
      createdAt={message.createdAt}
      meta={meta}
      slug={slug}
      locale={locale}
      modelLabel={modelLabel}
      pending={pending}
      feedback={!workspaceAction && !message.user && <AnswerFeedback
        workspaceId={workspaceId} id={message.id} helpful={message.helpful} locale={locale}
        onSaved={value => actions.current.recordFeedback(message.id, value)}
      />}
      menu={workspaceAction ? undefined : answerMenu}
      onCopy={() => void actions.current.copyMessage(meta?.proposal?.summary ?? message.body)}
      onRegenerate={onRegenerate}
      insertPageId={insertPageId}
      className={live ? "animate-none" : undefined}
      finishLog={live ? finishLog : undefined}
      visualOrigin={codex ? { workspaceId, messageId: message.id, resume: live } : undefined}
      origin={meta?.provider === "codex" ? { workspaceId, messageId: message.id } : undefined}
      onSaveTable={codex && meta?.provider === "codex" && !meta.interrupted
        ? block => actions.current.saveTable(message.id, message.body, block) : undefined}
      onUndoAgent={meta?.changes?.length
        ? changeId => actions.current.undoAgent(message.id, meta.changes ?? [], changeId) : undefined}
      review={meta?.suggestions?.length
        ? { threadId, refresh: () => actions.current.refresh(message.id) } : undefined}
      onApplyProposal={proposal => actions.current.confirmAction(message.id, proposal)}
    />
  );
});

/* -------------------------------------------------------------------------- *
 * ChatPanel
 * -------------------------------------------------------------------------- */

/**
 * Docked AI conversation panel. Lives inside the main content area (like the
 * panel in the product this mirrors) so a discussion can be read next to the
 * note it is about. The sidebar keeps the list; this is the conversation.
 */
export function ChatPanel({
  workspaceId,
  slug,
  thread,
  requestedThreadId,requestedAgent,fullTab,onThreadChange,
  threads,
  modelLabel,
  chatModel,
  locale,
  onClose,
  activePageId = null,
  attachments,
  editorRequest,onClaimEditorRequest,
  initialSkillId,
  initialDraft = "",
  initialMode,
  visible = true,
  loading = false,
}: {
  workspaceId: string;
  slug: string;
  thread: PanelThread | null;
  requestedThreadId?: string|null;
  requestedAgent?:string;fullTab?:string;onThreadChange?:(id:string|null,created?:boolean,agentId?:string)=>void;
  threads: PanelThread[];
  modelLabel: string;
  /** How the assistant is configured: drives the picker in the composer. */
  chatModel?: ChatModelInfo;
  locale: string;
  onClose: () => void;
  /**
   * The page currently open in the UI. Sent with every question so the assistant
   * can answer about "this page" — before this, such questions could only be
   * answered from the workspace overview.
   */
  activePageId?: string | null;
  attachments?: Attachments;
  editorRequest?:EditorRequest;onClaimEditorRequest?:()=>void;
  initialSkillId?:string;
  initialDraft?: string;
  initialMode?: "suggest";
  visible?: boolean;
  /** Show the thread skeleton while the conversation is being fetched. */
  loading?: boolean;
}) {
  const router = useRouter();
  const [actionPending, startTransition] = useTransition();
  const [stream, dispatch] = useReducer(streamReducer, STREAM_INITIAL);
  // The stream has its own lifetime. A route refresh after cancellation must
  // not keep the next draft waiting on a React navigation transition.
  const pending = actionPending || stream.phase !== "idle";
  const { motion, setMotion } = useReplyMotion();
  const regenerating = useRef<string | null>(null);
  const [liveChanges, setLiveChanges] = useState<AgentChange[]>([]);
  const [liveStage, setLiveStage] = useState<import("./agent-timeline").LiveStage>();
  const [liveSteps,setLiveSteps]=useState<AgentStep[]>([]);
  const [liveFeedback,setLiveFeedback]=useState<LocalFeedback>();
  const [liveWeb, setLiveWeb] = useState<WebSource[]>([]);
  const [liveMessageId,setLiveMessageId]=useState<string>();
  const logChoice = useRef<boolean | undefined>(undefined);
  const [finishLog,setFinishLog] = useState<"fold" | "keep">();
  const [liveDecision,setLiveDecision]=useState<CodexDecision>();
  const [reviewer,setReviewer]=useState<Target>();
  const [editMode, setEditMode] = useState<"agent" | "suggest" | "ask">(initialMode ?? "agent");
  const readOnly = editMode === "ask";
  const codex = chatModel?.provider === "codex";
  // A cloud selection lasts for this panel, never for another workspace or
  // a fresh app launch. Opening someone else's transcript cannot opt us in.
  const [cloudWorkspace, setCloudWorkspace] = useState<string>();
  const executionTarget = codex && cloudWorkspace === workspaceId ? "cloud" : "local";
  useEffect(() => {
    if (executionTarget !== "cloud" || !visible) return;
    const notify = (action: "prepare" | "release") => fetch("/api/desktop/codex-status", {
      method: "POST", credentials: "same-origin", cache: "no-store",
      headers: { "x-latent-workspace": workspaceId, "x-jarvis-cloud": action },
    }).catch(() => undefined);
    // Do not preconnect on mount or on every keystroke. An unused connection
    // expires on the server even if the panel disappears during navigation.
    let started = false;
    const timer = setTimeout(() => { started = true; void notify("prepare"); }, 0);
    return () => {
      clearTimeout(timer);
      if (started) void notify("release");
    };
  }, [executionTarget, workspaceId, visible]);
  const { mode, exitFull } = useChatLayout();
  const restoreComposer = useRef(false);
  const full = mode === "full";
  const pin = useChatPin(workspaceId, locale);
  const [renameId, setRenameId] = useState<string>();
  const renameAfterMenu = useRef<string | null>(null);
  const enterForNewLine = useDevicePreference(NEWLINE_KEY) === "1";
  const chinese = locale.startsWith("zh");
  const [draft, setDraft] = useState(initialDraft);
  // IME pre-edit text belongs to the input method, not the local classifier.
  const [compositionBase, setCompositionBase] = useState<string | null>(null);
  const {skills}=useSkills();
  const [skillId,setSkillId]=useState(initialSkillId);
  const [slash,setSlash]=useState<ChatSlash|null>(null);
  const skill=codex&&skillId?skills.find(s=>s.pageId===skillId):undefined;
  const skillPrompt = skill ? (chinese ? "运行所选技能。" : "Run the selected skill.") : "";
  const [confirmDeletion, setConfirmDeletion] = useState<string | null>(null);
  const [sourceIds, setSourceIds] = useState<string[]>([]);
  const [mention, setMention] = useState<ChatMention | null>(null);
  const [skillsOpen,setSkillsOpen]=useState(false);
  const [dictating,setDictating]=useState(false);
  const [sources,setSources]=useState(ALL_SOURCES);
  const web = useChatWeb(workspaceId, chinese);
  const follow = !codex || sources.followPage;
  const pages = useWorkspacePages();
  const chosen = sourceIds.flatMap(id => pages.get(id) ?? []);
  const followedId = follow ? activePageId : null;
  const rowPick = useSyncExternalStore(subscribeView,
    () => codex && visible && followedId ? activeRowSelection(followedId) : undefined, () => undefined);
  const selection = useAgentSelection(rowPick?.peekId ?? followedId, codex && visible && follow);
  const pageForRequest = codex ? followedId : (chosen[0]?.id ?? activePageId);
  const recentDrafts = useRef(new Map<string, ChatDraft & { files?: Attachments["files"] }>());
  const notConfigured = chatModel?.source === "none";
  /** The model chosen for this conversation; `null` until the remembered one is read after mount. */
  const choiceKey=workspaceId;
  const [modelChoice, setModelChoice] = useState<string | null>(null);
  const requested=requestedThreadId??thread?.id;
  const [optimistic, setOptimistic] = useState<{ id: string; body: string }[]>([]);
  const [error, setError] = useState<{ message: string; retryBody?: string } | null>(null);
  const [importDialog,setImportDialog]=useState<{threadId?:string;pageId?:string|null}>();
  const [activeThreadId, setActiveThreadId] = useState<string | null>(requested ?? null);
  const [contextBudget, setContextBudget] = useState(DEFAULT_CONTEXT_BUDGET);
  // A deliberate composer edit, not a restored draft or a pending IME
  // candidate, signals intent. Never poll while the user is away.
  const preflight = useRef<{ thread: string | null; at: number } | null>(null);
  const localComposer = codex && visible && executionTarget === "local" && contextBudget > 0;
  const prepareComposer = (hasText: boolean) => {
    if (!localComposer || !hasText || pending) return;
    const last = preflight.current;
    const at = performance.now();
    if (last && last.thread === activeThreadId && at - last.at < 15_000) return;
    preflight.current = { thread: activeThreadId, at };
    hintLocalCodex(workspaceId, "prepare", activeThreadId);
  };
  useEffect(() => {
    if (!localComposer) return;
    return () => {
      if (preflight.current) hintLocalCodex(workspaceId, "release");
      preflight.current = null;
    };
  }, [workspaceId, localComposer]);
  const [budgetLoaded, setBudgetLoaded] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [showJump, setShowJump] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  // Insertions from a menu or Apple dictation are controlled edits. Move
  // the caret in the commit, never a frame after a subsequent keystroke.
  const pendingInsertion=useRef<number|null>(null);
  const resumeInput=useRef(false);
  function insertDraft(value:string, caret=value.length){
    pendingInsertion.current=caret;
    setDraft(value);
    setMention(null);
    setSlash(null);
  }
  useLayoutEffect(()=>{
    const el=composerRef.current;
    const caret=pendingInsertion.current;
    // A final speech event can commit text while the preview still covers
    // the input. Wait until the toolbar has returned before taking focus.
    if(dictating){resumeInput.current=true;return;}
    if(!el||(caret===null&&!resumeInput.current))return;
    pendingInsertion.current=null;
    resumeInput.current=false;
    if(!visible||el.closest("[inert]"))return;
    el.focus({preventScroll:true});
    if(caret!==null)el.setSelectionRange(caret,caret);
  });
  const listRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const atBottomRef = useRef(true);

  const recent = threads.find((item) => item.id === activeThreadId) ?? (thread?.id === activeThreadId ? thread : null);
  const history=useChatWindow(workspaceId,activeThreadId,recent,locale,listRef,stream.phase!=="idle");
  const {active}=history;
  const {agents,edit:editAgent}=useCustomAgents();
  const {profile:defaultProfile}=useAgentIdentity();
  const [draftAgent,setDraftAgent]=useState(requestedAgent);
  // Keep the chosen identity while a new conversation is being created.
  // A persisted null assignment means its agent has since been deleted.
  const assignedId=activeThreadId && (recent || active) ? (recent || active)?.agentId : draftAgent;
  const assigned=assignedId?agents.find(a=>a.id===assignedId):undefined;
  const unavailableAgent=!!assignedId&&(!assigned||!codex);
  const lastRead=useRef<string|null>(null);
  useEffect(()=>{
    if(!visible||!active){lastRead.current=null;return}
    if(lastRead.current===active.id)return;
    lastRead.current=active.id;
    if(recent?.unread??active.unread){
      void safeAction(()=>markChatAction(workspaceId,active.id,"unread",false),{locale,retries:0});
    }
  },[active,visible,recent?.unread,locale,workspaceId]);
  const currentPageId=codex&&follow?(rowPick?.peekId??followedId??(sources.workspace?active?.pageId:null)):null;
  const currentPage=currentPageId?pages.get(currentPageId):null;
  // The open page is followed by default. Surface that implicit source
  // alongside explicit context or while the user inspects the budget.
  const showCurrent = !!currentPageId && !sourceIds.includes(currentPageId) &&
    Boolean(contextOpen || chosen.length || selection.current || rowPick?.peekId || attachments?.files.length);
  const currentTitle=currentPage?.title || (rowPick?.peekId?(chinese?"打开的记录":"Open record"):(chinese?"当前页面":"Current page"));
  /** What the next question will actually use: the choice, else the default. */
  const activeModel = chatModel ? effectiveChatModel(chatModel.model, modelChoice) : "";
  const policy=chatModel?.routing??defaultPolicy(chatModel?.model);
  const manual=codex?decodeChoice(modelChoice??assigned?.model):null;
  const committedDraft = compositionBase ?? draft;
  const suggest = codex && hasModelSuggestions(policy, manual);
  const preview=useSuggestedDecision(policy,{
    prompt:codex&&visible&&stream.phase==="idle"?committedDraft:"",
    task:skill?"skill":undefined,characters:committedDraft.trim().length,selection:!!selection.current,
    files:sources.files?attachments?.files.length:0,pages:chosen.length,readOnly,
    rows:rowPick?.selected.length||activeDatabase(followedId)?.rowIds.length,
  }, manual, workspaceId + "/" + (activeThreadId ?? "new"));
  const showPreview=preview&&stream.phase==="idle"&&!!committedDraft.trim()&&!!(preview.level||preview.origin==="task");
  const messages = active?.messages ?? NO_MESSAGES;

  // Use the same sizing algorithm as the server. Only the budget and a
  // page id travel with the question, never a client-assembled transcript.
  const contextPreview = useMemo(
    () => contextOpen ? buildContextAttachment(messages, draft.trim(), contextBudget) : null,
    [contextOpen, messages, draft, contextBudget],
  );

  const clearAttachments = attachments?.clear;
  // Never put a draft or a native attachment capability in another thread,
  // including when a selection command creates a chat asynchronously.
  const switchDraft = useRef<(id: string | null, prompt?: string,agentId?:string) => void>(() => {});
  useLayoutEffect(() => {
    if (!attachments) for (const saved of recentDrafts.current.values()) delete saved.files;
    switchDraft.current = (id, prompt,agentId) => {
      const key=activeThreadId??(draftAgent?"agent:"+draftAgent:"");
      const next=id??(agentId?"agent:"+agentId:"");
      const current = { text: draft, sources: sourceIds, skillId, files: attachments?.files };
      const existing = key===next ? current : recentDrafts.current.get(next);
      if (key!==next) {
        if (draft || skillId || sourceIds.length || current.files?.length) {
          recentDrafts.current.set(key, current);
        } else {
          recentDrafts.current.delete(key);
        }
        recentDrafts.current.delete(next);
        attachments?.restoreDraft(existing?.files ?? []);
        atBottomRef.current = true;
        setShowJump(false);
      }
      const text = existing?.text ?? "";
      setDraft(prompt === undefined ? text : appendPromptToDraft(text, prompt));
      setActiveThreadId(id);setDraftAgent(id?undefined:agentId);
      setSourceIds(existing?.sources ?? []);
      setSkillId(existing?.skillId);
      setSlash(null);
      setMention(null);
      setContextOpen(false);
      setSkillsOpen(false);
      setError(null);
    };
  }, [activeThreadId, attachments, draft, sourceIds, skillId,draftAgent]);
  const moveToChat = useCallback((id: string | null, prompt?: string,agentId?:string) => {
    if (abortRef.current && (id !== activeThreadId || prompt !== undefined)) {
      abortRef.current.abort();
      abortRef.current = null;
      dispatch({ type: "reset" });
      setOptimistic([]);
    }
    regenerating.current = null;
    setMotion("idle");
    switchDraft.current(id, prompt,agentId);
    requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));
  }, [activeThreadId, setMotion]);
  const chooseAssistant = (id?:string,fromPicker=false) => {
    if(pending || abortRef.current) return;
    const previousKey=activeThreadId??(draftAgent?"agent:"+draftAgent:"");
    moveToChat(null,undefined,id);
    if(fromPicker){
      // The picker is offered at the start of an otherwise empty draft.
      // Do not carry its @query into the conversation left behind.
      recentDrafts.current.delete(previousKey);
    }
    onThreadChange?.(null,false,id);
  };
  const targetThread = useRef(requested);
  const targetTab=useRef(fullTab);
  const targetAgent=useRef(requestedAgent);
  useEffect(() => {
    if(!requested&&targetAgent.current!==requestedAgent)moveToChat(null,undefined,requestedAgent);
    else if (fullTab && targetTab.current!==fullTab) {
      if((requested??null)!==activeThreadId || (!requested && targetTab.current!==undefined))moveToChat(requested??null,undefined,requestedAgent);
    } else if (!fullTab && requested && targetThread.current !== requested && activeThreadId!==requested) {
      moveToChat(requested);
    }
    targetThread.current = requested;
    targetTab.current=fullTab;targetAgent.current=requestedAgent;
  }, [requested, moveToChat,fullTab,activeThreadId,requestedAgent]);
  useEffect(()=>{
    const deleted=(event:Event)=>{
      const id=(event as CustomEvent<string>).detail;
      recentDrafts.current.delete(id);
      if(activeThreadId===id){
        moveToChat(null);
        recentDrafts.current.delete(id);
      }
    };
    window.addEventListener("latent:chat-deleted",deleted);
    return ()=>window.removeEventListener("latent:chat-deleted",deleted);
  },[activeThreadId,moveToChat]);
  useEffect(() => () => {
    regenerating.current = null;
    abortRef.current?.abort();
    setMotion("idle");
  }, [setMotion]);

  // Codex overrides apply to one turn. Never revive a stale model from
  // localStorage after a task setting, account or conversation changes.
  const provider=chatModel?.provider;
  useEffect(()=>{
    setModelChoice(!provider||provider==="codex"?null:readChatModelPreference(window.localStorage,choiceKey));
  },[provider,choiceKey,activeThreadId,draftAgent]);

  /** Remember the choice and apply it to the next question. */
  const chooseModel = (id: string) => {
    writeChatModelPreference(window.localStorage, choiceKey, id);
    setModelChoice(id);
  };

  useEffect(() => {
    if (!visible) { setMention(null);setSlash(null);setSkillsOpen(false); return; }
    const frame = requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [activeThreadId, visible]);

  // field-sizing tracks the draft and the available inline size natively.
  // Retain a measured fallback for older Mac WebViews.
  const sizeComposer = useCallback(() => {
    const el = composerRef.current;
    if (!el || CSS.supports("field-sizing: content")) return;
    const top = el.scrollTop;
    el.style.height = "auto";
    el.style.height = composerHeight(el.scrollHeight) + "px";
    if (top) el.scrollTop = top;
  }, []);
  useLayoutEffect(() => {
    if (visible) sizeComposer();
  }, [draft, visible, mode, sizeComposer]);
  useEffect(() => {
    const el = composerRef.current;
    if (!el || !visible || CSS.supports("field-sizing: content")) return;
    let width = el.clientWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(sizeComposer);
    });
    observer.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [visible, sizeComposer]);

  // Opening another conversation from the sidebar re-targets this panel.
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ threadId?: string; prompt?: string;skillPageId?:string; mode?: "suggest" }>).detail;
      if (detail?.mode === "suggest") setEditMode("suggest");
      moveToChat(detail?.threadId ?? null, detail?.prompt);
      if(detail?.skillPageId)setSkillId(detail.skillPageId);
    };
    window.addEventListener(OPEN_CHAT_EVENT, handler);
    return () => window.removeEventListener(OPEN_CHAT_EVENT, handler);
  }, [moveToChat]);

  // Hydrate the saved budget once per workspace. Declared before the persistence
  // effect so a fresh load can never overwrite the stored choice with the
  // default; an unset value keeps the default.
  useEffect(() => {
    setContextBudget(loadContextBudget(workspaceId));
    setBudgetLoaded(true);
  }, [workspaceId]);

  // Persist every change so the choice survives reloads. Storage being
  // unavailable (private mode / quota) leaves the in-memory budget intact.
  useEffect(() => {
    if (!budgetLoaded) return;
    saveContextBudget(workspaceId, contextBudget);
  }, [budgetLoaded, workspaceId, contextBudget]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior) => {
    const list = listRef.current;
    if (list) list.scrollTo({ top: list.scrollHeight, behavior });
  }, []);

  const handleScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const decision = autoscrollDecision(
      { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight },
      { userScrolledUp: true },
    );
    atBottomRef.current = decision.stick;
    if (!decision.showJump) setShowJump(false);
  }, []);

  const jumpToBottom = useCallback(() => {
    atBottomRef.current = true;
    setShowJump(false);
    scrollToBottom(prefersReducedMotion() ? "auto" : "smooth");
  }, [scrollToBottom]);

  // Keep the newest exchange in view as answers stream in — but never yank a
  // user who has scrolled up; offer the "new messages" pill instead.
  const messageCount = messages.length;
  const optimisticCount = optimistic.length;
  const {prepending}=history;
  // Anchor the first visible message, not a percentage through the transcript.
  // Lines wrap differently in the floating window and in full screen.
  const readingPosition = useRef<{ node: HTMLElement; offset: number } | null>(null);
  const rememberReadingPosition = () => {
    const list = listRef.current;
    readingPosition.current = null;
    if (!list || atBottomRef.current) return;
    const top = list.getBoundingClientRect().top;
    for (const node of list.querySelectorAll<HTMLElement>("[data-message-role]")) {
      const rect = node.getBoundingClientRect();
      if (rect.bottom > top) {
        readingPosition.current = { node, offset: rect.top - top };
        break;
      }
    }
  };
  useLayoutEffect(() => {
    const place = readingPosition.current;
    readingPosition.current = null;
    const list = listRef.current;
    if (!place || !list?.contains(place.node)) return;
    const offset = place.node.getBoundingClientRect().top - list.getBoundingClientRect().top;
    list.scrollTop += offset - place.offset;
  }, [mode]);

  // Late diagram rendering and resizing change the height without a new
  // message. Keep a pinned reader at the end, never move a reader in history.
  const showingMessages = messageCount > 0 || optimisticCount > 0 || stream.phase !== "idle";
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!visible || !list || !showingMessages) return;
    const keepEnd = () => {
      if (atBottomRef.current && !prepending.current) list.scrollTop = list.scrollHeight;
    };
    keepEnd();
    const observer = new ResizeObserver(keepEnd);
    observer.observe(list);
    if (list.firstElementChild) observer.observe(list.firstElementChild);
    return () => observer.disconnect();
  }, [visible, activeThreadId, mode, showingMessages, prepending]);
  useEffect(() => {
    if(prepending.current){prepending.current=false;return;}
    if (messageCount === 0 && optimisticCount === 0 && stream.phase === "idle") return;
    if (atBottomRef.current) {
      scrollToBottom(stream.phase !== "idle" || prefersReducedMotion() ? "auto" : "smooth");
    } else {
      setShowJump(true);
    }
  }, [messageCount, optimisticCount, stream.phase, stream.text, activeThreadId, scrollToBottom, liveSteps, liveChanges, liveWeb,prepending]);

  const cancelStream = useCallback(() => {
    // Stop the portrait immediately. The request releases the composer once
    // it has handled the abort, including any unacknowledged draft.
    abortRef.current?.abort();
    setMotion("idle");
  }, [setMotion]);

  const send = (text?: string,intent?:EditorRequest) => {
    if(dictating)return;
    if(!intent&&unavailableAgent){
      toast.error(desktopLabel(locale,"Agent unavailable."));
      return;
    }
    if(notConfigured){
      toast.message(chinese?"请先在设置中连接模型。":"Connect a model in Settings first.");
      return;
    }
    const selectedSkill=intent?skills.find(s=>s.pageId===intent.skill.skillPageId):text===undefined?skill:undefined;
    if(intent&&(!codex||(intent.skill.skillPageId&&(!selectedSkill?.enabled||!selectedSkill.inEditor)))){
      toast.error(chinese?"当前技能已不可用。":"This skill is no longer available here.");
      return;
    }
    const body = (text ?? draft).trim() || (selectedSkill?skillPrompt:"");
    if(text===undefined && skillId && !skill?.enabled){
      toast.error(chinese?"请重新启用或移除这个技能。":"Enable or remove this skill before sending.");
      return;
    }
    if(!body||pending||(!intent&&(history.loading||history.failure))||abortRef.current){
      if(intent)toast.message(chinese?"请等待当前回复结束，或先停止生成。":"Finish or stop the current reply before using a skill.");
      return;
    }
    if (body.length > 4000) {
      toast.error("Messages can contain up to 4,000 characters.");
      return;
    }
    setError(null);
    setMention(null);setSlash(null);
    setLiveWeb([]);
    const localProgress = codex && executionTarget !== "cloud";
    if (localProgress) preflight.current = null;
    setLiveStage(localProgress ? {phase:"preparing", at:Date.now()} : undefined);
    logChoice.current = undefined;
    setFinishLog(undefined);
    setLiveFeedback(undefined);
    setLiveSteps([]);setLiveDecision(undefined);setLiveMessageId(undefined);setReviewer(undefined);
    setLiveChanges([]);
    const databaseView = !intent&&codex&&followedId ? activeDatabase(followedId) : undefined;
    if (databaseView?.selectionIncomplete) {
      toast.error(chinese ? "请将选区缩小到 1,000 行以内。" : "Narrow the selection to 1,000 rows or fewer.");
      return;
    }
    const handles = codex && sources.files && text === undefined ? attachments?.files.map(file => file.handle) ?? [] : [];
    const optimisticId = `pending-${Date.now()}`;
    // Only a composer send consumes the draft. Prompts sent from the quick
    // actions or the answer menu never touch text the user is still typing.
    if (text === undefined) {setDraft("");setSkillId(undefined)}
    setOptimistic((current) => [...current, { id: optimisticId, body }]);
    setMotion("thinking");
    dispatch({ type: "send" });

    const runStream = async () => {
      // R25.17 — never eat the draft: until the server acknowledges the
      // question nothing is stored, so any failure gives the exact text back
      // (without clobbering whatever the user typed in the meantime).
      let acknowledged = false;
      const restoreDraft = () => {
        if(intent)return;
        setDraft(current=>current||(selectedSkill?draft:body));
        if(selectedSkill)setSkillId(current=>current??selectedSkill.pageId);
      };
      const dropOptimistic = () =>
        setOptimistic((current) => current.filter((item) => item.id !== optimisticId));
      const settle = (answered = false) => {
        if (abortRef.current === controller) abortRef.current = null;
        setMotion(answered && !controller.signal.aborted ? "done" : "idle");
        dispatch({ type: "settle" });
      };
      const bail = (message: string) => {
        setError(message ? { message, retryBody: intent?undefined:body } : null);
        restoreDraft();
        dropOptimistic();
        settle();
      };

      const controller = new AbortController();
      abortRef.current = controller;

      let anchor: import("@/lib/agent-selection").SelectionAnchor | undefined;
      if (codex) {
        try {
          if ((intent||selectedSkill||sources.workspace||currentPageId||chosen.length) && !await flushLivePages(intent?[intent.pageId]:chosen.map(page => page.id))) {
            bail(chinese ? "请先处理未保存的草稿。" : "Save or recover the pending draft before continuing.");
            return;
          }
          if (intent?!intent.withoutSelection:selection.current) {
            anchor = intent?intent.anchor():selection.current?.anchor();
            if (!anchor) {
              bail(chinese ? "选区已变化，请重新选择。" : "The selection changed. Select the text again.");
              return;
            }
          }
        } catch {
          bail(chinese ? "暂时未能保存页面。" : "Could not finish saving the page.");
          return;
        }
      }
      if(controller.signal.aborted){
        if(abortRef.current===controller)bail("");
        return;
      }
      let threadId = intent?null:activeThreadId;
      if (!threadId) {
        const created = await safeAction(() => createChatThreadAction(workspaceId,undefined,null,intent?undefined:draftAgent), { retries: 0 });
        if (controller.signal.aborted && abortRef.current !== controller) return;
        if (!created.ok) {
          bail(created.error);
          return;
        }
        if ("error" in created.value) {
          bail(created.value.error);
          return;
        }
        threadId = created.value.id;
        onThreadChange?.(threadId,true);
        if (intent) switchDraft.current(threadId);
        else setActiveThreadId(threadId);
      }
      if (controller.signal.aborted) {
        bail("");
        return;
      }
      if (!threadId) {
        dropOptimistic();
        settle();
        return;
      }

      // Only one transport may write a question. Never re-post a rejected or
      // interrupted request through a second server action.
      try {
        if (localProgress) setLiveStage({phase:"sending", at:Date.now()});
        const response = await fetch("/api/chat/stream", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/x-ndjson" },
          signal: controller.signal,
          body: JSON.stringify({
            threadId,
            body,
            ...(executionTarget === "cloud" ? { executionTarget } : {}),
            // The page on screen, so "what page am I in?" is answerable.
            pageId: intent?.pageId??pageForRequest,
            sourcePageIds: intent?[]:chosen.map(page => page.id),
            contextBudget,
            ...(codex ? { readOnly:readOnly||intent?.skill.readOnly===true,selection:anchor,databaseView,
              ...(editMode==="suggest"?{suggestEdits:true}:{}),
              sources: intent ? { ...sources, followPage: true } : { ...sources, web: web.enabled },
              meetingBlockId:intent?.meetingBlockId,
              skillPageId:selectedSkill?.pageId } : {}),
            ...(handles.length ? { attachments: handles } : {}),
          // The conversation's model. Only the id travels; the route keeps the
          // provider, endpoint and key it resolved for this workspace.
          model: chatModelOverride(modelChoice) ?? undefined,
          }),
        });
        if (controller.signal.aborted && abortRef.current !== controller) return;
        acknowledged = response.ok;
        if (acknowledged && anchor) {if(intent)intent.release();else selection.consume()}
        if (acknowledged && handles.length) attachments?.remove(handles);
        if (!response.ok) {
          const failure = await response.json().catch(() => null);
          bail(typeof failure?.error === "string" ? failure.error : "Could not start the conversation.");
          return;
        }
        if (!response.body) {
          dropOptimistic();
          settle();
          router.refresh();
          return;
        }

        dispatch({ type: "open" });
        let text = "";
        let failed = false;
        const edits = new Map<string, Promise<boolean>>();
        const reactToFrame = trackReplyMotion(setMotion);
        await consumeChat(response, frame => {
          if (controller.signal.aborted) return;
          reactToFrame(frame);
          if (localProgress) {
            if (frame.type === "stage") {
              setLiveFeedback(prior => observeStage(prior, frame.stage));
              setLiveStage({...frame.stage, at:Date.now()});
            }
            else if (frame.type === "activity" || frame.type === "progress" || frame.type === "text" ||
                     frame.type === "web" || frame.type === "change") {
              setLiveStage({phase:frame.type === "progress" ? frame.event.kind : "active", at:Date.now()});
            }
          }
          if (frame.type === "text") {
            text += frame.delta;
            dispatch({ type: "chunk", text: frame.delta });
          } else if(frame.type==="review"){
            setReviewer(frame.reviewer);
          } else if(frame.type==="model"){
            setLiveDecision(parseDecision(frame.decision));
            setLiveMessageId(frame.messageId);
            setReviewer(undefined);
            setModelChoice(null);
          } else if (frame.type === "web") {
            setLiveWeb(webSources(frame.results));
          } else if(frame.type==="activity"||frame.type==="progress"){
            setLiveSteps(previous=>updateSteps(previous,frame));
          } else if (frame.type === "change") {
            const change = frame.change;
            setLiveChanges(previous => [...previous, change]);
            if (change.pageId && ["edit_page", "edit_selection", "block_manage", "append_blocks", "transfer_blocks", "insert_page_link"].includes(change.tool)) {
              // Wait for the newest read per editor once. Earlier responses
              // are discarded when another edit has already advanced it.
              for (const id of change.source ? [change.pageId, change.source.id] : [change.pageId]) {
                edits.set(id, syncAgentPages([id]).catch(() => false));
              }
            } else if (change.pageId) {
              notifyRowChanges([change.pageId]);
            }
          } else if (frame.type === "error") {
            failed = true;
            toast.error(frame.error);
          }
        });
        if (edits.size && !(await Promise.all(edits.values())).every(Boolean)) {
          toast.message(chinese ? "AI 的更改已保存。当前草稿已保留，请重新打开页面查看。" :
            "AI changes were saved. Your draft was kept. Reopen the page to review.");
        }
        if (!codex && text.includes("[stream-error]")) {
          failed = true;
          setMotion("idle");
          // In-band failure: the route persisted the exchange either way, so
          // the draft stays consumed — it is in the thread now.
          toast.error(text.split("[stream-error]")[1]?.trim() || "The answer was cut short.");
        }
        // Keep the live answer until the refreshed thread is ready. Clearing
        // it urgently here would briefly replace the chart with a skeleton.
        const renderLatest=await history.readLatest(threadId);
        if(abortRef.current!==controller)return;
        // Keep the work log open for readers who opened it or scrolled back.
        // At the tail, ease the automatic fold into the saved answer.
        const choice = logChoice.current;
        const keep = choice ?? !atBottomRef.current;
        startTransition(() => {
          setFinishLog(keep ? "keep" : choice === false ? undefined : "fold");
          renderLatest?.();
          dropOptimistic();
          settle(!failed && !!(text.trim() || edits.size));
          if(!renderLatest)history.retry();
          router.refresh();
        });
      } catch (caught) {
        if (controller.signal.aborted && abortRef.current !== controller) return;
        settle();
        const aborted = controller.signal.aborted || (caught instanceof Error && caught.name === "AbortError");
        if (aborted) {
          // A cancelled turn may have committed changes. Reload its receipts.
          dropOptimistic();
          if (!acknowledged) restoreDraft();
          router.refresh();
          return;
        }
        toast.error(describeActionError(caught, locale));
        // Restore only requests the server did not acknowledge.
        if (!acknowledged) restoreDraft();
        dropOptimistic();
        router.refresh();
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
    };
    void runStream();
  };

  const saveTable = (messageId: string, body: string, index: number) => {
    const threadId = active?.id;
    if (!threadId || pending || abortRef.current) return;
    startTransition(async () => {
      const result = await safeAction(() =>
        saveAnswerTableAction(workspaceId, threadId, messageId, index, contentHashOf(body)), { retries: 0 });
      if (!result.ok) toast.error(result.error);
      else if ("error" in result.value) toast.error(result.value.error);
      else {
        await history.refreshMessage(messageId);
        toast.success(chinese ? "已保存为数据库" : "Saved as a database");
        router.refresh();
      }
    });
  };

  // A menu command is the user's request. Consume it exactly once, including
  // when the dock was closed at selection time or React remounts effects.
  const claimed=useRef<EditorRequest|undefined>(undefined);
  const runEditorCommand=useRef<(request:EditorRequest)=>void>(()=>{});
  useEffect(()=>{
    runEditorCommand.current=request=>{
      if(claimed.current===request)return;
      claimed.current=request;
      onClaimEditorRequest?.();
      send(request.skill.prompt,request);
    };
  });
  useEffect(()=>{
    if (!editorRequest) {
      claimed.current = undefined;
      return;
    }
    if (!visible) return;
    // On the first open, the lazy panel can be mounted and cleaned up
    // before paint. Only a panel that survived mounting owns the request.
    const frame=requestAnimationFrame(()=>runEditorCommand.current(editorRequest));
    return ()=>cancelAnimationFrame(frame);
  },[editorRequest,visible]);

  // A save may still be streaming the current page after its result has
  // arrived. Announce completion when the controls and page are ready too.
  const [undoNotice, setUndoNotice] = useState<{
    kind: "success" | "error" | "message";
    text: string;
  }>();
  useEffect(() => {
    if (pending || !undoNotice) return;
    toast[undoNotice.kind](undoNotice.text);
    setUndoNotice(undefined);
  }, [pending, undoNotice]);

  /** Only persisted changes can be reversed. Flush local drafts first. */
  const undoAgent = (messageId: string, changes: AgentChange[], changeId?: string) => {
    const threadId = active?.id;
    if (!threadId || pending || abortRef.current) return;
    startTransition(async () => {
      const targets = changes.flatMap(item => {
        if (!item.pageId || item.undone || (changeId && item.id !== changeId)) return [];
        return item.source ? [item.pageId, item.source.id] : [item.pageId];
      });
      if (!await flushLivePages(targets)) {
        toast.error(chinese ? "请先保存当前更改。" : "Save your draft before undoing this edit.");
        return;
      }
      const response = await safeAction(() => undoAgentChangesAction(workspaceId, threadId, messageId, changeId), { retries: 0 });
      if (!response.ok) {
        setUndoNotice({ kind: "error", text: response.error });
      } else if ("error" in response.value) {
        setUndoNotice({ kind: "error", text: response.value.error });
      } else {
        // The action already revalidated the workspace layout. Keep the
        // local editor and the open message in sync without a second GET
        // racing the next navigation.
        const synced = await syncAgentPages(response.value.pages);
        await history.refreshMessage(messageId);
        setUndoNotice(synced
          ? { kind: "success", text: chinese ? "已撤销更改" : "Changes undone" }
          : { kind: "message", text: chinese ? "已撤销，保留了当前草稿。" : "Changes undone. Your draft was kept." });
      }
    });
  };

  const confirmAction = (messageId: string, proposal: ChatActionProposal) => {
    const threadId = active?.id;
    if (!threadId) return;
    startTransition(async () => {
      const outcome = await safeAction(
        () => executeChatActionAction({ threadId, action: proposal, proposalMessageId: messageId }),
        { locale, retries: 0 },
      );
      if (!outcome.ok) {
        toast.error(outcome.error);
        return;
      }
      if ("error" in outcome.value) {
        toast.error(outcome.value.error);
        return;
      }
      await history.refreshMessage(messageId);
      toast.success(outcome.value.message || "Done");
      router.refresh();
    });
  };

  const archiveThread = (id:string, archived:boolean, undo=false) => {
    startTransition(async()=>{
      const result=await safeAction(()=>markChatAction(workspaceId,id,"archived",archived),{locale,retries:0});
      if(!result.ok)return void toast.error(result.error);
      if("error" in result.value)return void toast.error(result.value.error);
      history.retry();
      toast.success(desktopLabel(locale,archived?"Chat archived":"Chat restored"),undo?{}:{
        action:{label:desktopLabel(locale,"Undo"),onClick:()=>archiveThread(id,!archived,true)}
      });
    });
  };

  const deleteThread = (id: string) => {
    startTransition(async () => {
      const outcome = await safeAction(() => deleteChatThreadAction(id));
      if (!outcome.ok) toast.error(outcome.error);
      else if ("error" in outcome.value) toast.error(outcome.value.error);
      else {
        recentDrafts.current.delete(id);
        setConfirmDeletion(null);
        if (activeThreadId === id) {
          moveToChat(null);
          recentDrafts.current.delete(id);
        }
        window.dispatchEvent(new CustomEvent("latent:chat-deleted",{detail:id}));
        toast.success(chinese ? "对话已删除" : "Conversation deleted");
      }
      router.refresh();
    });
  };

  const copyMessage = async (body: string) => {
    try {
      await navigator.clipboard.writeText(body);
      toast.success(chinese ? "已复制" : "Copied");
    } catch {
      toast.error(chinese ? "未能复制，请手动选择文字。" : "Select the message and copy it manually.");
    }
  };

  const regenerate = () => {
    const id = active?.id;
    if (!id || pending || abortRef.current) return;
    regenerating.current = id;
    setMotion("thinking");
    startTransition(async () => {
      const outcome = await safeAction(
        () => regenerateChatAnswerAction(id, chatModelOverride(modelChoice) ?? undefined, web.enabled, executionTarget),
        { locale, retries: executionTarget === "cloud" ? 0 : 1 },
      );
      if (regenerating.current === id) {
        regenerating.current = null;
        const answered = outcome.ok && !("error" in outcome.value) && outcome.value.answered;
        setMotion(answered ? "done" : "idle");
      }
      if (!outcome.ok) toast.error(outcome.error);
      else if ("error" in outcome.value) toast.error(outcome.value.error);
      else if (outcome.value.answered) {if(codex)setModelChoice(null);history.retry();toast.success(desktopLabel(locale,"Answer regenerated"));}
      else toast.error(chinese ? "重新生成失败，上一条回复已保留。" : "Could not regenerate. Your previous answer is still available.");
      router.refresh();
    });
  };

  const { canSend, sendDisabled, showCancel } = composerControls({
    draft:draft.trim()?draft:skillPrompt,
    phase: stream.phase,
    pending:pending || dictating || history.loading || !!history.failure || notConfigured || unavailableAgent,
  });
  const hasConversation = showingMessages || error !== null;
  const showSkeleton = !hasConversation && (loading || pending || history.loading);

  const empty = !hasConversation && !showSkeleton && !history.failure;
  const prompts: PromptProps = {
    locale,
    page: Boolean(currentPageId || chosen.length || !codex && (pageForRequest || active?.page)),agent:assigned,
    onPrompt: (prompt) => {
      setDraft((current) => appendPromptToDraft(current, prompt));
      requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));
    },
  };
  const sourceOptions = {
    value: { ...sources, web: web.enabled }, locale, native: !!attachments,
    onChange: ({ web: next, ...local }: AgentSources) => {
      if (next !== undefined && next !== web.enabled) web.change(next);
      setSources(local);
    },
    mode: editMode, onMode: setEditMode, hasPage: !!currentPageId || !!chosen.length,
    hasFiles: !!attachments?.files.length && sources.files,
  };
  const customSource = !sources.workspace || !sources.followPage || (!!attachments && !sources.files) || editMode !== "agent";
  const dismiss = full ? () => {
    rememberReadingPosition();
    exitFull();
    composerRef.current?.focus({preventScroll: true});
  } : onClose;
  const closeLabel = full ? (chinese ? "退出全屏" : "Exit full screen") : t(locale, "close");

  return (
    <aside
      id="assistant-panel"
      data-empty={empty || undefined}
      data-chat-tab={fullTab||undefined}
      aria-label={t(locale, "chatTitle")}
      className="assistant-panel flex h-full min-h-0 flex-col"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing ||
          !event.currentTarget.contains(event.target as Node)) return;
        if (contextOpen) setContextOpen(false);
        else dismiss();
      }}
    >
      {importDialog&&<ChatImportDialog workspaceId={workspaceId} locale={locale} {...importDialog}
         pageName={importDialog.pageId?pages.get(importDialog.pageId)?.title:undefined} close={()=>setImportDialog(undefined)}/>}
      <header className="assistant-bar">
        <ChatAvatar locale={locale} agent={assigned} motion={visible ? motion : "idle"} />
        <ChatHistoryPicker workspaceId={workspaceId} slug={slug} threads={threads} locale={locale}
          active={active} draftName={assigned?.name} disabled={pending}
          editing={!!active && renameId===active.id} onEditingChange={open=>setRenameId(open?active?.id:undefined)}
          onRenamed={()=>{if(!recent)history.retry()}}
          onSelect={id=>{moveToChat(id);onThreadChange?.(id)}} />
        <span className="min-w-1 flex-1" />
        <button type="button" className="shell-icon focus-ring" title={desktopLabel(locale, "New AI chat")} aria-label={t(locale, "chatNew")}
          disabled={pending}
          onClick={() => {
            moveToChat(null,undefined,assigned?.id);onThreadChange?.(null,false,assigned?.id);
            if (!activeThreadId) { setDraft("");setSkillId(undefined);setSlash(null); setSourceIds([]); clearAttachments?.(); }
            setMotion("idle");
            dispatch({ type: "reset" });
          }}>
          <MessageCirclePlus />
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="shell-icon focus-ring" aria-label={desktopLabel(locale, "Chat actions")} title={desktopLabel(locale, "Chat actions")}>
              <MoreHorizontal />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="agent-mode-menu" sideOffset={4}
            onCloseAutoFocus={event => {
              if (renameAfterMenu.current) {
                event.preventDefault();
                const id = renameAfterMenu.current;
                renameAfterMenu.current = null;
                setRenameId(id);
                return;
              }
              if (!restoreComposer.current) return;
              restoreComposer.current = false;
              event.preventDefault();
              composerRef.current?.focus({preventScroll:true});
            }}>
            {active && (
              <>
                <DropdownMenuItem onSelect={async () => {
                  const link = new URL("/w/" + encodeURIComponent(slug) +
                    (active.page?.id ? "/" + encodeURIComponent(active.page.id) : ""), location.href);
                  link.searchParams.set("chat", active.id);
                  try {
                    await navigator.clipboard.writeText(link.href);
                    toast.success(chinese ? "已复制对话链接" : "Chat link copied");
                  } catch {
                    toast.error(chinese ? "无法复制对话链接" : "Could not copy chat link");
                  }
                }}>
                  <Link2 />{chinese ? "复制链接" : "Copy link"}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={pin.pending} onSelect={() => pin.toggle(active)}>
                  <Pin fill={active.pinnedAt ? "currentColor" : "none"}/>{pinLabel(locale, !!active.pinnedAt)}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={pending} onSelect={()=>{
                  renameAfterMenu.current = active.id;
                }}><Pencil/>{t(locale,"rename")}</DropdownMenuItem>
                <DropdownMenuItem disabled={pending} onSelect={()=>archiveThread(active.id,!active.archivedAt)}>
                  {active.archivedAt?<ArchiveRestore/>:<Archive/>}
                  {desktopLabel(locale,active.archivedAt?"Unarchive":"Archive")}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={pending} onSelect={() => setConfirmDeletion(active.id)}>
                  <Trash2 />{desktopLabel(locale, "Delete chat")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            {active?.page && (
              <DropdownMenuItem asChild>
                <Link href={"/w/" + slug + "/" + active.page.id} onClick={full ? exitFull : undefined}><FileText /><span className="truncate">{active.page.title || t(locale, "untitled")}</span></Link>
              </DropdownMenuItem>
            )}
            {active&&<DropdownMenuItem disabled={pending} onSelect={()=>{
              setImportDialog({threadId:active.id,pageId:rowPick?.peekId??activePageId});
            }}><TranscriptIcon/>{chinese?"保存完整对话":"Save conversation"}</DropdownMenuItem>}
            <DropdownMenuItem onSelect={()=>setImportDialog({pageId:rowPick?.peekId??activePageId})}>
              <ImportChatIcon/>{chinese?"从 ChatGPT 导入":"Import from ChatGPT"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <ChatModeItems locale={locale} onSwitch={(next) => {
              if (mode !== next) rememberReadingPosition();
              restoreComposer.current = true;
            }} />
            <DropdownMenuSeparator />
            {codex&&editAgent&&<DropdownMenuSub>
              <DropdownMenuSubTrigger disabled={pending}>
                <MessageCirclePlus/>{chinese?"与智能体开始对话":"New chat with"}<ChevronRight className="ms-auto"/>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="agent-mode-menu agent-switch-menu">
                <DropdownMenuItem onSelect={()=>chooseAssistant()}><AgentAvatar compact/><span className="truncate">{defaultProfile.name}</span></DropdownMenuItem>
                {agents.map(agent=><DropdownMenuItem key={agent.id} onSelect={()=>chooseAssistant(agent.id)}>
                  <span aria-hidden>{agent.icon}</span><span className="truncate">{agent.name}</span>
                </DropdownMenuItem>)}
                <DropdownMenuSeparator/>
                <DropdownMenuItem onSelect={()=>requestAnimationFrame(()=>editAgent())}><MessageCirclePlus/>{desktopLabel(locale,"New agent")}</DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Settings />{chinese ? "对话设置" : "Chat settings"}<ChevronRight className="ms-auto" />
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="agent-mode-menu">
                <DropdownMenuItem onSelect={() => setContextOpen(value => !value)}>
                  <Gauge />{desktopLabel(locale, "Conversation context")}
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href={"/w/" + slug + "/settings/prompts"} onClick={onClose}><BookOpen />{desktopLabel(locale, "Saved prompts")}</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href={"/w/" + slug + "/settings?section=ai"} onClick={onClose}><Settings />{desktopLabel(locale, "AI settings")}</Link>
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            {active?.updatedAt && <>
              <DropdownMenuSeparator />
              <div className="side-chat-updated">{desktopLabel(locale,"Last updated")} {formatRelativeTime(active.updatedAt,{locale,style:"compact"})}</div>
            </>}
          </DropdownMenuContent>
        </DropdownMenu>
        <button type="button" aria-label={closeLabel}
          title={full ? closeLabel : desktopLabel(locale, "Close chat")} className="shell-icon focus-ring" onClick={dismiss}>
          {full ? <Minimize2/> : mode === "floating" ? <Minus/> : <ChevronsRight/>}
        </button>
      </header>
      <ConfirmDialog open={confirmDeletion !== null}
        onOpenChange={next => { if (!next) setConfirmDeletion(null); }}
        title={desktopLabel(locale, "Delete this chat?")} description={desktopLabel(locale, "The conversation and its messages will be permanently deleted.")}
        tone="danger" confirmLabel={t(locale,"delete")} cancelLabel={t(locale,"cancel")} pending={pending} onConfirm={() => { if (confirmDeletion) deleteThread(confirmDeletion); }}
      />

      <div className="assistant-conversation relative flex min-h-0 flex-1 flex-col">
        <div
          ref={listRef}
          onClickCapture={event => {
            // A reader deliberately opened the work log. Its expansion must
            // not push the heading out of view by pinning the bottom instead.
            const toggle = (event.target as Element).closest(".ai-timeline-toggle[aria-expanded]");
            if (!toggle) return;
            const opening = toggle.getAttribute("aria-expanded") === "false";
            if (toggle.closest(".ai-timeline[data-live]")) logChoice.current = opening;
            if (opening) {
              atBottomRef.current = false;
              if (prefersReducedMotion()) requestAnimationFrame(handleScroll);
            }
          }}
          onTransitionEndCapture={event => {
            if (event.propertyName === "grid-template-rows" &&
                (event.target as Element).classList.contains("ai-timeline-fold")) handleScroll();
          }}
          onScroll={handleScroll}
          className="assistant-scroll min-h-0 flex-1 overflow-y-auto scrollbar-thin"
        >
          {unavailableAgent && !hasConversation ? (
            <div className="text-center text-sm text-muted py-4">
              <p role="alert">{desktopLabel(locale,"Agent unavailable.")}</p>
              <Button variant="ghost" size="sm" onClick={()=>{moveToChat(null);onThreadChange?.(null)}}>{desktopLabel(locale,"New chat")}</Button>
            </div>
          ) : showSkeleton ? (
            <ChatPanelSkeleton />
          ) : history.failure && !hasConversation ? (
            <div className="text-center text-sm text-muted py-4">
              <p role="alert">{history.failure}</p>
              <Button variant="ghost" size="sm" onClick={history.retry}>{chinese?"重试":"Try again"}</Button>
            </div>
          ) : !hasConversation ? (
            <div className="flex min-h-full flex-col justify-end">
              <ChatEmptyState {...prompts} />
            </div>
          ) : (
            <ul className="space-y-4" aria-label={active?.title || t(locale, "conversation")}>
              {history.more&&<li className="flex justify-center">
                <Button variant="ghost" size="sm" onClick={history.loadEarlier} disabled={history.loadingMore}>
                  {history.loadingMore?(chinese?"正在加载…":"Loading…"):(chinese?"显示更早的消息":"Show earlier messages")}
                </Button>
              </li>}
              {messages[0]&&toIso(messages[0].createdAt)&&
                <li className="agent-message-start">
                  {assigned?.name||defaultProfile.name}
                  <span aria-hidden>·</span>
                  <time dateTime={toIso(messages[0].createdAt)}>{time(messages[0].createdAt,locale)}</time>
                </li>}
              {active && <SavedTranscript
                key={active.id}
                messages={messages}
                threadId={active.id}
                threadPageId={active.page?.id ?? null}
                insertPageId={rowPick?.peekId ?? activePageId}
                workspaceId={workspaceId}
                slug={slug}
                locale={locale}
                modelLabel={modelLabel}
                codex={codex}
                liveMessageId={liveMessageId}
                finishLog={finishLog}
                pending={pending}
                actions={{
                  send, saveTable, copyMessage, undoAgent, confirmAction, regenerate,
                  recordFeedback: history.recordFeedback,
                  recordSavedNote: history.recordSavedNote,
                  refresh: async id => {
                    await history.refreshMessage(id);
                    router.refresh();
                  },
                }}
              />}

              {optimistic.map((item) => (
                <ChatMessageItem
                  key={item.id}
                  role="user"
                  body={item.body}
                  meta={{ executionTarget }}
                  slug={slug}
                  locale={locale}
                  className="animate-fade"
                />
              ))}

              {stream.phase !== "idle" ? (
                <li data-testid="chat-streaming" data-message-role="assistant" aria-busy="true" className="animate-fade">
                  {codex?<AgentTimeline zh={chinese} slug={slug} steps={liveSteps} feedback={liveFeedback} reviewer={reviewer} decision={liveDecision}
                    menu={executionTarget === "cloud" ? <CloudAgentLabel zh={chinese}/> : undefined}
                    live stage={liveStage} responding={!!stream.text}/>:
                    <div className="flex items-center gap-1.5 pb-1 text-2xs text-muted">
                      <Sparkles className="h-3 w-3 shrink-0 animate-pulse-soft text-muted" aria-hidden/>
                      <span className="font-medium text-fg">{modelLabel}</span>
                      <span role="status">{t(locale,"chatWriting")}</span>
                    </div>}
                  {liveChanges.length > 0 && <AgentChanges changes={liveChanges} slug={slug} locale={locale} busy />}
                  <div className={cn(messageBubble("assistant").bubbleClassName, "animate-fade")}>
                    {stream.text ? (
                      <Markdown text={stream.text} slug={slug} compact locale={locale} loadImages={false} visuals={codex?{workspaceId,messageId:liveMessageId,pageId:rowPick?.peekId??activePageId,streaming:true}:undefined}/>
                    ) : codex&&(liveSteps.length || liveStage) ? null : (
                      <TypingIndicator label={t(locale, "chatThinking")} />
                    )}
                  </div>
                  {liveWeb.length > 0 && <WebSourceList value={liveWeb} zh={chinese} />}
                </li>
              ) : null}

              {error ? (
                <li
                  data-testid="chat-error"
                  role="alert"
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-danger bg-danger-soft px-3 py-2 text-xs text-danger"
                >
                  <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1 break-words">{error.message}</span>
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => {
                      const retryBody = error.retryBody;
                      setError(null);
                      if (retryBody) send(retryBody === draft.trim() ? undefined : retryBody);
                    }}
                  >
                    {t(locale, "retry")}
                  </Button>
                </li>
              ) : null}

            </ul>
          )}
        </div>

        {showJump ? (
          <button
            type="button"
            onClick={jumpToBottom}
            style={{ zIndex: Z.sticky }}
            className="absolute bottom-3 inset-x-0 mx-auto flex w-fit animate-rise items-center gap-1 rounded-full border border-border bg-bg px-2.5 py-1 text-xs font-medium text-fg shadow-2 focus-ring u-colors hover:bg-surface-2"
          >
            <ArrowDown className="h-3 w-3" aria-hidden /> {chinese ? "新消息" : "New messages"}
          </button>
        ) : null}
      </div>

      <div className="assistant-footer">
        {notConfigured && (
          <Link className="assistant-config focus-ring" href={"/w/" + slug + "/settings?section=ai"} onClick={onClose}>
            <Sparkles aria-hidden className="size-4 shrink-0" />
            <span>{desktopLabel(locale, "Connect a model to use Jarvis")}</span>
            <span className="ms-auto shrink-0 font-medium">{desktopLabel(locale, "Set up")}</span>
          </Link>
        )}
        {contextOpen && contextPreview && (
          <div className="assistant-budget scrollbar-thin mb-2 rounded-lg border border-border p-3 text-xs text-muted">
            <div className="mb-2 flex items-center gap-2">
              <span className="font-medium text-fg">{desktopLabel(locale, "Conversation context")}</span>
              <span className="ms-auto" />
              {codex && <ChatCodexUsage workspaceId={workspaceId} zh={chinese} target={executionTarget}/>}
              <button type="button" aria-label={desktopLabel(locale, "Close context settings")} className="shell-icon focus-ring" onClick={() => setContextOpen(false)}><X /></button>
            </div>
            <label className="flex items-center gap-2">
              <span className="shrink-0 font-medium uppercase tracking-wide">{desktopLabel(locale, "Token budget")}</span>
              <input
                type="number"
                min={MIN_CONTEXT_BUDGET}
                max={MAX_CONTEXT_BUDGET}
                step={CONTEXT_BUDGET_STEP}
                value={contextBudget}
                aria-label={t(locale, "chatContextTokenBudget")}
                onChange={(event) => {
                  const next = event.target.valueAsNumber;
                  setContextBudget(
                    Number.isFinite(next) ? clampContextBudget(next) : DEFAULT_CONTEXT_BUDGET,
                  );
                }}
                className="ms-auto h-7 w-24 rounded-control border-control bg-bg px-2 text-right text-xs text-fg outline-none focus-ring"
              />
            </label>
            <p className="mt-1.5">
              {desktopLabel(locale, "Recent messages are included first. The workspace snapshot is separate.")}
            </p>
            <dl className="mt-1.5 grid grid-cols-3 gap-1">
              <div>
                <dt className="inline">{chinese ? "问题 " : "Question: "}</dt>
                <dd className="inline text-fg">{contextPreview.questionTokens} tok</dd>
              </div>
              <div>
                <dt className="inline">{chinese ? "上下文 " : "Context: "}</dt>
                <dd className="inline text-fg">{contextPreview.contextTokens} tok</dd>
              </div>
              <div>
                <dt className="inline">{chinese ? "合计 " : "Assembled: "}</dt>
                <dd className="inline text-fg">{contextPreview.usedTokens} tok</dd>
              </div>
            </dl>
            <p className="mt-1.5">
              {contextPreview.totalTurns === 0
                ? desktopLabel(locale, "No earlier messages yet — the question is sent on its own.")
                : contextPreview.droppedTurns > 0
                  ? chinese ? "已略去最早的 " + contextPreview.droppedTurns + " 条消息。" : `Trimmed the oldest ${contextPreview.droppedTurns} message(s) to fit.`
                  : contextPreview.truncated
                    ? desktopLabel(locale, "The oldest kept message was shortened to fit.")
                    : desktopLabel(locale, "All earlier messages fit within the budget.")}
            </p>
          </div>
        )}

        <div className="assistant-composer" data-native-files={!!attachments||undefined} data-dictating={dictating||undefined}>
          <div className="assistant-sources agent-composer-context scrollbar-thin" inert={dictating}>
            {skillId&&<button type="button" className="agent-attached agent-selected focus-ring"
              aria-label={chinese?"移除技能":"Remove skill"} title={skill?.description} onClick={()=>{setSkillId(undefined);composerRef.current?.focus()}}>
              <Zap aria-hidden/><span className="truncate">{skill?skillTitle(skill,chinese):(chinese?"技能不可用":"Skill unavailable")}</span><X className="size-3 shrink-0"/>
            </button>}
            {showCurrent&&<button type="button" className="focus-ring agent-current-page"
              aria-label={(chinese?"移除当前页面 · ":"Remove current page · ")+currentTitle}
              title={(chinese?"跟随当前页面 · ":"Following current page · ")+currentTitle}
              onClick={()=>{setSources(s=>({...s,followPage:false}));composerRef.current?.focus()}}>
              <PageGlyph icon={currentPage?.icon} type={currentPage?.type}/>
              <span className="truncate">{currentTitle}</span><X aria-hidden className="size-3 shrink-0"/>
            </button>}
              {rowPick && rowPick.selected.length > 0 && (
                <button type="button" className="agent-attached agent-selected focus-ring"
                  aria-label={chinese ? "清除所选行" : "Clear selected rows"}
                  onClick={() => { clearSelectedRows(rowPick); composerRef.current?.focus(); }}>
                  <Rows3 aria-hidden />
                  <span className="truncate">{rowPick.selected.length}{rowPick.selectionIncomplete ? "+" : ""}
                    {chinese ? " 个选中行" : rowPick.selected.length === 1 ? " selected row" : " selected rows"}</span>
                  <X className="size-3 shrink-0 text-muted" />
                </button>
              )}
              {selection.current && (
                <button type="button" className="agent-attached agent-selected focus-ring"
                  title={selection.current.excerpt}
                  aria-label={chinese ? "移除选中内容" : "Remove selection"}
                  onClick={() => { selection.clear(); composerRef.current?.focus(); }}>
                  <TextSelect aria-hidden />
                  <span className="truncate">{selection.current.count > 1
                    ? selection.current.count + (chinese ? " 个内容块" : " blocks")
                    : selection.current.excerpt || (chinese ? "选中内容" : "Selection")}</span>
                  <X className="size-3 shrink-0 text-muted" />
                </button>
              )}
              {attachments?.files.map(file => (
                <button type="button" key={file.handle} className="agent-attached focus-ring"
                  data-excluded={!sources.files||undefined}
                  title={file.name + " · " + (!sources.files?(chinese?"未包含此文件":"Not included"):readOnly ? (chinese ? "只读" : "Read only") : attachmentHint(file.name, chinese,file.editable))}
                  aria-label={(chinese ? "移除 " : "Remove ") + file.name}
                  onClick={() => { attachments.remove([file.handle]); composerRef.current?.focus(); }}>
                  <Paperclip aria-hidden /><span className="truncate">{file.name}</span>
                  <X className="size-3 shrink-0 text-muted" />
                </button>
              ))}
              {chosen.map(page => (
                <button key={page.id} type="button" className="focus-ring"
                  title={(chinese ? "移除 " : "Remove ") + page.title} aria-label={(chinese ? "移除 " : "Remove ") + page.title}
                  onClick={() => {
                    setSourceIds(ids => ids.filter(id => id !== page.id));
                    composerRef.current?.focus();
                  }}>
                  <PageGlyph icon={page.icon} type={page.type} />
                  <span className="truncate">{page.title || t(locale, "untitled")}</span>
                  <X className="size-3 shrink-0 text-muted" />
                </button>
              ))}
          </div>
          <Textarea
            ref={composerRef}
            size="sm"
            rows={1}
            wrap="soft"
            value={draft}
            aria-label={t(locale, "askAI")}
            readOnly={dictating}
            onCompositionStart={event => setCompositionBase(event.currentTarget.value)}
            onCompositionEnd={event => {
              setCompositionBase(null);
              prepareComposer(!!event.currentTarget.value.trim());
            }}
            onBlur={() => setCompositionBase(null)}
            placeholder={(chinese ? "询问 " : "Ask ") + (assigned?.name || defaultProfile.name)}
            onChange={event => {
              const field = event.currentTarget;
              setDraft(field.value);
              if (compositionBase === null && !(event.nativeEvent as InputEvent).isComposing)
                prepareComposer(!!field.value.trim());
              const nextSlash=chatSlashAt(field.value,field.selectionStart,field.selectionEnd,draft,slash);
              setSlash(nextSlash);
              setMention(nextSlash?null:chatMentionAt(field.value, field.selectionStart, field.selectionEnd, mention));
            }}
            onClick={() => {setMention(null);setSlash(null)}}
            onKeyUp={event => {
              if(slash&&!event.nativeEvent.isComposing&&
                (event.currentTarget.selectionStart!==slash.to||event.currentTarget.selectionEnd!==slash.to))setSlash(null);
              if (mention && !event.nativeEvent.isComposing &&
                  (event.currentTarget.selectionStart !== mention.to || event.currentTarget.selectionEnd !== mention.to)) {
                setMention(null);
              }
            }}
            onKeyDown={(event) => {
              if (event.defaultPrevented || mention || slash || compositionBase !== null ||
                  event.nativeEvent.isComposing || event.keyCode === 229) return;
              if(event.key==="Backspace"&&!draft&&skillId){event.preventDefault();setSkillId(undefined);return}
              if (sendsMessage(event, enterForNewLine)) {
                event.preventDefault();
                if (canSend) send();
              }
            }}
            className="assistant-input min-h-10 max-h-40 resize-none"
          />
          {codex && <div className="chat-execution-row" inert={dictating}>
            <ChatExecutionTarget target={executionTarget} zh={chinese} disabled={pending || dictating}
              onChange={target => {
                if (target === executionTarget || pending || abortRef.current) return;
                setCloudWorkspace(target === "cloud" ? workspaceId : undefined);
                setModelChoice(null);
                setError(null);
                requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));
              }} />
            {suggest && <div className="ai-draft-slot">
              {showPreview && <div className="ai-draft-preview" data-review={!!reviewCandidate(policy,preview)||undefined}>
                <span>{reviewCandidate(policy,preview)?(chinese?"待复核":"Review on send"):(chinese?"建议":"Suggested")}
                  {" · "}{preview.level?levelNames[preview.level][chinese?1:0]:taskNames[preview.task][chinese?1:0]}</span>
                <DecisionBadge decision={preview} zh={chinese} predicted/>
              </div>}
            </div>}
          </div>}
          <div className="assistant-toolbar">
            <ChatSourcePicker workspaceId={workspaceId} locale={locale} followsPage={Boolean(activePageId)}
              sources={chosen.map(page => page.id)} textarea={composerRef}
              sourceMenu={codex && <ChatSourcesMenu {...sourceOptions} nested />}
              onSkills={()=>setSkillsOpen(true)} following={follow} onAttach={sources.files ? attachments?.choose : undefined}
              agents={codex && mention?.from===0 && mention.to===draft.length && !skillId && !sourceIds.length && !attachments?.files.length &&
                !pending ? agents.filter(a=>a.id!==assignedId) : undefined}
              mention={visible ? mention : null} dismiss={() => setMention(null)}
              choose={item => {
                if(item.kind==="agent"){chooseAssistant(item.id,true);return}
                if (item.kind === "follow") {setSources(s=>({...s,followPage:true})); setSourceIds([]); return; }
                if (item.kind === "page") {
                  const current = chosen.map(page => page.id);
                  if (current.includes(item.id)) {
                    if (!mention) setSourceIds(current.filter(id => id !== item.id));
                  } else if (current.length < MAX_CHAT_PAGES) {
                    setSourceIds([...current, item.id]);
                  } else {
                    toast.message(chinese ? "最多可选 " + MAX_CHAT_PAGES + " 个页面。" : "You can focus on up to " + MAX_CHAT_PAGES + " pages.");
                    return;
                  }
                }
                if (mention) {
                  const result = insertChatMention(draft, mention, item.title);
                  insertDraft(result.text,result.caret);
                }
              }} />
            {codex && <WebSearchButton {...web} zh={chinese} />}
            <ChatSkills workspaceId={workspaceId} slug={slug} locale={locale} textarea={composerRef}
              open={skillsOpen&&visible} setOpen={setSkillsOpen}
              slash={visible?slash:null} dismiss={()=>setSlash(null)} onNavigate={onClose}
              insert={(body,pageId)=>{
                if(pageId)setSkillId(pageId);
                const result=slash?replaceChatSlash(draft,slash,body):{text:appendPromptToDraft(draft,body),caret:undefined};
                insertDraft(result.text,result.caret);
              }}/>
            {codex && (customSource||full) && <ChatSourcesMenu {...sourceOptions} showMode={full} />}
            <span className="flex-1" />
            {codex?(
              <ChatCodexChoice workspaceId={workspaceId} zh={chinese} target={executionTarget} policy={policy} manual={manual} preview={preview}
                busy={pending} onChange={choice=>{
                  setModelChoice(choice?encodeChoice(choice):null);
                  requestAnimationFrame(()=>composerRef.current?.focus({preventScroll:true}));
                }}/>
            ):chatModel ? (
              <ChatModelPicker
                workspaceId={workspaceId} slug={slug} info={chatModel} model={activeModel} onSelect={chooseModel} locale={locale} onSettings={onClose}
              />
            ) : (
              <Tag size="sm" hue="gray" dot className="max-w-40">{modelLabel}</Tag>
            )}
            {visible&&<ChatDictation key={JSON.stringify([workspaceId,activeThreadId,activePageId])}
              field={composerRef} locale={locale} disabled={pending}
              onActive={setDictating} apply={insertDraft}/>}
            {showCancel ? (
              <button type="button" className="assistant-send focus-ring" data-stop onClick={cancelStream} aria-label={desktopLabel(locale, "Stop")} title={desktopLabel(locale, "Stop")}>
                <Square className="size-3.5 fill-current" />
              </button>
            ) : (
              <button type="button" className="assistant-send focus-ring" aria-label={t(locale, "chatSend")}
                title={enterForNewLine ? (chinese ? "发送" : "Send") + " · ⌘/Ctrl + Enter" : desktopLabel(locale, "Send · Enter")} disabled={sendDisabled} onClick={() => send()}>
                <ArrowUp className="size-[19px]" />
              </button>
            )}
          </div>
        </div>
        {empty && full && <ChatPrompts {...prompts} expanded />}
      </div>
    </aside>
  );
}
