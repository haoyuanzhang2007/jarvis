"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  CaseSensitive,
  ArrowDown,
  ArrowUp,
  CornerDownLeft,
  Repeat2,
  Regex,
  SlidersHorizontal,
  WholeWord,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Z } from "@/lib/design-tokens";
import {
  buildFindPattern,
  buildSnippet,
  findInPage,
  nextIndex,
  prevIndex,
  type FindBlock,
  type FindMatch,
  type FindOptions,
  type FindResult,
} from "@/lib/find-in-page";

/**
 * The editor's Ctrl+F bar (docs/DESIGN_SYSTEM.md §5/§6/§7/§9): a floating
 * `surface-raised` popover pinned to the editor's top-right. Everything that
 * decides *what* matches lives in `src/lib/find-in-page.ts`; this file is the
 * thin, keyboard-first adapter around it.
 *
 * ## Contract
 *
 * - The query re-runs its matcher a {@link FIND_DEBOUNCE_MS} after the last
 *   keystroke.
 * - `Enter` steps to the next match, `Shift+Enter` to the previous; the input
 *   keeps focus through both (navigation never steals it from the field).
 * - `caseSensitive` / `wholeWord` / `regex` are `.u-interactive` icon toggles
 *   carrying `aria-pressed`.
 * - `Esc` or the close button calls `onClose`; the visible `N of M` counter is
 *   mirrored to a polite live region as `"N of M matches"`.
 *
 * PageFind owns the editor, keyboard scope and non-persistent highlights.
 */

/** Debounce before a keystroke re-runs the matcher, in ms. */
export const FIND_DEBOUNCE_MS = 120;

const LABELS = {
  region: "Find in page",
  input: "Find in page",
  placeholder: "Find in page",
  matchCase: "Match case",
  wholeWord: "Match whole word",
  regex: "Use regular expression",
  previous: "Previous match",
  next: "Next match",
  close: "Close find in page",
} as const;

/** Keyboard hints shown in navigation tooltips. */
const PREVIOUS_HINT = "⇧⏎";
const NEXT_HINT = "⏎";

/** Shared empty result so `matches` keeps a stable identity between renders. */
const NO_MATCHES: readonly FindMatch[] = [];

/** A square, focusable icon button used for both toggles and actions. */
function ToolButton({
  label,
  hint,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string;
  hint?: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={hint ? `${label} (${hint})` : label}
      disabled={disabled}
      // Keep the caret in the find field when a control is clicked.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        "u-interactive focus-ring flex h-7 min-w-7 shrink-0 items-center justify-center gap-0.5 rounded-control px-1 text-muted",
        pressed ? "bg-surface-2 text-fg" : "hover:bg-surface-2",
        disabled && "cursor-not-allowed opacity-50",
      )}
    >
      {children}
    </button>
  );
}

export type FindBarProps = {
  /** The page, flattened to blocks in document order. */
  blocks: readonly FindBlock[];
  /** Initial query. Lets a host prefill the bar (and the tests seed a count). */
  initialQuery?: string;
  /** Called with the active match (or `null`) whenever the cursor moves. */
  onSelect?: (match: FindMatch | null, index: number) => void;
  /** Called on `Esc` or the close button. */
  onClose?: () => void;
  onResults?: (
    matches: readonly FindMatch[],
    current: number,
  ) => void | (() => void);
  onReplace?: (matches: readonly FindMatch[], text: string) => void;
  initialReplace?: boolean;
  requestId?: number;
  locale?: string;
  /** A read-only file can be much larger than a page. Search off-thread
   * with a visible limit. Never truncate a writable find-and-replace. */
  documentLabel?: string;
  indexing?: string;
};

const CHINESE = {
  region: "在页面中查找",
  input: "在页面中查找",
  placeholder: "在页面中查找",
  matchCase: "区分大小写",
  wholeWord: "全字匹配",
  regex: "使用正则表达式",
  previous: "上一个匹配项",
  next: "下一个匹配项",
  close: "关闭页内查找",
};

