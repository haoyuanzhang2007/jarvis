import type { Editor, EditorEvents, JSONContent } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { SelectionBookmark, Transaction } from "@tiptap/pm/state";
import { closeHistory } from "@tiptap/pm/history";
import { isPrivateHost, resolveEmbed } from "@/lib/embeds";
import {
  audioExtensions,
  videoExtensions,
  attachmentMime,
} from "@/lib/attachment-media";
import { DOCUMENT_ATTACHMENT_ACCEPT } from "@/lib/file-type";
import { sanitizeFileUrl } from "@/lib/validation";

export const PREVIEW_IMAGE = "jarvis:preview-image";
export const mediaKinds = ["Image", "File", "Video", "Audio", "PDF"] as const;
export type AttachmentKind = (typeof mediaKinds)[number];
export type MediaRequest = {
  kind: AttachmentKind;
  id: string;
  original?: PMNode;
};
export function asKind(kind: unknown): AttachmentKind {
  return mediaKinds.find((k) => k === kind) ?? "File";
}

const acceptExt = (ext: readonly string[]) => ext.map((e) => "." + e).join(",");
const videos = acceptExt(videoExtensions),
  audio = acceptExt(audioExtensions);
const images = ".jpg,.jpeg,.png,.webp,.gif,.svg,.avif";
export const mediaAccept: Record<AttachmentKind, string> = {
  Image: images,
  File: [DOCUMENT_ATTACHMENT_ACCEPT, videos, audio].join(","),
  Video: videos,
  Audio: audio,
  PDF: ".pdf,application/pdf",
};
export function acceptsMedia(
  kind: AttachmentKind,
  file: Pick<File, "name" | "type">,
) {
  if (kind === "File") return true;
  const mime = attachmentMime(file.type, file.name);
  if (kind === "PDF") return mime === "application/pdf";
  return mime.startsWith(kind.toLowerCase() + "/");
}

function fileName(url: string) {
  const path = new URL(url, "https://latent.invalid");
  const name = path.pathname.split("/").pop();
  if (!name) return path.hostname;
  try {
    return decodeURIComponent(name).slice(0, 256);
  } catch {
    return name.slice(0, 256);
  }
}

/** Only user-supplied HTTPS and canonical paths in the current workspace.
 * Provider frames use the existing registry. An arbitrary external PDF can
 * be opened, but it must not introduce a new allowed iframe origin. */
export function mediaFromLink(
  kind: AttachmentKind,
  raw: string,
  workspace: string,
): JSONContent | null {
  const value = raw.trim();
  if (!value || value.length > 4096 || /[\x00-\x1f\x7f\\]/.test(value))
    return null;
  const local = sanitizeFileUrl(value);
  let src: string;
  if (local) {
    if (
      !/^\/api\/files\/[\w-]+\/[\w.-]+$/.test(local) ||
      !local.startsWith("/api/files/" + workspace + "/")
    )
      return null;
    src = local;
  } else {
    if (!/^https:\/\/[^/]/i.test(value)) return null;
    try {
      const url = new URL(value);
      if (url.username || url.password || isPrivateHost(url.hostname))
        return null;
      src = url.href;
    } catch {
      return null;
    }
  }
  if (!local && (kind === "Audio" || kind === "Video" || kind === "PDF")) {
    const resolved = resolveEmbed(src);
    const supported =
      kind === "Video"
        ? ["youtube", "vimeo", "loom", "googledrive"]
        : kind === "Audio"
          ? ["soundcloud", "spotify", "googledrive"]
          : ["googledrive"];
    if (resolved && supported.includes(resolved.provider))
      return {
        type: "embed",
        attrs: { url: src, provider: resolved.provider },
      };
  }
  const alt = fileName(src);
  if (kind === "PDF" && local)
    return /\.pdf$/i.test(src)
      ? { type: "pdfPreview", attrs: { url: src, title: alt } }
      : null;
  const mediaType = kind === "PDF" ? "file" : kind.toLowerCase();
  return { type: "image", attrs: { src, alt, mediaType } };
}

