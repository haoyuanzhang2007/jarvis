"use client";

import { isCompositionKey } from "./use-composed-input";

import { shortcutText, useIsMac } from "@/lib/use-is-mac";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  CornerDownLeft,
  Download,
  FolderOpen,
  Maximize2,
  Minimize2,
  Radical,
  Sigma,
  X,
} from "lucide-react";
import { previewSpace,reserveEquationSpace } from "./equation-space";
import type { Editor } from "@tiptap/react";
import { Z } from "@/lib/design-tokens";
import {
  fullDocument,
  MAX_TEX_SOURCE,
  toggleXeLaTeX,
  XETEX_DIRECTIVE,
} from "@/lib/full-latex";
import { downloadLatex } from "@/lib/latex-download";
import { toast } from "sonner";
import { t } from "@/lib/i18n";
import type { EquationDraft } from "@/lib/equation-editing";
import { LatexOutput } from "../latex-output";
import type { EquationDialogSurfaceProps } from "./equation-editor";

function anchorFor(editor: Editor, draft: EquationDraft) {
  if (editor.isDestroyed) return;
  const { view, state } = editor;
  const reserved=view.dom.querySelector("[data-equation-space]");
  if(reserved)return reserved.getBoundingClientRect();
  const pos = draft.pos ?? draft.range?.from ?? state.selection.from;
  if (pos < 0 || pos > state.doc.content.size) return;
  const node =
    draft.pos !== null || (draft.kind === "block" && draft.range)
      ? view.nodeDOM(pos)
      : null;
  if (node instanceof HTMLElement) {
    return (
      node.querySelector(".latent-math-node") ?? node
    ).getBoundingClientRect();
  }
  const caret = view.coordsAtPos(pos);
  const column = view.dom.getBoundingClientRect();
  return {
    left: draft.kind === "block" ? column.left : caret.left,
    top: caret.top,
    width:
      draft.kind === "block"
        ? column.width
        : Math.max(20, caret.right - caret.left),
    height: Math.max(20, caret.bottom - caret.top),
  };
}

function useAnchor(
  host: RefObject<HTMLDivElement | null>,
  editor: Editor,
  draft: EquationDraft,
  large: boolean,
) {
  const request = useRef(draft);
  useLayoutEffect(() => {
    request.current = draft;
  }, [draft]);
  useLayoutEffect(() => {
    const box = host.current;
    if (!box || large) return;
    if(editor.isDestroyed)return;
    const view=editor.view;
    const doc=editor.state.doc;
    const preview=box.querySelector<HTMLElement>(".tex-compact-preview");
    const place = () => {
      const anchor = anchorFor(editor, request.current);
      if (!anchor) return;
      const width = Math.max(
        0,
        Math.min(innerWidth - 24, request.current.kind==="inline"?400:Math.max(400, anchor.width)),
      );
      const x = Math.max(12, Math.min(anchor.left, innerWidth - width - 12));
      box.style.width = width + "px";
      box.style.left = x + "px";
      const offset=request.current.kind==="inline" && request.current.pos===null?109:0;
      box.style.setProperty("--tex-source-offset", Math.min(offset,Math.max(0,innerWidth-x-412))+"px");
      box.style.setProperty("--tex-column", Math.min(innerWidth-24,view.dom.getBoundingClientRect().width)+"px");
      const y = Math.max(
        12,
        Math.min(anchor.top, innerHeight - box.offsetHeight - 12),
      );
      box.style.top = y + "px";
      box.style.setProperty(
        "--tex-offset",
        Math.max(0, anchor.left - x) + "px",
      );
    };
    place();
    const reserve=()=>{
      if(!preview||editor.isDestroyed||view.state.doc!==doc||!box.isConnected)return;
      reserveEquationSpace(view,previewSpace(view.state,request.current,preview.offsetWidth,preview.offsetHeight));
      place();
    };
    // A decoration gives inline content room to wrap and pushes the following
    // paragraph down for block math. Defer the dispatch beyond React's commit.
    queueMicrotask(reserve);
    const observer = new ResizeObserver(reserve);
    observer.observe(box);
    if(preview)observer.observe(preview);
    if (!editor.isDestroyed) observer.observe(editor.view.dom);
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      queueMicrotask(()=>reserveEquationSpace(view,null));
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
      box.style.removeProperty("top");
      box.style.removeProperty("left");
      box.style.removeProperty("width");
    };
  }, [host, editor, large]);
}

/** The textarea stays a real IME/undo target. This optional mirror is only
 * paint, with the same monospace advances, line breaks and scroll offset. */