const FILE_MATCH_LIMIT = 20000;

type SearchRequest = {
  file: boolean;
  blocks: readonly FindBlock[];
  query: string;
  options: FindOptions;
};

function useMatches(request: SearchRequest): FindResult | null {
  const literal = useMemo(
    () =>
      (request.options.regex || request.file) &&
      request.query &&
      request.blocks.length
        ? null
        : findInPage(request.blocks, request.query, request.options),
    [request],
  );
  const [reply, setReply] = useState<{
    request: SearchRequest;
    result: FindResult;
  } | null>(null);
  useEffect(() => {
    if (literal) return;
    const built = buildFindPattern(request.query, request.options);
    if (!built.ok || !built.pattern) {
      setReply({
        request,
        result: built.ok ? { ok: true, matches: [] } : built,
      });
      return;
    }
    let worker: Worker;
    const fail = (error: string) =>
      setReply({ request, result: { ok: false, error } });
    try {
      // Next's development worker loader creates a blob URL. The app
      // deliberately allows only same-origin scripts in both shells.
      worker = new Worker("/workers/find-text.js");
    } catch {
      fail(
        request.file
          ? "Could not search this file"
          : "Regular expressions are unavailable",
      );
      return;
    }
    const timeout = window.setTimeout(() => {
      worker.terminate();
      fail("Search timed out. Try a simpler expression.");
    }, 2500);
    const stop = () => {
      window.clearTimeout(timeout);
      worker.terminate();
    };
    worker.onmessage = (event: MessageEvent<[number, number, number][]>) => {
      stop();
      const matches = event.data.map(([index, start, end]) => {
        const block = request.blocks[index];
        return {
          blockId: block.id,
          start,
          end,
          snippet: request.file ? "" : buildSnippet(block.text, start, end),
        };
      });
      setReply({ request, result: { ok: true, matches } });
    };
    worker.onerror = () => {
      stop();
      fail(
        request.file
          ? "Could not search this file"
          : "Regular expressions are unavailable",
      );
    };
    worker.postMessage({
      texts: request.blocks.map((block) => block.text),
      pattern: built.pattern,
      limit: request.file ? FILE_MATCH_LIMIT + 1 : undefined,
    });
    return stop;
  }, [literal, request]);
  return literal ?? (reply?.request === request ? reply.result : null);
}

