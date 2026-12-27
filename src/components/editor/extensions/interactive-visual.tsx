"use client";
import dynamic from "next/dynamic";
import { defaultBlockIdFactory } from "./block-ids";
import { HtmlCreator, openInsertedHTML } from "../html-creator";
import { Node } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { VisualBlock } from "@/components/visuals/visual-block";
import {
  VISUAL,
  makeVisual,
  visualText,
  parseVisual,
  visualMarkdown,
  type VisualKind,
  type VisualSpec,
} from "@/lib/visuals/spec";

const CustomData=dynamic(()=>import("@/components/visuals/custom-data").then(m=>m.CustomData),{ssr:false});

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    interactiveVisual: {
      insertVisual: (kind: VisualKind, source?: string, surface?:"block"|"page") => ReturnType;
    };
  }
}

function EditorVisual({
  node,
  editor,
  updateAttributes,
  getPos,
  locale,
}: NodeViewProps & { locale: string }) {
  const spec = parseVisual(node.attrs);
  const surface = node.attrs.surface==="block" || node.attrs.surface==="page" ? node.attrs.surface as "block"|"page" : undefined;
  const linked=surface && spec?.kind==="html" && spec.source.trim();
  const Visual=linked?CustomData:VisualBlock;
  function update(next: VisualSpec, stateOnly = false) {
    if (editor.isDestroyed || !editor.isEditable) return;
    const position = getPos();
    if (typeof position !== "number") return;
    const { state, view } = editor;
    const before = state.doc.nodeAt(position);
    if (
      !before ||
      before.type.name !== VISUAL ||
      before.attrs.source !== node.attrs.source
    )
      return;
    // A slider changes an attribute only. Replacing the whole atom moves
    // a NodeSelection onto the following block and can scroll the canvas.
    const tr = stateOnly
      ? state.tr.setNodeAttribute(position, "state", next.state)
      : state.tr.setNodeMarkup(position, undefined, {
          ...before.attrs,
          ...next,
        });
    if (stateOnly) tr.setMeta("addToHistory", false);
    view.dispatch(tr);
  }
  return (
    <NodeViewWrapper
      contentEditable={false}
      draggable={false}
      className="visual-wrapper"
      data-custom-surface={surface}
      onDragStartCapture={(event: React.DragEvent) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {spec ? (
        <Visual
          binding={linked?node.attrs.binding:null}
          bind={linked&&editor.isEditable ? value=>{if(!editor.isDestroyed && typeof getPos()==="number")updateAttributes({binding:value});}:undefined}
          key={spec.kind + ":" + spec.source}
          spec={spec}
          locale={locale}
          origin="page"
          owner={editor}
          startHTML={(paste, apply) => (
            <HtmlCreator
              editor={editor}
              locale={locale}
              id={node.attrs.id}
              getPos={getPos}
              surface={surface}
              paste={paste}
              apply={apply}
            />
          )}
          update={editor.isEditable ? update : undefined}
        />
      ) : (
        <div className="visual-empty">
          {locale.startsWith("zh")
            ? "无法读取此图示。"
            : "This visual could not be read."}
        </div>
      )}
    </NodeViewWrapper>
  );
}

export const InteractiveVisual = Node.create<{ locale: string }>({
  name: VISUAL,
  group: "block",
  atom: true,
  // Reordering belongs to the editor's independent six-dot DragHandle.
  // A draggable ancestor captures WebKit's native input[type=range] drag.
  draggable: false,
  isolating: true,
  addOptions() {
    return { locale: "en" };
  },
  addAttributes() {
    return Object.fromEntries(
      Object.entries({ id: null, surface:null, binding:null, ...makeVisual("openui") }).map(
        ([key, value]) => [key, { default: value, rendered: false }],
      ),
    );
  },
  // Store the portable, escaped fence in clipboard HTML. No live DOM,
  // event handler, external script or iframe is serialized to the clipboard.
  parseHTML() {
    return [
      {
        tag: "section[data-latent-visual]",
        getAttrs: (el) => {
          try {
            return (
              parseVisual(
                JSON.parse(el.getAttribute("data-latent-visual") || ""),
              ) ?? false
            );
          } catch {
            return false;
          }
        },
      },
    ];
  },
  renderHTML({ node }) {
    const spec = parseVisual(node.attrs);
    return [
      "section",
      { "data-latent-visual": JSON.stringify(spec) },
      ["pre", visualMarkdown(spec)],
    ];
  },
  renderText({ node }) {
    return visualText(node.attrs);
  },
  addCommands() {
    return {
      insertVisual:
        (kind, source = "", surface) =>
        ({ commands, editor, dispatch }) => {
          const attrs = makeVisual(kind, source);
          if (kind !== "html" || source.trim() || !dispatch)
            return commands.insertContent({ type: VISUAL, attrs });
          const id = defaultBlockIdFactory();
          const inserted = commands.insertContent({
            type: VISUAL,
            attrs: { ...attrs, id, surface:surface??null },
          });
          if (inserted) openInsertedHTML(editor, id);
          return inserted;
        },
    };
  },
  addNodeView() {
    const locale = this.options.locale;
    return ReactNodeViewRenderer(
      (props) => <EditorVisual {...props} locale={locale} />,
      {
        // A drop that originated on a separate block handle can land here.
        // A native drag initiated inside the atom can never start a block move.
        stopEvent: ({ event }) => {
          if (event.type === "dragstart") {
            event.preventDefault();
            return true;
          }
          if (event.type.startsWith("drag") || event.type === "drop")
            return (
              event.target instanceof Element &&
              !!event.target.closest(".html-placeholder") &&
              !!(event as DragEvent).dataTransfer?.types.includes("Files")
            );
          return true;
        },
      },
    );
  },
});
