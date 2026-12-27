"use client";

import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { File, FileText, ImageIcon, AudioLines, Video } from "lucide-react";
import { useState } from "react";
import {
  asKind,
  type AttachmentKind,
  type MediaRequest,
} from "../media-insert";

const icons = { Image: ImageIcon, File, Video, Audio: AudioLines, PDF: FileText };
export const mediaLabels: Record<AttachmentKind, [string, string]> = {
  Image: ["Add an image", "添加图片"],
  File: ["Upload or embed a file", "上传或嵌入文件"],
  Video: ["Embed or upload a video", "嵌入或上传视频"],
  Audio: ["Add an audio file", "添加音频文件"],
  PDF: ["Embed a PDF", "嵌入 PDF"],
};
type Options = {
  locale: string;
  request: (slot: MediaRequest, files?: File[]) => void;
};

function Slot({
  node,
  editor,
  getPos,
  selected,
  options,
}: { options: Options } & NodeViewProps) {
  const [over, setOver] = useState(false);
  const kind = asKind(node.attrs.kind);
  const Icon = icons[kind];
  const label = mediaLabels[kind][options.locale.startsWith("zh") ? 1 : 0];
  const start = (files?: File[]) => {
    if (!editor.isEditable) return;
    const pos = getPos();
    if (typeof pos !== "number") return;
    const id = node.attrs.id || crypto.randomUUID();
    if (!node.attrs.id)
      editor.view.dispatch(
        editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, id }),
      );
    options.request({ id, kind }, files);
  };
  return (
    <NodeViewWrapper
      className="media-empty"
      data-media-slot={kind}
      contentEditable={false}
    >
      <button
        type="button"
        className="focus-ring"
        data-active={selected || over || undefined}
        data-over={over||undefined}
        disabled={!editor.isEditable}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => start()}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          event.stopPropagation();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          setOver(false);
          const files = Array.from(event.dataTransfer.files);
          if (files.length) {
            event.preventDefault();
            event.stopPropagation();
            start(files);
          }
        }}
      >
        <Icon aria-hidden />
        {label}
      </button>
    </NodeViewWrapper>
  );
}

/** Retain an empty, clickable block if the user dismisses the picker. */
export const MediaSlot = Node.create<Options>({
  name: "mediaSlot",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,
  addOptions() {
    return { locale: "en", request: () => {} };
  },
  addAttributes() {
    return {
      kind: {
        default: "File",
        parseHTML: (element) => asKind(element.getAttribute("data-media-slot")),
      },
    };
  },
  parseHTML() {
    return [{ tag: "div[data-media-slot]" }];
  },
  renderHTML({ node, HTMLAttributes }) {
    const kind = asKind(node.attrs.kind);
    return [
      "div",
      mergeAttributes(HTMLAttributes, { "data-media-slot": kind }),
      mediaLabels[kind][this.options.locale.startsWith("zh") ? 1 : 0],
    ];
  },
  addNodeView() {
    const options = this.options;
    return ReactNodeViewRenderer((props) => (
      <Slot {...props} options={options} />
    ));
  },
});
