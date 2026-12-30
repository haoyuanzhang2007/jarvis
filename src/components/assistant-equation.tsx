"use client";

import { memo, useMemo, useState } from "react";
import { FileInput } from "lucide-react";
import { toast } from "sonner";
import { renderEquation } from "@/lib/math-tex";
import { equationLayout } from "@/lib/equation-layout";
import { fullDocument } from "@/lib/full-latex";
import { LatexOutput } from "./latex-output";

// Streamed text may be incomplete. Keep the original delimiters on failure
// and never launch native document rendering for progress messages.
export function ProgressEquation({ latex, fallback }: { latex: string; fallback: string }) {
  const { html } = renderEquation(latex, { displayMode: false });
  return html ? (
    <span className="ai-step-math" dangerouslySetInnerHTML={{ __html: html }} />
  ) : fallback;
}

function InsertEquation({
  pageId,
  latex,
  zh,
}: {
  pageId: string;
  latex: string;
  zh: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const label = zh ? "插入当前页面" : "Insert into page";
  async function insert() {
    if (busy) return;
    setBusy(true);
    try {
      const { insertIntoPage, focusInsertion, insertionMessage } =
        await import("@/lib/visuals/insert");
      // Use one editor transaction, including an editable line after the
      // atomic block. Never replace the user's selection or paste PDF bytes.
      const status = await insertIntoPage(pageId, [
        { type: "blockMath", attrs: { latex } },
        { type: "paragraph" },
      ]);
      if (status === "saved" || status === "draft") focusInsertion(pageId);
      toast.message(insertionMessage(status, zh));
    } catch {
      toast.error(
        zh
          ? "无法插入该公式，请重试。"
          : "Couldn’t insert the equation. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className="answer-insert-equation focus-ring"
      disabled={busy}
      onClick={() => void insert()}
    >
      <FileInput aria-hidden />
    </button>
  );
}

export const AssistantEquation = memo(function AssistantEquation({
  latex,
  display,
  documentBlock = false,
  locale,
  pageId,
}: {
  latex: string;
  display: boolean;
  documentBlock?: boolean;
  locale?: string;
  pageId?: string | null;
}) {
  const kind = display ? "block" : "inline";
  const equation = useMemo(() => equationLayout(latex, kind), [latex, kind]);
  if (equation.error || equation.empty)
    return <code className="notion-inline-code">{latex}</code>;
  const insert =
    documentBlock && pageId ? (
      <InsertEquation
        pageId={pageId}
        latex={latex}
        zh={!!locale?.startsWith("zh")}
      />
    ) : null;
  const article = documentBlock && fullDocument(latex);
  const output = equation.native ? (
    <LatexOutput
      kind={kind}
      source={latex}
      locale={locale}
      compact={!documentBlock}
      action={article ? insert : null}
    />
  ) : (
    <span
      className={
        display ? "answer-equation display-equation" : "answer-equation"
      }
      role="math"
      aria-label={latex}
      dangerouslySetInnerHTML={{ __html: equation.html }}
    />
  );
  if (article || !insert) return output;
  return (
    <div className="answer-equation-block">
      {output}
      {insert}
    </div>
  );
});
