"use client";

import { BlockMath, InlineMath, type MathematicsOptions } from "@tiptap/extension-mathematics";
import { Extension } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import type { Node as PMNode } from "@tiptap/pm/model";
import { typesetView } from "./typeset-view";
import { cn } from "@/lib/utils";
import { EquationNodeSurface, type EquationNodeKind } from "@/components/equation-surface";
export { EquationNodeSurface, type EquationNodeKind, type EquationNodeSurfaceProps } from "@/components/equation-surface";

type EquationNodeViewProps = NodeViewProps & {
  kind: EquationNodeKind;
  locale?: string;
  onClick?: (node: PMNode, pos: number, owner?:HTMLElement) => void;
};

function EquationNodeView({ editor, node, selected, getPos, kind, locale, onClick }: EquationNodeViewProps) {
  const latex = typeof node.attrs.latex === "string" ? node.attrs.latex : "";
  const edit = () => {
    const pos = getPos();
    if (typeof pos === "number" && onClick && !editor.isDestroyed) onClick(node, pos,editor.view.dom);
  };

  return (
    <NodeViewWrapper
      as={kind === "inline" ? "span" : "div"}
      className={cn(
        "tiptap-mathematics-render latent-math-node-view",
        kind === "block" ? "latent-math-block-view" : "latent-math-inline-view",
      )}
      data-type={kind === "block" ? "block-math" : "inline-math"}
      data-latex={latex}
      contentEditable={false}
    >
      <EquationNodeSurface
        kind={kind}
        latex={latex}
        selected={selected}
        locale={locale}
        onEdit={edit}
      />
    </NodeViewWrapper>
  );
}

const InlineMathNode = InlineMath.extend<NonNullable<MathematicsOptions["inlineOptions"]> & { locale?: string; direct?: boolean }>({
  addNodeView() {
    const { onClick, locale, direct } = this.options;
    const react = ReactNodeViewRenderer((props: NodeViewProps) => (
      <EquationNodeView {...props} locale={locale} kind="inline" onClick={onClick} />
    ));
    if (!direct) return react;
    return props => typesetView(props, "inline", locale, onClick) ?? react(props);
  },
});

const BlockMathNode = BlockMath.extend<NonNullable<MathematicsOptions["blockOptions"]> & { locale?: string; direct?: boolean }>({
  addNodeView() {
    const { onClick, locale, direct } = this.options;
    const react = ReactNodeViewRenderer((props: NodeViewProps) => (
      <EquationNodeView {...props} locale={locale} kind="block" onClick={onClick} />
    ));
    if (!direct) return react;
    return props => typesetView(props, "block", locale, onClick) ?? react(props);
  },
});

/**
 * Drop-in replacement for `Mathematics` from `@tiptap/extension-mathematics`.
 * The same `insertInlineMath`/`insertBlockMath`/`update*` commands are
 * registered by the underlying nodes; only the node views change.
 */
export const Mathematics = Extension.create<MathematicsOptions & { locale?: string; direct?: boolean }>({
  name: "mathematics",

  addOptions() {
    return {
      inlineOptions: undefined,
      blockOptions: undefined,
      katexOptions: undefined,
    };
  },

  addExtensions() {
    return [
      InlineMathNode.configure({ locale: this.options.locale, direct: this.options.direct, ...this.options.inlineOptions }),
      BlockMathNode.configure({ locale: this.options.locale, direct: this.options.direct, ...this.options.blockOptions }),
    ];
  },
});