/** Freeze the exact original while the picker is open. A concurrent edit
 * to this same block should never be overwritten by an older upload. */
export function requestMediaReplacement(
  editor: Editor,
  getPos: () => number | undefined,
  node: PMNode,
  kind: AttachmentKind,
  request: (slot: MediaRequest) => void,
) {
  if (editor.isDestroyed || !editor.isEditable) return;
  const pos = getPos();
  if (typeof pos !== "number") return;
  const current = editor.state.doc.nodeAt(pos);
  if (!current?.eq(node)) return;
  const id = current.attrs.id || crypto.randomUUID();
  if (!current.attrs.id) {
    editor.view.dispatch(
      editor.state.tr
        .setNodeMarkup(pos, undefined, { ...current.attrs, id })
        .setMeta("addToHistory", false),
    );
  }
  const original = editor.state.doc.nodeAt(pos);
  if (original && original.attrs.id === id) request({ id, original, kind });
}

export function findMediaSlot(doc: PMNode, slot: MediaRequest) {
  let found: { from: number; to: number } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (
      node.attrs.id === slot.id &&
      (slot.original
        ? node.eq(slot.original)
        : node.type.name === "mediaSlot" &&
          asKind(node.attrs.kind) === slot.kind)
    ) {
      found = { from: pos, to: pos + node.nodeSize };
      return false;
    }
  });
  return found as { from: number; to: number } | null;
}

/** A real ProseMirror bookmark moves only if each document change maps it.
 * Refuse to replace a changed selection or insert into a deleted paragraph. */
export function mediaBookmark(doc: PMNode, initial: SelectionBookmark) {
  let marker: SelectionBookmark | null = initial;
  const selection = initial.resolve(doc);
  const original = doc.slice(selection.from, selection.to);
  return {
    map(tr: Transaction) {
      if (!marker || !tr.docChanged) return;
      const pos = marker.resolve(tr.before);
      if (
        tr.mapping.mapResult(pos.from, 1).deletedAcross ||
        tr.mapping.mapResult(pos.to, -1).deletedAcross
      ) {
        marker = null;
        return;
      }
      marker = marker.map(tr.mapping);
    },
    resolve(current: PMNode) {
      if (!marker) return null;
      const { from, to } = marker.resolve(current);
      if (!current.slice(from, to).eq(original)) return null;
      return { from, to };
    },
  };
}

export function mapWhileUploading(editor: Editor, at: SelectionBookmark) {
  const tracker = mediaBookmark(editor.state.doc, at);
  const apply = ({ transaction }: EditorEvents["transaction"]) =>
    tracker.map(transaction);
  editor.on("transaction", apply);
  return {
    stop: () => editor.off("transaction", apply),
    resolve: () => tracker.resolve(editor.state.doc),
  };
}

export function placeMedia(
  editor: Editor,
  contents: JSONContent[],
  at: { from: number; to: number } | null,
  slot?: MediaRequest,
  focus = false,
) {
  if (!contents.length || editor.isDestroyed || !editor.isEditable)
    return false;
  const range = slot ? findMediaSlot(editor.state.doc, slot) : at;
  if (!range) return false;
  if (slot?.original && contents.length !== 1) return false;
  const nodes = contents.map((node, index) => {
    if (index !== 0 || !slot) return node;
    const prev = slot.original?.attrs;
    const layout =
      prev && node.type === "image"
        ? { width: prev.width, align: prev.align, caption: prev.caption }
        : {};
    return { ...node, attrs: { ...layout, ...node.attrs, id: slot.id } };
  });
  const { selection } = editor.state;
  const updateSelection =
    focus || (selection.from === range.from && selection.to === range.to);
  const chain = editor.chain().command(({ tr }) => {
    closeHistory(tr);
    return true;
  });
  if (focus) chain.focus();
  return chain.insertContentAt(range, nodes, { updateSelection }).run();
}
