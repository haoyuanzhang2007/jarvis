"use client";

import { memo, useMemo } from "react";
import { cn } from "@/lib/utils";
import { createEquationCache, equationLayout } from "@/lib/equation-layout";
import { validateLatex } from "@/lib/math-render";
import { LatexOutput } from "./latex-output";

// No document contents are retained in a server process or written to disk.
export const renderLayout = typeof window === "undefined" ? equationLayout : createEquationCache();

export type EquationNodeKind = "inline" | "block";
export type EquationNodeSurfaceProps = {
  kind: EquationNodeKind;
  latex: string;
  selected?: boolean;
  onEdit?: () => void;
  className?: string;
  locale?: string;
  compact?: boolean;
};

export const EquationNodeSurface = memo(function EquationNodeSurface({
  kind,
  latex,
  selected = false,
  onEdit,
  className,
  locale,
  compact,
}: EquationNodeSurfaceProps) {
  const Root = kind === "block" ? "div" : "span";
  const zh = locale?.startsWith("zh") ?? false;
  const rendered = useMemo(
    () => renderLayout(latex, kind, zh),
    [latex, kind, zh],
  );
  const problem =
    rendered.error && !rendered.native
      ? (validateLatex(latex)[0]?.message ?? rendered.error)
      : rendered.error;
  const documentControl = (target: EventTarget) =>
    target instanceof Element &&
    !!target.closest("button,a,input,.latent-pdf-shell,.media-shade");
  return (
    <Root
      className={cn(
        "latent-math-node",
        kind === "block" ? "latent-math-block" : "latent-math-inline",
        selected && "is-selected",
        className,
      )}
      data-equation-kind={kind}
      data-equation-state={
        problem ? "error" : rendered.empty ? "empty" : "ready"
      }
      data-equation-engine={
        rendered.native ? "latex" : rendered.html ? "katex" : undefined
      }
      data-math-error={problem || undefined}
      data-latex={latex}
      role={rendered.native && kind === "block" ? "group" : "math"}
      aria-label={latex.slice(0, 460) || (zh ? "空白公式" : "Empty equation")}
      tabIndex={onEdit ? 0 : undefined}
      onPointerDownCapture={
        onEdit
          ? (event) => {
              if (event.button !== 0 || documentControl(event.target)) return;
              event.preventDefault();
              event.stopPropagation();
              onEdit();
            }
          : undefined
      }
      onKeyDown={
        onEdit
          ? (event) => {
              if (
                event.target !== event.currentTarget ||
                event.nativeEvent.isComposing ||
                (event.key !== "Enter" && event.key !== " ")
              )
                return;
              event.preventDefault();
              event.stopPropagation();
              onEdit();
            }
          : undefined
      }
    >
      {problem ? (
        <>
          <span className="latent-math-source">{latex || "…"}</span>
          <span role="alert" className="latent-math-error" title={problem}>
            {problem}
          </span>
        </>
      ) : rendered.empty ? (
        <span className="latent-math-empty">
          {zh ? "添加 TeX 公式" : "Empty equation"}
        </span>
      ) : rendered.native ? (
        <LatexOutput
          source={latex}
          kind={kind}
          locale={locale}
          onEdit={onEdit}
          compact={compact}
        />
      ) : (
        <span
          className="latent-math-render"
          dangerouslySetInnerHTML={{ __html: rendered.html }}
        />
      )}
    </Root>
  );
});
