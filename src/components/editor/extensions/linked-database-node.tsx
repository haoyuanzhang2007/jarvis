"use client";

import { insertFieldBlock } from "../inserted-field";

import { mergeAttributes, Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { Loader2 } from "lucide-react";
import { lazyClient } from "@/components/ui/lazy-client";

// A page needs the schema and commands immediately. The old linked view
// and a native inline database have independent renderers and data paths.
const LinkedDatabaseView = lazyClient(
  () => import("./linked-database").then(mod => mod.LinkedDatabaseView),
  () => <NodeViewWrapper className="latent-linked-db" data-linked-database="" aria-busy="true">
    <span className="latent-linked-loading"><Loader2 className="size-4 animate-spin" /></span>
  </NodeViewWrapper>,
);
const InlineDatabase = lazyClient(
  () => import("@/components/database/inline-database").then(mod => mod.InlineDatabase),
  () => <div className="db-inline-loading" aria-busy="true"><Loader2 className="animate-spin" /></div>,
);

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    linkedDatabase: {
      setLinkedDatabase: (attrs?: {
        databasePageId?: string;
        inline?:boolean;
        initialView?:string;
        initialChart?:string;
        title?: string;
        sourceViewId?: string;
        mode?: string;
        display?: string;
        overrides?: unknown;
      }) => ReturnType;
    };
  }
}

export type LinkedDatabaseOptions = {
  pageId?:string;
  workspaceId: string;
  workspaceSlug: string;
  locale: string;
};

/**
 * A native inline database uses the same full view as its source page.
 * Existing linked views keep their local overrides.
 * Data is fetched on demand so the embedded view stays in sync with the source.
 */
export const LinkedDatabase = Node.create<LinkedDatabaseOptions>({
  name: "linkedDatabase",
  group: "block",
  atom: true,
  draggable: false,

  addOptions() {
    return { workspaceId: "", workspaceSlug: "", locale: "en" };
  },

  addAttributes() {
    return {
      databasePageId: { default: null },
      inline: {default:false,rendered:false},
      initialView: {default:null,rendered:false},
      initialChart: {default:null,rendered:false},
      title: { default: null },
      /** `@/lib/linked-view` mode for this instance: "synced" | "detached". */
      mode: { default: "synced", rendered: false },
      /** The bound source view (`@/lib/linked-view` `sourceViewId`). */
      sourceViewId: { default: null, rendered: false },
      /** Per-instance display overrides (`@/lib/linked-view` `overrides`). */
      overrides: { default: null, rendered: false },
      /** Per-instance presentation (table/list/board/gallery), null = source view. */
      display: { default: null, rendered: false },
      /** Rows the inline shell grows to before scrolling (`@/lib/inline-database`). */
      maxRows: { default: null, rendered: false },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-linked-database]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-linked-database": "" })];
  },

  addCommands() {
    return {
      setLinkedDatabase:
        (attrs) =>
        (props) => insertFieldBlock(props, this.name, attrs),
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(DatabaseBlock, {
      stopEvent:({event})=>{
        // Grid cells, column drags and view tabs own their native events.
        // An outside block drag can still be dropped around the source.
        if(event.type==="drop" || event.type==="dragover")return false;
        return event.target instanceof Element && !!event.target.closest("[data-linked-database]");
      },
    });
  },
});

function DatabaseBlock(props:NodeViewProps) {
  const {node,editor,updateAttributes,extension}=props;
  const options=extension.options as LinkedDatabaseOptions;
  if(node.attrs.inline!==true || !options.pageId)return <LinkedDatabaseView {...props}/>;
  const id=typeof node.attrs.databasePageId==="string"?node.attrs.databasePageId:undefined;
  return <NodeViewWrapper className="db-inline-wrapper" data-linked-database="" contentEditable={false}
    onDragStart={(e:React.DragEvent)=>e.stopPropagation()}>
    <InlineDatabase parentId={options.pageId} databaseId={id} blockId={node.attrs.id??node.attrs.blockId??id??"source"}
      initialView={node.attrs.initialView} initialChart={node.attrs.initialChart} sourceViewId={node.attrs.sourceViewId} locale={options.locale} workspaceId={options.workspaceId}
      workspaceSlug={options.workspaceSlug} editable={editor.isEditable}
      bind={(databasePageId,title,sourceViewId)=>{
        if(editor.isDestroyed||!editor.isEditable||typeof props.getPos()!=="number")return;
        updateAttributes({databasePageId,title,sourceViewId});
      }}/>
  </NodeViewWrapper>;
}