export function FindBar({
  blocks,
  initialQuery = "",
  onSelect,
  onClose,
  onResults,
  onReplace,
  initialReplace,
  requestId,
  documentLabel,
  indexing,
  locale = "en",
}: FindBarProps) {
  const zh = locale.startsWith("zh");
  const labels = zh ? CHINESE : LABELS;
  const file = !!documentLabel && !onReplace;
  const [advanced, setAdvanced] = useState(false);
  const [replacing, setReplacing] = useState(Boolean(initialReplace));
  const [replacement, setReplacement] = useState("");
  const [query, setQuery] = useState(initialQuery);
  const [deferredQuery, setDeferredQuery] = useState(initialQuery);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regex, setRegex] = useState(false);
  const [current, setCurrent] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();

  // Debounce the query into the matcher; the field itself stays immediate.
  useEffect(() => {
    const timer = setTimeout(() => {
      setDeferredQuery(query);
      setCurrent(0);
    }, FIND_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  // The bar owns focus on open so typing can start straight away.
  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
    if (initialReplace) setReplacing(true);
  }, [requestId, initialReplace]);

  const options = useMemo<FindOptions>(
    () => ({ caseSensitive, wholeWord, regex }),
    [caseSensitive, wholeWord, regex],
  );

  const request = useMemo(
    () => ({ blocks, query: deferredQuery, options, file }),
    [blocks, deferredQuery, options, file],
  );
  const result = useMatches(request);
  const pending = deferredQuery !== query || result === null;
  const limited =
    file && result?.ok && result.matches.length > FILE_MATCH_LIMIT;
  const matches = useMemo(
    () =>
      result?.ok
        ? limited
          ? result.matches.slice(0, FILE_MATCH_LIMIT)
          : result.matches
        : NO_MATCHES,
    [result, limited],
  );
  const error = !result || result.ok ? null : result.error;
  const count = matches.length;
  const active = Math.min(current, Math.max(0, count - 1));
  useEffect(() => onResults?.(matches, active), [onResults, matches, active]);
  const replace = (all: boolean) => {
    if (!onReplace || pending || !count) return;
    onReplace(all ? matches : [matches[active]], replacement);
  };

  // Keep the cursor in range as the result set shrinks (e.g. query narrows).
  useEffect(() => {
    setCurrent((previous) => {
      if (count === 0 || previous < 0) return 0;
      return previous >= count ? count - 1 : previous;
    });
  }, [count]);

  useEffect(() => {
    onSelect?.(matches[active] ?? null, active);
  }, [onSelect, matches, active]);

  const step = useCallback(
    (direction: 1 | -1) => {
      if (count === 0) return;
      setCurrent((previous) =>
        direction === 1
          ? nextIndex(previous, count)
          : prevIndex(previous, count),
      );
      inputRef.current?.focus();
    },
    [count],
  );

  useEffect(() => {
    const navigate = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.altKey ||
        !(event.metaKey || event.ctrlKey)
      )
        return;
      if (
        event.key.toLowerCase() !== "g" ||
        !inputRef.current
          ?.closest('[role="search"]')
          ?.contains(document.activeElement)
      )
        return;
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    };
    window.addEventListener("keydown", navigate);
    return () => window.removeEventListener("keydown", navigate);
  }, [step]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
      return;
    if (
      file &&
      !event.altKey &&
      (event.metaKey || event.ctrlKey) &&
      event.key.toLowerCase() === "g"
    ) {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      onClose?.();
      return;
    }
    // Only the field owns Enter/Shift+Enter; a button's own activation must win.
    if (
      event.target === inputRef.current &&
      ["Enter", "ArrowDown", "ArrowUp"].includes(event.key)
    ) {
      event.preventDefault();
      if (deferredQuery !== query) {
        setDeferredQuery(query);
        setCurrent(0);
      } else {
        step(event.shiftKey || event.key === "ArrowUp" ? -1 : 1);
      }
    }
  };

  const displayIndex = count === 0 ? 0 : active + 1;

  const hasResult = count > 0;
  const counter = zh
    ? `${displayIndex} / ${count}`
    : `${displayIndex} of ${count}`;
  const hasFilters = caseSensitive || wholeWord || regex;
  const optionsLabel = zh ? "查找选项" : "Find options";
  const replaceLabel = replacing
    ? zh
      ? "隐藏替换"
      : "Hide replace"
    : zh
      ? "显示替换"
      : "Show replace";
  return (
    <div
      role="search"
      aria-label={documentLabel ?? labels.region}
      data-testid="editor-find-bar"
      onKeyDown={handleKeyDown}
      style={{ zIndex: Z.popover }}
      className="page-find surface-raised animate-rise w-[min(92vw,280px)] max-w-full"
    >
      <div className="find-query">
        <div className="find-field">
          <input
            ref={inputRef}
            id={inputId}
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={documentLabel ?? labels.input}
            aria-invalid={error ? true : undefined}
            placeholder={
              onReplace
                ? zh
                  ? "查找或替换..."
                  : "Find or replace..."
                : (documentLabel ?? labels.placeholder)
            }
            autoComplete="off"
            spellCheck={false}
          />
          <button
            type="button"
            className="find-show-options focus-ring u-interactive"
            title={optionsLabel}
            aria-label={optionsLabel}
            aria-controls={inputId + "-options"}
            aria-expanded={advanced}
            data-filtered={hasFilters || undefined}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setAdvanced((open) => !open)}
          >
            <SlidersHorizontal aria-hidden />
          </button>
        </div>
        <span
          className="find-count"
          aria-hidden
          aria-busy={pending || !!indexing}
        >
          {indexing
            ? indexing
            : hasResult
              ? counter + (limited ? "+" : "")
              : query && !error && !pending
                ? zh
                  ? "未找到"
                  : "Not found"
                : null}
        </span>
        <span aria-live="polite" className="sr-only">
          {indexing
            ? indexing
            : zh
              ? `共 ${count} 个匹配项，当前第 ${displayIndex} 个`
              : `${counter} matches`}
        </span>
        <div className="find-navigation" hidden={!hasResult}>
          <ToolButton
            label={labels.previous}
            hint={PREVIOUS_HINT}
            disabled={!hasResult}
            onClick={() => step(-1)}
          >
            <ArrowUp aria-hidden />
          </ToolButton>
          <ToolButton
            label={labels.next}
            hint={NEXT_HINT}
            disabled={!hasResult}
            onClick={() => step(1)}
          >
            <ArrowDown aria-hidden />
          </ToolButton>
        </div>
        {onReplace && (hasResult || replacing) && (
          <button
            type="button"
            className="find-show-replace focus-ring u-interactive"
            aria-label={replaceLabel}
            title={replaceLabel}
            aria-controls={inputId + "-replace"}
            aria-expanded={replacing}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (replacing) inputRef.current?.focus();
              setReplacing((open) => !open);
            }}
          >
            <Repeat2 aria-hidden />
          </button>
        )}
        <ToolButton label={labels.close} onClick={() => onClose?.()}>
          <X aria-hidden />
        </ToolButton>
      </div>
      <div
        className="find-options"
        id={inputId + "-options"}
        hidden={!advanced}
      >
        <div className="find-filters">
          <ToolButton
            label={labels.matchCase}
            pressed={caseSensitive}
            onClick={() => {
              setCaseSensitive((value) => !value);
              setCurrent(0);
            }}
          >
            <CaseSensitive aria-hidden />
            {zh ? "区分大小写" : "Case"}
          </ToolButton>
          <ToolButton
            label={labels.wholeWord}
            pressed={wholeWord}
            onClick={() => {
              setWholeWord((value) => !value);
              setCurrent(0);
            }}
          >
            <WholeWord aria-hidden />
            {zh ? "全字匹配" : "Whole word"}
          </ToolButton>
          <ToolButton
            label={labels.regex}
            pressed={regex}
            onClick={() => {
              setRegex((value) => !value);
              setCurrent(0);
            }}
          >
            <Regex aria-hidden />
            {zh ? "正则表达式" : "Regex"}
          </ToolButton>
        </div>
      </div>
      {error && (
        <span role="alert" className="find-error text-xs text-danger">
          {error}
        </span>
      )}
      {onReplace && (
        <div
          className="find-replace"
          id={inputId + "-replace"}
          hidden={!replacing}
        >
          <input
            autoComplete="off"
            spellCheck={false}
            aria-label={zh ? "替换为" : "Replace with"}
            placeholder={zh ? "替换为..." : "Replace with..."}
            value={replacement}
            onChange={(event) => setReplacement(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.nativeEvent.isComposing ||
                event.nativeEvent.keyCode === 229 ||
                event.key !== "Enter"
              )
                return;
              event.preventDefault();
              replace(false);
            }}
          />
          <div className="find-actions">
            <button
              type="button"
              className="focus-ring u-interactive"
              disabled={!count || pending}
              onClick={() => replace(true)}
            >
              {zh ? "全部替换" : "Replace all"}
            </button>
            <button
              type="button"
              className="focus-ring u-interactive"
              disabled={!count || pending}
              onClick={() => replace(false)}
            >
              {zh ? "替换" : "Replace"}
              <CornerDownLeft aria-hidden />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
