"use client";
import { useRef, useState } from "react";
import { Title, Description } from "@radix-ui/react-dialog";
import { CircleHelp, CloudUpload, X } from "lucide-react";
import { SettingsPageChoice } from "./settings-page-choice";
import { useRecentVisits, useWorkspacePages } from "./workspace-pages";
import { Dialog, DialogContent, DialogClose } from "./ui/dialog";
import { desktopLabel } from "@/lib/desktop-locale";
import {
  BATCH_SIZE,
  documentFormat,
  documentProblem,
} from "@/lib/document-import";
import type { ImportSourceDef } from "./sidebar/importers";

export function useImportLocation() {
  const { contentPath } = useRecentVisits();
  const pages = useWorkspacePages();
  const page = pages.get(contentPath?.split(/[?#]/)[0].split("/").at(-1) ?? "");
  const [selected, set] = useState<string | null | undefined>();
  const location =
    selected !== undefined
      ? selected
      : page?.type === "PAGE" && !page.assistant
        ? page.id
        : null;
  return [location, set] as const;
}

export function ImportLocation({
  locale,
  location,
  set,
  allowDatabase = false,
  disabled = false,
}: {
  locale: string;
  location: string | null;
  set: (id: string | null) => void;
  allowDatabase?: boolean;
  disabled?: boolean;
}) {
  const t = (s: string) => desktopLabel(locale, s);
  return (
    <div className="import-location">
      <div>{t("Import location")}</div>
      <SettingsPageChoice
        label={t("Import location")}
        locale={locale}
        pagesOnly={!allowDatabase}
        value={location}
        onSelect={set}
        placeholder={t("Private page")}
        resetLabel={t("Private page")}
        disabled={disabled}
      />
    </div>
  );
}

const intros: Partial<Record<ImportSourceDef["id"], [string, string]>> = {
  pdf: [
    "Upload your PDFs to turn them into Jarvis pages. We’ll extract text and keep the original on your Mac.",
    "上传 PDF 并将其转换为 Jarvis 页面。提取文字的同时在 Mac 上保留原件。",
  ],
  markdown: [
    "Bring your Markdown files into Jarvis. We’ll keep your headings, code blocks, and formatting intact.",
    "将文本和 Markdown 转换为页面，保留标题、代码块和文本格式。",
  ],
  epub: [
    "Import chapters in reading order from an unprotected e-book.",
    "按阅读顺序导入未加密的电子书章节。",
  ],
  pptx: [
    "Import your slide text in presentation order and keep the original on your Mac.",
    "按照演示顺序提取幻灯片文字，在 Mac 上保留原件。",
  ],
  html: [
    "Turn an HTML document into editable headings, text, links, and tables.",
    "将 HTML 文档转换为可编辑的标题、文本、链接和表格。",
  ],
  docx: [
    "Turn your Word documents into editable pages with headings, lists, and tables.",
    "将 Word 文档转换为可编辑的页面，保留标题、列表和表格。",
  ],
  zip: [
    "Keep the folder structure of your Markdown notes when importing a ZIP file.",
    "导入 ZIP 压缩包时，保留 Markdown 笔记的文件夹结构。",
  ],
};

export function DocumentPicker({
  format,
  locale,
  location,
  set,
  close,
  review,
}: {
  format: ImportSourceDef;
  locale: string;
  location: string | null;
  set: (id: string | null) => void;
  close: () => void;
  review: (files: File[]) => void;
}) {
  const zh = locale.startsWith("zh");
  const t = (s: string) => desktopLabel(locale, s);
  const [files, select] = useState<File[]>([]);
  const [over, hover] = useState(false);
  const [message, error] = useState("");
  const [help, toggle] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const { id, icon: Icon } = format;
  const kind =
    id === "markdown"
      ? t("Text & Markdown")
      : id === "zip"
        ? "ZIP"
        : format.label;
  const limit = id === "markdown" ? 1 : id === "html" ? 5 : 16;
  const count = id === "zip" ? 1 : BATCH_SIZE;
  function accept(selection: File[]) {
    if (!selection.length) return;
    error("");
    if (selection.length > count) {
      error(
        t(
          count === 1
            ? "Import this file separately."
            : "Choose up to 30 documents at a time.",
        ),
      );
      return;
    }
    for (const file of selection) {
      const type = documentFormat(file.name);
      if (
        type !== id &&
        !(type === "text" && (id === "markdown" || id === "pdf"))
      ) {
        error(t("This file does not match the selected format."));
        return;
      }
      const reason = documentProblem(file);
      if (reason) {
        error(t(reason));
        return;
      }
    }
    select(selection);
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="import-file-dialog"
        overlayClassName="import-overlay"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          picker.current?.parentElement
            ?.querySelector("button")
            ?.focus({ preventScroll: true });
        }}
      >
        <DialogClose
          className="focus-ring import-dismiss"
          aria-label={t("Close")}
        >
          <X />
        </DialogClose>
        <Icon aria-hidden className="import-badge" />
        <Title>
          {zh
            ? "导入 " + kind
            : "Import " + kind + (id === "markdown" ? "" : " into Jarvis")}
        </Title>
        <Description>
          {intros[id]?.[zh ? 1 : 0] ?? format.description}
        </Description>
        <div
          className="import-pick"
          data-over={over || undefined}
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            hover(true);
          }}
          onDragLeave={(e) => {
            if (
              !(
                e.relatedTarget instanceof Node &&
                e.currentTarget.contains(e.relatedTarget)
              )
            )
              hover(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            hover(false);
            accept(Array.from(e.dataTransfer.files));
          }}
        >
          <input
            type="file"
            hidden
            ref={picker}
            multiple={count > 1}
            accept={format.accept}
            onChange={(e) => {
              accept(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <button
            type="button"
            className="focus-ring"
            onClick={() => picker.current?.click()}
          >
            <CloudUpload />
            <strong>
              {files.length
                ? files.map((f) => f.name).join(", ")
                : zh
                  ? "将 " + kind + " 导入 Jarvis"
                  : "Import " + kind + " into Jarvis"}
            </strong>
            <span>
              {zh ? "拖放文件或" : "Drag and drop " + kind + " or"}{" "}
              <span className="imports-link">{t("Choose files")}</span>
            </span>
            <small>
              {zh
                ? "文件大小上限为 " + limit + " MB"
                : "Maximum file size: " + limit + " MB"}
            </small>
            {count > 1 && (
              <small>{t("Select up to 30 documents at once")}</small>
            )}
          </button>
        </div>
        {message && <div role="alert">{message}</div>}
        <ImportLocation locale={locale} location={location} set={set} />
        <button
          type="button"
          className="import-next focus-ring"
          disabled={!files.length}
          onClick={() => review(files)}
        >
          {t("Continue")}
        </button>
        <button
          className="import-learn focus-ring"
          aria-expanded={help}
          onClick={() => toggle(!help)}
        >
          <CircleHelp />
          {t("Learn about imports")}
        </button>
        {help && (
          <p className="import-tip">
            {zh
              ? "下一步可选择文件并修改页面标题，点击「导入」后才会写入工作区。"
              : "Review files and edit page titles in the next step. Nothing is saved until you select Import."}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