function syntax(latex: string) {
  return latex.split(/(\\(?:[a-zA-Z@]+|.)|[{}])/g).map((token, i) =>
    i % 2 === 0 ? (
      token
    ) : (
      <span
        key={i}
        className={token.startsWith("\\") ? "tex-control" : "tex-brace"}
      >
        {token}
      </span>
    ),
  );
}

type Props = EquationDialogSurfaceProps & {
  editor: Editor;
  draft: EquationDraft;
  native: boolean;
  pending: boolean;
  onReady: (source: string) => void;
  onSymbols: () => void;
};

export function EquationPopover(props: Props) {
  const {
    editor,
    draft,
    native,
    pending,
    latex,
    kind,
    locale,
    inputRef,
    preview,
    error,
    errorId,
    onCommit,
    onClose,
    onKeyDown,
    onBlur,
    onLatexChange,
    onSymbols,
    onReady,
  } = props;
  const appleKeys = useIsMac();
  const zh = locale.startsWith("zh");
  const [expanded, expand] = useState(() => fullDocument(draft.original));
  const article = fullDocument(latex);
  const forced = latex.startsWith(XETEX_DIRECTIVE + "\n");
  const switchEngine = () => {
    const next = toggleXeLaTeX(latex);
    const delta = next.length - latex.length;
    const start = Math.max(0, (inputRef.current?.selectionStart ?? 0) + delta);
    const end = Math.max(start, (inputRef.current?.selectionEnd ?? 0) + delta);
    onLatexChange(next);
    requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
      inputRef.current?.setSelectionRange(start, end);
    });
  };
  const file = useRef<HTMLInputElement>(null);
  const loadSource = async (item: File) => {
    try {
      if (!/\.(?:tex|ltx)$/i.test(item.name) || item.size > MAX_TEX_SOURCE * 4)
        throw new Error();
      const source = new TextDecoder("utf-8", { fatal: true })
        .decode(await item.arrayBuffer())
        .replace(/\r\n?/g, "\n");
      if (
        !source.trim() ||
        source.length > MAX_TEX_SOURCE ||
        source.includes("\0")
      )
        throw new Error();
      if (!file.current) return;
      expand(true);
      onLatexChange(source);
      window.requestAnimationFrame(() => {
        const input = inputRef.current;
        if (!input) return;
        input.focus({ preventScroll: true });
        input.setSelectionRange(0, 0);
        input.scrollTop = 0;
      });
    } catch {
      toast.error(
        zh
          ? "请选择 UTF-8 编码的 .tex 文件，最多 131,072 个字符。"
          : "Choose a UTF-8 .tex file with at most 131,072 characters.",
      );
    }
  };
  const large = expanded || article;
  const box = useRef<HTMLDivElement>(null);
  const mirror = useRef<HTMLPreElement>(null);
  const highlight = latex.length > 0 && latex.length < 3000;
  const disabled = !!error || pending || (large&&!latex.trim());
  useAnchor(box, editor, draft, large);
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    if (large) input.style.removeProperty("height");
    else {
      input.style.height = "0px";
      input.style.height =
        Math.min(210, Math.max(24, input.scrollHeight)) + "px";
    }
    if (mirror.current) mirror.current.scrollTop = input.scrollTop;
  }, [inputRef, latex, large]);
  const expandTitle = large
    ? zh
      ? "收起"
      : "Collapse"
    : zh
      ? "展开编辑"
      : "Expand editor";
  return (
    <div
      className="tex-layer"
      data-large={large || undefined}
      style={{ zIndex: Z.modal }}
      onMouseDown={(e) => {
        if(e.currentTarget!==e.target)return;
        e.preventDefault();
        if(large || !latex.trim())onClose();
        else if(!disabled)onCommit();
        else inputRef.current?.focus({preventScroll:true});
      }}
    >
      <div
        ref={box}
        className="tex-popover"
        role="dialog"
        aria-modal="true"
        aria-label={t(locale, "equationTitle")}
        data-equation-kind={kind}
        data-state="open"
        data-native={native || undefined}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
      >
        <div
          className="tex-compact-preview"
          data-testid="equation-live-preview"
          dir="ltr"
          data-kind={kind}
          data-empty={!latex.trim() || undefined}
        >
          {error ? (
            <span className="tex-invalid" id={errorId} role="alert">
              {error}
            </span>
          ) : native ? (
            <LatexOutput
              kind={kind}
              source={latex}
              editing
              locale={locale}
              onReady={onReady}
            />
          ) : preview ? (
            <span dangerouslySetInnerHTML={{ __html: preview }} />
          ) : kind==="inline" ? (
            <><Radical size={17} aria-hidden/>{zh?"新公式":"New equation"}</>
          ) : (
            <>
              <span aria-hidden className="tex-logo">
                T<sub>E</sub>X
              </span>
              {zh ? "添加 TeX 公式" : "Add a TeX equation"}
            </>
          )}
        </div>
        <div className="tex-input-side">
          {large && (
            <div className="tex-editor-heading">
              <span>{native ? "LaTeX · XeTeX" : "LaTeX"}</span>
              <div>
                {kind === "block" && (
                  <>
                    <input
                      ref={file}
                      type="file"
                      accept=".tex,.ltx"
                      hidden
                      onChange={(event) => {
                        const item = event.target.files?.[0];
                        event.target.value = "";
                        if (item) void loadSource(item);
                      }}
                    />
                    <button
                      className="focus-ring"
                      type="button"
                      aria-label={zh ? "打开 .tex 文件" : "Open .tex file"}
                      title={zh ? "打开 .tex 文件" : "Open .tex file"}
                      onClick={() => file.current?.click()}
                    >
                      <FolderOpen />
                      {zh ? "打开" : "Open"}
                    </button>
                  </>
                )}
                <button
                  className="focus-ring"
                  type="button"
                  disabled={!latex.trim() || latex.length > MAX_TEX_SOURCE}
                  aria-label={zh ? "下载 .tex 源码" : "Download .tex source"}
                  title={zh ? "下载 .tex 源码" : "Download .tex source"}
                  onClick={() => void downloadLatex(latex, kind, zh)}
                >
                  <Download />
                  .tex
                </button>
                <button
                  className="focus-ring"
                  type="button"
                  aria-label={t(locale, "cancel")}
                  onClick={onClose}
                >
                  <X />
                </button>
              </div>
            </div>
          )}
          <div className="tex-input-wrap">
            {highlight && (
              <pre ref={mirror} aria-hidden="true">
                {syntax(latex)}
                {"\n"}
              </pre>
            )}
            <textarea
              ref={inputRef}
              rows={1}
              value={latex}
              dir="ltr"
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="none"
              aria-label={t(locale, "latexSourceAria")}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              data-highlight={highlight || undefined}
              placeholder={
                kind === "inline"
                  ? "E = mc^2"
                  : String.raw`|x| = \begin{cases}
  x, &\quad x \geq 0 \\
 -x, &\quad x < 0
\end{cases}`
              }
              onChange={(event) => onLatexChange(event.target.value)}
              onScroll={(event) => {
                if (mirror.current)
                  mirror.current.scrollTop = event.currentTarget.scrollTop;
              }}
              onKeyDown={(event) => {
                if (
                  event.key !== "Enter" ||
                  isCompositionKey(event.nativeEvent) ||
                  event.shiftKey
                )
                  return;
                if (large && !event.metaKey && !event.ctrlKey) return;
                event.preventDefault();
                if (!disabled) onCommit();
              }}
            />
          </div>
          <div className="tex-controls">
            <button
              className="tex-apply focus-ring"
              type="button"
              disabled={disabled}
              onClick={onCommit}
              aria-label={t(locale, "apply")}
              title={large ? "⌘ / Ctrl + ↵" : "↵"}
            >
              {zh ? "完成" : "Done"} <CornerDownLeft />
            </button>
            <div className="tex-tools">
              {!article && (
                <button
                  type="button"
                  className="focus-ring"
                  onClick={() => expand(!expanded)}
                  title={expandTitle}
                  aria-label={expandTitle}
                >
                  {expanded ? <Minimize2 /> : <Maximize2 />}
                </button>
              )}
              {!native && (
                <button
                  type="button"
                  className="focus-ring"
                  title={zh ? "数学符号" : "Math symbols"}
                  aria-label={zh ? "数学符号" : "Math symbols"}
                  onClick={onSymbols}
                >
                  <Sigma />
                </button>
              )}
              {large && kind === "block" && !article && (forced || !native) && (
                <button
                  type="button"
                  className="focus-ring tex-engine"
                  aria-pressed={forced}
                  aria-label={zh ? "使用 XeLaTeX 排版" : "Use XeLaTeX"}
                  title={
                    forced
                      ? zh
                        ? "恢复自动排版"
                        : "Use automatic typesetting"
                      : zh
                        ? "使用本机 XeLaTeX 排版"
                        : "Typeset locally with XeLaTeX"
                  }
                  disabled={
                    !forced &&
                    (!latex.trim() ||
                      latex.length + XETEX_DIRECTIVE.length + 1 >
                        MAX_TEX_SOURCE)
                  }
                  onClick={switchEngine}
                >
                  XeLaTeX
                </button>
              )}
              {large && (
                <span>{shortcutText(zh ? "⌘ + 回车保存" : "⌘ + Enter to apply",appleKeys)}</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
