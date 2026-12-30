"use client";
import { useState, useEffect, useRef, type FormEvent } from "react";
import {
  ArrowUp,
  ArrowUpRight,
  ChevronDown,
  LoaderCircle,
  Square,
} from "lucide-react";
import { shelfModels, type ShelfAnswer, type ShelfModel } from "@/lib/shelf";

export function AskShelf({
  api,
  read,
  zh,
}: {
  api: (action: unknown, signal?: AbortSignal) => Promise<ShelfAnswer>;
  read: (id: string) => void;
  zh: boolean;
}) {
  const l = (a: string, b: string) => (zh ? a : b);
  const [model, choose] = useState<ShelfModel>(shelfModels[0]);
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<ShelfAnswer | null>(null);
  const [error, warn] = useState("");
  const [busy, setBusy] = useState(false);
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  function cancel() {
    current.current?.abort();
    current.current = null;
    setBusy(false);
  }
  async function ask(event: FormEvent) {
    event.preventDefault();
    if (!question.trim() || current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setBusy(true);
    setResult(null);
    warn("");
    try {
      const data = await api(
        { kind: "ask", question: question.trim(), model },
        controller.signal,
      );
      if (!controller.signal.aborted) setResult(data);
    } catch (e) {
      if (!controller.signal.aborted) warn((e as Error).message);
    } finally {
      if (current.current === controller) {
        current.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <div className="shelf-ask">
      <form onSubmit={ask}>
        <textarea
          rows={2}
          maxLength={500}
          autoFocus
          value={question}
          readOnly={busy}
          aria-label={l("向收藏库提问", "Ask your library")}
          placeholder={l(
            "之前收藏的文章里，有哪些方法能让我记住读过的内容？",
            "Which saved articles explain how to remember what I read?",
          )}
          onChange={(e) => {
            setQuestion(e.target.value);
            setResult(null);
            warn("");
          }}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              e.keyCode !== 229
            ) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div className="shelf-line">
          <label>
            <select
              aria-label={l("搜索模型", "Search model")}
              disabled={busy}
              value={model}
              onChange={(e) => {
                choose(e.target.value as ShelfModel);
                setResult(null);
                warn("");
              }}
            >
              <option value={shelfModels[0]}>6.2 Sol · Light</option>
              <option value={shelfModels[1]}>6.3 Astra · Light</option>
            </select>
            <ChevronDown />
          </label>
          {busy ? (
            <button key="stop" type="button" onClick={cancel}>
              <Square />
              {l("停止", "Stop")}
            </button>
          ) : (
            <button
              key="ask"
              type="submit"
              className="shelf-primary"
              disabled={!question.trim()}
            >
              <ArrowUp />
              {l("提问", "Ask")}
            </button>
          )}
        </div>
      </form>
      <div aria-live="polite">
        {busy ? (
          <p className="shelf-line">
            <LoaderCircle className="animate-spin" />
            {l(
              "正在查找收藏，核对原文…",
              "Finding sources and checking passages…",
            )}
          </p>
        ) : error ? (
          <p role="alert">{error}</p>
        ) : !result ? (
          <p>
            {l(
              "仅搜索当前收藏库。提问时，所选模型会读取候选资料的简介或短摘录，以及命中页面的原文片段。",
              "Only this library is searched. The selected model reads candidate summaries or short extracts and passages from matched pages.",
            )}
          </p>
        ) : !result.total ? (
          <p>
            {l(
              "收藏库还是空的。添加一些资料后再来提问。",
              "Add a page to your library before asking.",
            )}
          </p>
        ) : !result.sources.length ? (
          <p>
            {l(
              "没有找到相关收藏。试试补充一个细节，比如作者或例子。",
              "No matching pages. Try adding a detail like the author or an example.",
            )}
          </p>
        ) : (
          <>
            {result.answer ? (
              <div className="shelf-answer">
                {result.answer.split(/(\[\d+\])/g).map((part, i) => {
                  const source =
                    result.sources[Number(part.match(/^\[(\d+)\]$/)?.[1]) - 1];
                  return source ? (
                    <button
                      key={i}
                      title={source.title}
                      onClick={() => read(source.id)}
                    >
                      {part}
                    </button>
                  ) : (
                    part
                  );
                })}
              </div>
            ) : (
              <p>
                {l(
                  "找到了相关收藏，原文片段不足以直接回答。",
                  "Found related pages, but not enough evidence for a direct answer.",
                )}
              </p>
            )}
            <h3>
              {l("相关收藏", "Sources")} · {result.sources.length}
            </h3>
            {result.sources.map(({ id, title, excerpt }, i) => (
              <button
                key={id}
                className="shelf-source"
                onClick={() => read(id)}
              >
                <span>[{i + 1}]</span>
                <strong>{title}</strong>
                <ArrowUpRight />
                {excerpt && <small>{excerpt}</small>}
              </button>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
