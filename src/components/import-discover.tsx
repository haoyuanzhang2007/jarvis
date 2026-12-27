"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowUpRight,
  Check,
  CloudUpload,
  CircleAlert,
  Database,
  FileCheck2,
  FileText,
  LoaderCircle,
  Plus,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { importHistory } from "@/server/actions/import-history";
import { desktopLabel } from "@/lib/desktop-locale";
import {
  BATCH_SIZE,
  DOCUMENT_ACCEPT,
  documentFormat,
  documentProblem,
  type ImportRecord,
} from "@/lib/document-import";
import { detectFileSource, transferDocument } from "@/lib/document-transfer";
import { useImportLocation, DocumentPicker, ImportLocation } from "./import-location";
import { useWorkspacePages } from "./workspace-pages";
import { Button } from "./ui/button";
import type { ImportSourceDef, ImportSourceId } from "./sidebar/importers";

type Props = {
  workspace: { id: string; slug: string };
  sources: readonly ImportSourceDef[];
  locale: string;
  onSelect: (id: ImportSourceId, file?: File) => void;
  newDatabase: () => void;
};
const documentIds = [
  "csv",
  "pdf",
  "markdown",
  "html",
  "docx",
  "epub",
  "pptx",
  "xlsx",
  "zip",
  "audio",
] as const;
const appIds = [
  "chatgpt",
  "notion",
  "gdocs",
  "confluence",
  "trello",
  "asana",
  "enex",
] as const;
const label = (item: ImportSourceDef) =>
  item.id === "markdown"
    ? "Text & Markdown"
    : item.id === "zip"
      ? "ZIP"
      : item.label;
const description: Partial<Record<ImportSourceId, string>> = {
  csv: "Import structured data from spreadsheets",
  pdf: "Extract content from PDF documents",
  markdown: "Import plain text and formatted notes",
  html: "Turn web pages into editable documents",
  docx: "Import Word documents with formatting",
  epub: "Read book chapters in their original order",
  pptx: "Extract text from PowerPoint slides",
  xlsx: "Map an Excel worksheet to a database",
  zip: "Import a folder of Markdown pages",
  audio: "Transcribe an audio file into a page",
  chatgpt: "Paste a conversation, open an export or use a public link",
  notion: "Import pages from a Notion workspace",
  gdocs: "Import an HTML export from Google Docs",
  trello: "Turn a board into a database",
  asana: "Import tasks from a JSON export",
  enex: "Turn an Evernote export into pages",
  confluence: "Import a Confluence HTML export",
};
type Item = {
  key: string;
  file: File;
  title: string;
  selected: boolean;
  status: "ready" | "running" | "done" | "failed" | "unsupported";
  pageId?: string;
  note?: string;
};
const defaultAccept = DOCUMENT_ACCEPT + ",.csv,.xlsx,.enex,.json,.srt,.vtt,audio/*";
function fileSize(file: File) {
  return file.size < 1048576
    ? Math.max(1, Math.ceil(file.size / 1024)) + " KB"
    : (file.size / 1048576).toFixed(1) + " MB";
}

