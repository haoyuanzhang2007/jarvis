import { deferEquation } from "../long-equations";
import { registerTypesetting } from "../equation-window";
import { NodeView, type NodeViewRendererProps } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import {
  renderLayout,
  type EquationNodeKind,
} from "@/components/equation-surface";

type Open = (node: PMNode, pos: number, owner?: HTMLElement) => void;

// The usual equation has no state of its own. Keep the exact selectable
// Tiptap atom, DOM wrappers and accessible math subtree without registering a
// portal, selection subscription and component tree for each static formula.
// Inherit Tiptap's drag, clipboard, mutation and selection behaviour.
class TypesetView extends NodeView<null> {
  private readonly host: HTMLElement;
  private readonly forget?: () => void;
  private readonly control: HTMLElement;

  constructor(
    props: NodeViewRendererProps,
    kind: EquationNodeKind,
    source: string,
    layout: ReturnType<typeof renderLayout>,
    open?: Open,
  ) {
    super(null, props);
    const tag = kind === "inline" ? "span" : "div";
    const doc = props.view.dom.ownerDocument;
    this.host = doc.createElement(tag);
    this.host.className = "react-renderer node-" + this.node.type.name;
    this.host.contentEditable = "false";
    const wrapper = doc.createElement(tag);
    wrapper.className =
      "tiptap-mathematics-render latent-math-node-view latent-math-" +
      kind +
      "-view";
    wrapper.dataset.type = kind + "-math";
    wrapper.dataset.latex = source;
    wrapper.dataset.nodeViewWrapper = "";
    wrapper.contentEditable = "false";
    wrapper.style.whiteSpace = "normal";

    const control: HTMLElement = doc.createElement(tag);
    this.control = control;
    control.className = "latent-math-node latent-math-" + kind;
    control.dataset.equationKind = kind;
    control.dataset.equationState = "ready";
    control.dataset.equationEngine = "katex";
    control.dataset.latex = source;
    control.setAttribute("role", "math");
    control.setAttribute("aria-label", source.slice(0, 460));
    control.tabIndex = 0;
    const render = doc.createElement("span");
    render.className = "latent-math-render";
    // Only renderLayout's successful, escaped KaTeX result reaches this sink.
    this.forget = deferEquation(props.editor, render, layout, kind);
    if (!this.forget) {
      render.innerHTML = layout.html;
      if (kind === "inline") registerTypesetting(render, layout);
    }
    control.appendChild(render);
    wrapper.appendChild(control);
    this.host.appendChild(wrapper);

    const edit = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      const pos = this.getPos();
      if (typeof pos === "number" && !this.editor.isDestroyed)
        open?.(this.node, pos, this.editor.view.dom);
    };
    control.addEventListener(
      "pointerdown",
      (event) => {
        if (
          event.button === 0 &&
          !(
            event.target instanceof Element &&
            event.target.closest(
              "button,a,input,.latent-pdf-shell,.media-shade",
            )
          )
        )
          edit(event);
      },
      true,
    );
    control.addEventListener("keydown", (event) => {
      if (
        event.target === control &&
        !event.isComposing &&
        (event.key === "Enter" || event.key === " ")
      )
        edit(event);
    });
  }

  destroy() {
    this.forget?.();
  }

  get dom() {
    return this.host;
  }
  selectNode() {
    this.host.classList.add("ProseMirror-selectednode");
    this.control.classList.add("is-selected");
  }
  deselectNode() {
    this.host.classList.remove("ProseMirror-selectednode");
    this.control.classList.remove("is-selected");
  }

  // Let PM replace the view on source changes. The new node could require
  // the native compiler, an error surface or an empty-state prompt.
  update(next: PMNode) {
    if (
      next.type !== this.node.type ||
      next.attrs.latex !== this.node.attrs.latex
    )
      return false;
    this.node = next;
    return true;
  }
}

export function typesetView(
  props: NodeViewRendererProps,
  kind: EquationNodeKind,
  locale?: string,
  open?: Open,
) {
  const source = props.node.attrs.latex;
  if (typeof source !== "string" || !source || source.length > 2048) return;
  const layout = renderLayout(source, kind, locale?.startsWith("zh"));
  if (layout.native || layout.empty || layout.error || !layout.html) return;
  return new TypesetView(props, kind, source, layout, open);
}
