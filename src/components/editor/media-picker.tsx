"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import { FileImage, Images } from "lucide-react";
import { mediaLabels } from "./extensions/media-slot";
import {
  findMediaSlot,
  mediaAccept,
  mediaFromLink,
  placeMedia,
  type MediaRequest,
} from "./media-insert";
import { useCaretMenu } from "./use-caret-menu";
import { useFloatingHost } from "../ui/floating-layer";
import { Z } from "@/lib/design-tokens";
import { prefersReducedMotion, resolveAnimatedMediaAttrs } from "./extensions/animated-image";
import { MediaLibrary } from "./media-library";

type Props = {
  editor: Editor;
  slot: MediaRequest;
  workspaceId: string;
  locale: string;
  upload: (slot: MediaRequest, files: File[]) => void;
  onClose: () => void;
};
const labels = {
  Image: ["Upload file", "上传文件"],
  File: ["Choose a file", "选择文件"],
  Video: ["Choose a video", "选择视频"],
  Audio: ["Choose a file", "选择文件"],
  PDF: ["Choose a file", "选择文件"],
};
const hints = {
  Image: ["Paste the image link…", "粘贴图片链接…"],
  File: ["Paste a file link…", "粘贴文件链接…"],
  Audio: ["https://…", "https://…"],
  Video: ["Paste the video link…", "粘贴视频链接…"],
  PDF: ["https://…", "https://…"],
};
const actions = {
  Image: ["Embed image", "嵌入图片"],
  File: ["Embed link", "嵌入链接"],
  Video: ["Embed video", "嵌入视频"],
  Audio: ["Embed audio", "嵌入音频"],
  PDF: ["Embed PDF", "嵌入 PDF"],
};
const howTo = {
  Image: ["Paste a direct link to an image", "支持网络图片的直接链接"],
  File: [
    "Use an HTTPS link or a file in this workspace",
    "使用 HTTPS 链接或当前工作区的文件",
  ],
  Video: ["Works with YouTube, Vimeo, and more", "支持 YouTube、Vimeo 等"],
  Audio: ["Works with MP3s, WAVs, and OGGs", "支持 MP3、WAV 和 OGG 等音频"],
  PDF: ["Embed a PDF file", "嵌入 PDF 文件"],
};
export function MediaPicker({
  editor,
  slot,
  workspaceId,
  locale,
  upload,
  onClose,
}: Props) {
  const kind = slot.kind;
  const zh = locale.startsWith("zh");
  const i = zh ? 1 : 0;
  const host = useFloatingHost();
  const [tab, setTab] = useState(0);
  const link = tab === 1;
  const library = tab >= 2;
  const [value, setValue] = useState("");
  const [over, setOver] = useState(false);
  const [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const id = useId();
  const anchor = useCallback(() => {
    const range = findMediaSlot(editor.state.doc, slot);
    return range
      ? {
          from: range.from,
          block: true,
          center: true,
          gap: kind === "File" ? 7 : 0,
        }
      : null;
  }, [editor, slot, kind]);
  const [range, setRange] = useState(anchor);
  useEffect(() => {
    const changed = () => {
      const next = anchor();
      if (!next) onClose();
      else
        setRange((current) => (current?.from === next.from ? current : next));
    };
    changed();
    editor.on("update", changed);
    return () => {
      editor.off("update", changed);
    };
  }, [editor, anchor, onClose]);
  const { panel, placement } = useCaretMenu(
    editor,
    range,
    onClose,
    kind === "Image" ? 540 : 300,
    library ? 390 : link ? (kind === "File" || error ? 192 : 162) : 118,
  );
  const show = !!placement;
  useEffect(() => {
    if (!show) return;
    const frame = requestAnimationFrame(() =>
      panel.current
        ?.querySelector<HTMLElement>(
          library
            ? "[type=search]"
            : link
              ? "[type=url]"
              : "[role=tab][aria-selected=true]",
        )
        ?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, [link, library, tab, show, panel]);
  const choose = (files: File[]) => {
    if (files.length) upload(slot, files);
  };
  const changeTab = (active: number) => {
    setError("");
    setTab(active);
  };
  const dismiss = () => {
    onClose();
    if (!editor.isDestroyed) editor.commands.focus();
  };
  if (!placement) return null;
  const tabs = [
    zh ? "上传" : "Upload",
    zh ? "链接" : "Link",
    ...(kind === "Image" ? [zh ? "工作区图库" : "Library", "GIF"] : []),
  ];
  const node = link && value ? mediaFromLink(kind, value, workspaceId) : null;
  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-label={mediaLabels[kind][i]}
      className="media-picker surface-raised scrollbar-thin"
      data-kind={kind}
      data-above={placement.above || undefined}
      data-over={over || undefined}
      style={{ zIndex: Z.popover, ...placement.style }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        choose(Array.from(e.dataTransfer.files));
      }}
      onPaste={(e) => {
        if (!e.clipboardData.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        choose(Array.from(e.clipboardData.files));
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Escape") {
          e.preventDefault();
          dismiss();
          return;
        }
        if (e.key === "Tab") {
          const controls = Array.from(
            e.currentTarget.querySelectorAll<HTMLElement>(
              'button:not(:disabled):not([tabindex="-1"]),input[type="url"],input[type="search"]',
            ),
          );
          const index = controls.indexOf(document.activeElement as HTMLElement);
          const to =
            controls[
              (index + (e.shiftKey ? -1 : 1) + controls.length) %
                controls.length
            ];
          if (to) {
            e.preventDefault();
            to.focus();
          }
        }
      }}
    >
      <div className="media-picker-head">
        <div role="tablist" aria-label={mediaLabels[kind][i]}>
          {tabs.map((name, n) => (
            <button
              key={name}
              type="button"
              className="focus-ring"
              role="tab"
              id={id + "-" + n}
              tabIndex={tab === n ? 0 : -1}
              aria-controls={id + "-panel"}
              aria-selected={tab === n}
              onClick={() => changeTab(n)}
              onKeyDown={(e) => {
                if (
                  ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)
                ) {
                  e.preventDefault();
                  changeTab(
                    e.key === "Home"
                      ? 0
                      : e.key === "End"
                        ? tabs.length - 1
                        : (n + (e.key === "ArrowLeft" ? -1 : 1) + tabs.length) %
                          tabs.length,
                  );
                }
              }}
            >
              {n === 2 ? (
                <Images size={13} />
              ) : n === 3 ? (
                <FileImage size={13} />
              ) : null}
              {name}
            </button>
          ))}
        </div>
      </div>
      <div role="tabpanel" aria-labelledby={id + "-" + tab} id={id + "-panel"}>
        <input
          ref={file}
          type="file"
          hidden
          multiple={!slot.original}
          accept={tab === 3 ? "image/gif" : mediaAccept[kind]}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            choose(files);
          }}
        />
        {library ? (
          <>
            <MediaLibrary
              key={tab}
              workspaceId={workspaceId}
              gif={tab === 3}
              zh={zh}
              upload={() => file.current?.click()}
              choose={(item) => {
                const result = mediaFromLink("Image", item.url, workspaceId);
                if (
                  result &&
                  placeMedia(
                    editor,
                    [tab===3?{type:"animatedImage",attrs:resolveAnimatedMediaAttrs({
                      src:item.url,alt:item.name,mimeType:"image/gif",autoplay:true,reducedMotion:prefersReducedMotion(),
                    }).attrs}:{ ...result, attrs: { ...result.attrs, alt: item.name } }],
                    null,
                    slot,
                    true,
                  )
                )
                  onClose();
                else
                  setError(
                    zh
                      ? "此内容块已更改，请重试。"
                      : "This block changed. Please try again.",
                  );
              }}
            />
            {error && <p role="alert">{error}</p>}
          </>
        ) : !link ? (
          <>
            <button
              className="media-action focus-ring"
              type="button"
              aria-describedby={id + "-help"}
              onClick={() => file.current?.click()}
            >
              {labels[kind][i]}
            </button>
            <p className="sr-only" id={id + "-help"}>
              {zh
                ? "也可以拖放或粘贴文件，每个文件不超过 10 MB。"
                : "Or drop or paste files here. Up to 10 MB each."}
            </p>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!node) {
                setError(
                  zh
                    ? "请输入有效的 HTTPS 链接或当前工作区的文件地址。"
                    : "Enter an HTTPS link or a file from this workspace.",
                );
                return;
              }
              if (placeMedia(editor, [node], null, slot, true)) onClose();
              else
                setError(
                  zh
                    ? "此内容块已更改，请重试。"
                    : "This block changed. Please try again.",
                );
            }}
            noValidate
          >
            <input
              type="url"
              maxLength={4096}
              spellCheck={false}
              autoComplete="off"
              placeholder={hints[kind][i]}
              aria-label={hints[kind][i]}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setError("");
              }}
              aria-invalid={!!error}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  (e.nativeEvent.isComposing || e.keyCode === 229)
                )
                  e.preventDefault();
              }}
            />
            <button
              type="submit"
              className="media-action focus-ring"
              disabled={!value.trim()}
            >
              {actions[kind][i]}
            </button>
            {error ? (
              <p role="alert">{error}</p>
            ) : kind === "PDF" && node && node.attrs?.mediaType === "file" ? (
              <p>
                {zh
                  ? "外部 PDF 将以链接打开。上传文件可以在页面内预览。"
                  : "External PDFs open as links. Upload a PDF to preview it here."}
              </p>
            ) : (
              <p>{howTo[kind][i]}</p>
            )}
          </form>
        )}
      </div>
    </div>,
    host ?? document.body,
  );
}