function Completed({
  workspace,
  locale,
  sources,
}: Pick<Props, "workspace" | "locale" | "sources">) {
  const pages = useWorkspacePages();
  const [result, setResult] = useState<ImportRecord[] | "error">();
  const [revision, setRevision] = useState(0);
  const t = (s: string) => desktopLabel(locale, s);
  useEffect(() => {
    let active = true;
    void importHistory(workspace.id)
      .then((rows) => {
        if (active) setResult(rows);
      })
      .catch(() => {
        if (active) setResult("error");
      });
    return () => {
      active = false;
    };
  }, [workspace.id, revision]);
  if (!result)
    return (
      <div className="imports-blank" role="status">
        <LoaderCircle className="motion-safe:animate-spin" />
        {t("Loading imports…")}
      </div>
    );
  if (result === "error")
    return (
      <div className="imports-blank" role="alert">
        {t("Couldn’t load imports.")}
        <button
          className="imports-link focus-ring"
          onClick={() => {
            setResult(undefined);
            setRevision((n) => n + 1);
          }}
        >
          {t("Try again")}
        </button>
      </div>
    );
  if (!result.length)
    return (
      <div className="imports-blank" role="status">
        <FileCheck2 />
        <strong>{t("No completed imports")}</strong>
        <p>{t("Your imported pages and databases will appear here.")}</p>
      </div>
    );
  const time = new Intl.DateTimeFormat(
    locale.startsWith("zh") ? "zh-CN" : "en-US",
    {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    },
  );
  return (
    <section className="imports-completed">
      <h2>{t("Completed imports")}</h2>
      <ul>
        {result.map((record) => {
          const page = pages.get(record.targetId);
          const source = sources.find((s) => s.id === record.source);
          const Icon = source?.icon ?? FileText;
          const body = (
            <>
              <Icon aria-hidden />
              <div>
                <strong>
                  {page ? page.title || t("Untitled") : t("Page unavailable")}
                </strong>
                <span>
                  {source
                    ? t(label(source))
                    : t(record.source === "text" ? "Plain text" : "Document")}
                  {record.count > 1
                    ? " · " + record.count + " " + t("items")
                    : ""}
                </span>
              </div>
              <time dateTime={record.createdAt}>
                {time.format(new Date(record.createdAt))}
              </time>
              {page && <ArrowUpRight aria-hidden />}
            </>
          );
          return (
            <li key={record.id}>
              {page ? (
                <Link
                  className="focus-ring"
                  href={"/w/" + workspace.slug + "/" + record.targetId}
                  prefetch={false}
                >
                  {body}
                </Link>
              ) : (
                <div aria-disabled="true">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function ImportDiscover({
  workspace,
  locale,
  sources,
  onSelect,
  newDatabase,
}: Props) {
  const t = (s: string) => desktopLabel(locale, s);
  const zh = locale.startsWith("zh");
  const router = useRouter();
  const [location,setLocation]=useImportLocation();
  const [format,setFormat]=useState<ImportSourceDef>();
  const [history, setHistory] = useState(false);
  const [help, setHelp] = useState(false);
  const [over, setOver] = useState(false);
  const [reading, setReading] = useState(false);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const source = useRef<ImportSourceId | undefined>(undefined);
  const area = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const stopped = useRef(false);
  const mounted = useRef(true);
  const done = items.filter((item) => item.status === "done").length;
  const ready = items.filter(
    (item) =>
      item.selected && (item.status === "ready" || item.status === "failed"),
  );
  const locked = reading || running;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopped.current = true;
    };
  }, []);
  useEffect(() => {
    const active = running ? '[data-status="running"]' : '[data-status="failed"]';
    const list = area.current?.querySelector("ul");
    const row = list?.querySelector<HTMLElement>(active);
    if (!row || !list) return;
    const rect = row.getBoundingClientRect();
    const bounds = list.getBoundingClientRect();
    if (rect.top < bounds.top || rect.bottom > bounds.bottom)
      list.scrollTop += rect.top - bounds.top - (bounds.height - rect.height) / 2;
  }, [items, running]);

  function browse(id?: ImportSourceId) {
    if (busy.current || !picker.current) return;
    source.current = id;
    const selected = sources.find((item) => item.id === id);
    picker.current.accept = selected?.accept ?? defaultAccept;
    picker.current.multiple =
      !id || ["docx", "html", "pdf", "markdown", "epub", "pptx"].includes(id);
    picker.current.click();
  }
  async function choose(files: File[], id?: ImportSourceId) {
    if (busy.current || !files.length) return;
    setError("");
    if (files.length + items.length > BATCH_SIZE) {
      setError(t("Choose up to 30 documents at a time."));
      return;
    }
    busy.current = true;
    setReading(true);
    try {
      const next: Item[] = [];
      for (const file of files) {
        if (!mounted.current) return;
        const kind = documentFormat(file.name);
        const detected = await detectFileSource(file).catch(() => null);
        if (!mounted.current) return;
        const alone = files.length === 1 && !items.length;
        if (alone && detected === "chatgpt") return onSelect("chatgpt", file);
        if (alone && id === "pdf" && kind === "text")
          return onSelect("pdf", file);
        if (alone && detected && !kind && detected !== "text")
          return onSelect(detected, file);
        const problem = !detected
          ? "Choose a supported document."
          : detected === "chatgpt" || !kind || (!alone && kind === "zip")
            ? "Import this file separately."
            : id && id !== kind && !(id === "markdown" && kind === "text")
              ? "This file does not match the selected format."
              : documentProblem(file);
        next.push({
          key: crypto.randomUUID(),
          file,
          selected: !problem,
          title: file.name.replace(/\.[^.]+$/, "").slice(0, 200),
          status: problem ? "unsupported" : "ready",
          note: problem ? t(problem) : undefined,
        });
      }
      setItems((current) => [...current, ...next]);
      requestAnimationFrame(() =>
        area.current?.scrollIntoView({ block: "nearest" }),
      );
    } catch {
      setError(t("Could not read that file."));
    } finally {
      busy.current = false;
      if (mounted.current) setReading(false);
    }
  }
  function patch(item: Item, edit: Partial<Item>) {
    setItems((current) =>
      current.map((x) => (x.key === item.key ? { ...x, ...edit } : x)),
    );
  }
  async function run() {
    if (busy.current || !ready.length) return;
    busy.current = true;
    stopped.current = false;
    setStopping(false);
    setRunning(true);
    let saved = 0;
    try {
      for (const item of ready) {
        if (stopped.current) break;
        patch(item, { status: "running", note: undefined });
        try {
          const result = await transferDocument(
            workspace.id,
            item.file,
            item.title, false,location,
          );
          if (!mounted.current) break;
          if ("error" in result)
            patch(item, { status: "failed", note: t(result.error) });
          else {
            saved++;
            patch(item, {
              status: "done",
              pageId: result.id,
              selected: false,
              note: result.warnings?.map(t).join(" "),
            });
          }
        } catch {
          patch(item, {
            status: "failed",
            note: t("Connection lost. Check Completed before retrying."),
          });
        }
      }
    } finally {
      busy.current = false;
      if (mounted.current) {
        setRunning(false);
        setStopping(false);
        if (saved) {
          router.refresh();
          if (saved === ready.length) toast.success(t("Import complete"));
        }
      }
    }
  }
  function drop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    setOver(false);
    if (!locked) void choose(Array.from(event.dataTransfer.files));
  }
  function tiles(ids: readonly ImportSourceId[]) {
    return (
      <div className="imports-tiles">
        {ids.map((id) => {
          const item = sources.find((s) => s.id === id);
          if (!item) return null;
          const Icon = item.icon;
          return (
            <button
              key={id}
              className="focus-ring"
              type="button"
              data-source={id}
              disabled={locked}
              onClick={() => {
                if (
                  [
                    "csv",
                    "xlsx",
                    "audio",
                    "enex",
                    "trello",
                    "asana",
                    "gdocs",
                    "confluence",
                    "notion",
                    "chatgpt",
                  ].includes(id)
                )
                  onSelect(id);
                else if(items.length) browse(id);
                else setFormat(item);
              }}
            >
              <span>
                <Icon aria-hidden />
                {t(label(item))}
              </span>
              <small>{t(description[id] ?? item.description)}</small>
            </button>
          );
        })}
      </div>
    );
  }
  return (
    <div className="settings-page imports-page">
      {format && <DocumentPicker format={format} locale={locale} location={location} set={setLocation}
       close={()=>setFormat(undefined)} review={files=>{setFormat(undefined);void choose(files,format.id)}}/>}
      <header className="settings-intro">
        <h1>{t("Import")}</h1>
        <p>
          {t("Import data from other apps and files into Jarvis")}{" "}
          <button
            type="button"
            className="imports-link focus-ring"
            aria-expanded={help}
            onClick={() => setHelp(!help)}
          >
            {t("Learn more")}
          </button>
        </p>
        {help && (
          <div className="imports-help">
            {t(
              "Each document becomes an editable page. Your original files stay unchanged. Select ChatGPT to import a conversation from a link, copied text or an export.",
            )}{" "}
            {t("Documents can be up to 16 MB.")}{" "}
            {t("Text and Markdown files can be up to 1 MB.")}{" "}
            {t("HTML files can be up to 5 MB.")}
          </div>
        )}
      </header>
      <div className="settings-panes">
        <button
          type="button"
          aria-pressed={!history}
          onClick={() => setHistory(false)}
        >
          {t("Discover")}
        </button>
        <button
          type="button"
          aria-pressed={history}
          onClick={() => setHistory(true)}
          disabled={locked}
        >
          {t("Completed")}
        </button>
      </div>
      {history ? (
        <Completed workspace={workspace} locale={locale} sources={sources} />
      ) : (
        <>
          <section className="imports-section" data-setting="import">
            <h2>{t("Import your content")}</h2>
            <p>
              {t(
                "If you import a ZIP file, each Markdown file becomes its own page",
              )}
            </p>
            <input
              ref={picker}
              hidden
              type="file"
              data-import-documents
              onChange={(e) => {
                const chosen = Array.from(e.currentTarget.files ?? []);
                e.currentTarget.value = "";
                void choose(chosen, source.current);
              }}
            />
            <div
              className="imports-drop"
              ref={area}
              data-over={over || undefined}
              data-review={!!items.length || undefined}
              onDrop={drop}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!locked) setOver(true);
              }}
              onDragLeave={(e) => {
                if (
                  !(
                    e.relatedTarget instanceof Node &&
                    e.currentTarget.contains(e.relatedTarget)
                  )
                )
                  setOver(false);
              }}
            >
              {items.length === 0 ? (
                <button
                  className="imports-choose focus-ring"
                  type="button"
                  disabled={locked}
                  onClick={() => browse()}
                >
                  <CloudUpload className="imports-cloud" aria-hidden/>
                  <strong>
                    {reading
                      ? t("Reading files…")
                      : t("Import your content to Jarvis")}
                  </strong>
                  <span>
                    {t(
                      "Drag and drop ZIP, CSV, PDF, text, Markdown, or HTML files, or",
                    )}{" "}
                    <span className="imports-link">{t("choose a file")}</span>
                  </span>
                  <small>{t("Select up to 30 documents at once")}</small>
                </button>
              ) : (
                <div className="imports-review">
                  <div className="imports-progress">
                    <strong role="status">
                      {done} / {items.length} {t("completed")}
                    </strong>
                    <button
                      type="button"
                      disabled={locked || items.length >= BATCH_SIZE}
                      className="imports-link focus-ring"
                      onClick={() => browse()}
                    >
                      <Plus />
                      {t("Add files")}
                    </button>
                  </div>
                  <progress
                    max={items.length}
                    value={done}
                    aria-label={t("Import progress")}
                  />
                  <ul>
                    {items.map((item) => {
                      const { status, file, note } = item;
                      const complete = status === "done";
                      const invalid =
                        status === "unsupported" || status === "failed";
                      const zip = documentFormat(file.name) === "zip";
                      return (
                        <li key={item.key} data-status={status}>
                          {complete ? (
                            <Check />
                          ) : status === "running" ? (
                            <LoaderCircle className="motion-safe:animate-spin" />
                          ) : status === "unsupported" ? (
                            <CircleAlert />
                          ) : (
                            <input
                              type="checkbox"
                              checked={item.selected}
                              disabled={locked}
                              aria-label={t("Import") + " " + file.name}
                              onChange={(e) =>
                                patch(item, { selected: e.target.checked })
                              }
                            />
                          )}
                          <div>
                            {complete ? (
                              <Link
                                className="imports-link focus-ring"
                                href={`/w/${workspace.slug}/${item.pageId}`}
                                prefetch={false}
                              >
                                {zip ? file.name : item.title || file.name}
                                <ArrowUpRight />
                              </Link>
                            ) : status === "unsupported" || zip ? (
                              <strong>{file.name}</strong>
                            ) : (
                              <input
                                type="text"
                                className="focus-ring"
                                value={item.title}
                                placeholder={file.name}
                                maxLength={200}
                                aria-label={t("Page title") + " · " + file.name}
                                disabled={locked}
                                onChange={(e) =>
                                  patch(item, { title: e.target.value })
                                }
                              />
                            )}
                            <small>
                              {file.name} · {fileSize(file)}
                            </small>
                            {note && (
                              <p role={invalid ? "alert" : undefined}>{note}</p>
                            )}
                          </div>
                          {!locked && !complete && (
                            <button
                              type="button"
                              className="focus-ring"
                              aria-label={t("Remove") + " " + file.name}
                              onClick={() => {
                                setError("");
                                setItems((rows) =>
                                  rows.filter((x) => x.key !== item.key),
                                );
                              }}
                            >
                              <X />
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {done<items.length&&<ImportLocation locale={locale} location={location} set={setLocation} disabled={locked}/>}
                  <div className="imports-actions">
                    {running ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={stopping}
                        onClick={() => {
                          stopped.current = true;
                          setStopping(true);
                        }}
                      >
                        {t(stopping ? "Stopping…" : "Stop after this file")}
                      </Button>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={locked}
                          onClick={() => {
                            setError("");
                            setItems([]);
                          }}
                        >
                          {t(done === items.length ? "Done" : "Cancel")}
                        </Button>
                        {done === items.length ? (
                          <Button size="sm" onClick={() => setHistory(true)}>
                            {t("View imports")}
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            disabled={!ready.length || locked}
                            onClick={() => void run()}
                          >
                            {ready.length > 0 &&
                            ready.every((i) => i.status === "failed")
                              ? t("Try again")
                              : t("Import")}
                            {ready.length > 1 ? " · " + ready.length : ""}
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
            {error && (
              <p className="imports-error" role="alert">
                {error}
              </p>
            )}
          </section>
          <section className="imports-section">
            <h2>{t("File-based imports")}</h2>
            <p>
              {t(
                "Import DOCX, CSV, PDF, text, Markdown, HTML, or EPUB files to convert them to pages",
              )}
            </p>
            {tiles(documentIds)}
          </section>
          <section className="imports-section" data-setting="chatgpt">
            <h2>{t("Import from other apps")}</h2>
            {tiles(appIds)}
            <button
              type="button"
              className="imports-create focus-ring"
              disabled={locked}
              onClick={newDatabase}
            >
              <Database />
              {zh ? "新建数据库" : "New database"}
            </button>
          </section>
        </>
      )}
    </div>
  );
}
