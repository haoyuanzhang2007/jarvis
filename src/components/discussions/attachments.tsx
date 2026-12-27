"use client";

import { useRef, useState } from "react";
import dynamic from "next/dynamic";
import { FileText, Loader2, Paperclip, X } from "lucide-react";
import { DOCUMENT_ATTACHMENT_ACCEPT } from "@/lib/file-type";
import { canPreviewCommentImage, type CommentFile } from "@/lib/comment-files";

// Keep the lazy boundary inside the clicked attachment. Suspending the
// surrounding route would detach the editor and remount the margin card.
const ImagePreview = dynamic(
  () => import("../editor/media-viewer").then((m) => m.MediaViewer),
  { loading: () => null },
);
const PdfPreview = dynamic(
  () => import("../editor/pdf-attachment").then((m) => m.PdfAttachment),
  { loading: () => null },
);

export function AttachmentPicker({
  disabled,
  pending,
  zh,
  attach,
}: {
  disabled: boolean;
  pending: number;
  zh: boolean;
  attach: (files: File[]) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const label = zh ? "添加附件" : "Attach a document";
  return (
    <span>
      <input
        type="file"
        ref={picker}
        accept={DOCUMENT_ATTACHMENT_ACCEPT}
        hidden
        multiple
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (files.length) attach(files);
        }}
      />
      <button
        type="button"
        className="shell-icon focus-ring"
        aria-label={label}
        title={label}
        disabled={disabled || pending > 0}
        onClick={() => picker.current?.click()}
      >
        {pending ? <Loader2 className="animate-spin" /> : <Paperclip />}
      </button>
    </span>
  );
}

function Attachment({
  file,
  locale,
  remove,
  disabled,
}: {
  file: CommentFile;
  locale: string;
  remove?: () => void;
  disabled?: boolean;
}) {
  const { name, url } = file;
  const [broken, failed] = useState(false);
  const image = !broken && canPreviewCommentImage(url);
  const pdf = /\.pdf$/i.test(url);
  const [open, show] = useState(false);
  const control = useRef<HTMLButtonElement>(null);
  const close = () => {
    show(false);
    requestAnimationFrame(() =>
      control.current?.focus({ preventScroll: true }),
    );
  };
  const zh = locale.startsWith("zh");
  const label = (zh ? "移除附件 “" : "Remove attachment “") + name + "”";
  const content = (
    <>
      <FileText aria-hidden />
      <bdi>{name}</bdi>
    </>
  );
  return (
    <span className="disc-attachment" data-picture={image || undefined}>
      {image || pdf ? (
        <button
          className="disc-attachment-link focus-ring"
          title={name}
          type="button"
          onClick={() => show(true)}
          ref={control}
          aria-haspopup="dialog"
        >
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element -- authenticated local file, never run through an image proxy
            <img
              src={url}
              loading="lazy"
              draggable={false}
              alt={name}
              onError={() => failed(true)}
            />
          ) : (
            content
          )}
        </button>
      ) : (
        <a
          className="disc-attachment-link focus-ring"
          href={url}
          download={name}
          title={name}
          draggable={false}
        >
          {content}
        </a>
      )}
      {remove && (
        <button
          type="button"
          className="disc-remove-file focus-ring"
          aria-label={label}
          title={label}
          onClick={remove}
          disabled={disabled}
        >
          <X />
        </button>
      )}
      {open &&
        (pdf ? (
          <PdfPreview
            url={url}
            title={name}
            locale={locale}
            onDismiss={close}
          />
        ) : (
          <ImagePreview
            src={url}
            alt={name}
            locale={locale}
            onClose={close}
            original={null}
          />
        ))}
    </span>
  );
}
export function CommentAttachments({
  files,
  locale,
  pending,
  remove,
  disabled,
}: {
  files: CommentFile[];
  locale: string;
  pending?: number;
  remove?: (index: number) => void;
  disabled?: boolean;
}) {
  if (!files.length && !pending) return null;
  return (
    <span className="disc-attachments" data-draft={!!remove || undefined}>
      {files.map((file, i) => (
        <Attachment
          key={file.url + "-" + i}
          locale={locale}
          file={file}
          remove={remove ? () => remove(i) : undefined}
          disabled={disabled}
        />
      ))}
      {!!pending && (
        <span className="disc-file-pending" role="status">
          {locale.startsWith("zh") ? "正在上传…" : "Uploading…"}
          {pending > 1 ? " " + pending : ""}
        </span>
      )}
    </span>
  );
}
