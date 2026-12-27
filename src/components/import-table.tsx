"use client";
import { useMemo, useRef, useState } from "react";
import { Description, Title } from "@radix-ui/react-dialog";
import {
  ArrowLeft,
  Check,
  CircleHelp,
  LoaderCircle,
  Paperclip,
  Table2,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { Dialog, DialogClose, DialogContent } from "./ui/dialog";
import { desktopLabel } from "@/lib/desktop-locale";
import { ImportLocation, useImportLocation } from "./import-location";
import { useWorkspacePages } from "./workspace-pages";
import { importFields } from "@/server/actions/import-fields";
import { transfer } from "@/lib/document-transfer";
import {
  MAX_TABLE_BYTES,
  importTypes,
  uniqueHeaders,
  mapExistingColumns,
  type DestinationField,
} from "@/lib/import-tables";
import type { ImportDraft, ImportSourceDef } from "./sidebar/importers";
import type { InferredColumnType } from "@/lib/csv-mapping";

type Props = {
  workspace: { id: string; slug: string };
  locale: string;
  source: ImportSourceDef;
  draft: ImportDraft | null;
  reading: boolean;
  error: string;
  duplicates: number;
  close: () => void;
  pick: (f: File) => void;
};

const names: Record<InferredColumnType, string> = {
  text: "Text",
  number: "Number",
  date: "Date",
  checkbox: "Checkbox",
  select: "Select",
  url: "URL",
  email: "Email",
};

export function TableImporter({
  workspace,
  locale,
  source,
  draft,
  reading,
  error,
  duplicates,
  close,
  pick,
}: Props) {
  const zh = locale.startsWith("zh");
  const t = (s: string) => desktopLabel(locale, s);
  const [location, setLocation] = useImportLocation();
  const pages = useWorkspacePages();
  const target = location ? pages.get(location) : null;
  const append = target?.type === "DATABASE";
  const [fields, setFields] = useState<DestinationField[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [step, show] = useState<"file" | "map" | "done">("file");
  const [busy, working] = useState(false);
  const [result, setResult] = useState<{
    id: string;
    rows: number;
    skipped: number;
  }>();
  const [problem, report] = useState("");
  const [help, toggle] = useState(false);
  const [over, hover] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const router = useRouter();
  const preview = step === "map";
  const columns = draft?.columns;
  const selected = useMemo(() => {
    if (!columns) return [];
    return columns.flatMap(({ header }, i) => {
      const value = mapping[i];
      if (step === "file") return [{ index: i, name: header }];
      if (!value) return [];
      return [
        {
          index: i,
          name: append
            ? (fields.find((f) => f.id === value)?.name ?? "")
            : (headers[i]?.trim() ?? ""),
        },
      ];
    });
  }, [columns, step, headers, fields, mapping, append]);
  const first = selected[0]?.index;
  const primary = fields.find((field) => field.primary);
  const duplicatesFound =
    preview &&
    selected.length !== new Set(selected.map((c) => c.name.toLowerCase())).size;
  const incomplete =
    preview &&
    (!selected.length ||
      selected.some((c) => !c.name) ||
      (!append && !title.trim()) ||
      (append && primary && !mapping.includes(primary.id)));
  const invalid = duplicatesFound
    ? t("Map each field only once.")
    : incomplete
      ? t(
          append
            ? "Map the title field before importing."
            : "Give the table and each included column a name.",
        )
      : "";
  const empty = t("New table");
  const disabled =
    busy || reading || !draft || !!invalid || !!(location && !target);
  function choose(files: File[]) {
    if (step !== "file" || busy || reading || !files.length) return;
    if (files.length !== 1) {
      report(t("Import this file separately."));
      return;
    }
    report("");
    pick(files[0]);
  }
  async function review() {
    if (!draft || disabled || lock.current) return;
    lock.current = true;
    working(true);
    report("");
    try {
      const current =
        location && append ? await importFields(workspace.id, location) : [];
      if (append && !current.length) {
        report(t("Choose a database you can edit."));
        return;
      }
      const columns = draft.columns.map((c) => c.header);
      setFields(current);
      setHeaders(uniqueHeaders(columns));
      setTitle(draft.title);
      setMapping(
        append ? mapExistingColumns(columns, current) : draft.types.slice(),
      );
      show("map");
    } catch {
      report(t("Couldn’t load database fields."));
    } finally {
      lock.current = false;
      working(false);
    }
  }
  async function save() {
    if (!draft || disabled || lock.current) return;
    lock.current = true;
    working(true);
    report("");
    try {
      const rows = draft.rows.map((row) =>
        selected.map((c) => row[c.index] ?? ""),
      );
      const data = JSON.stringify({
        workspaceId: workspace.id,
        source: source.id,
        rows,
        ...(append
          ? {
              action: "append",
              databaseId: location,
              columns: selected.map((c) =>
                fields.find((f) => f.id === mapping[c.index]),
              ),
            }
          : {
              action: "create",
              parentId: location,
              title,
              columns: selected.map((c) => ({
                name: c.name,
                type: c.index === first ? "text" : mapping[c.index],
              })),
            }),
      });
      if (new Blob([data]).size > MAX_TABLE_BYTES) {
        report(t("This file is too large to import."));
        return;
      }
      const saved = await transfer("tables", data);
      if ("error" in saved) {
        report(t(saved.error));
        return;
      }
      setResult({
        id: saved.id,
        rows: saved.counts.imported,
        skipped: saved.counts.skippedColumns + saved.counts.skippedCells,
      });
      show("done");
      router.refresh();
    } catch {
      report(t("Connection lost. Check Completed before retrying."));
    } finally {
      lock.current = false;
      working(false);
    }
  }
  const sourceName = source.label;
  const action =
    step === "file"
      ? zh
        ? "映射 " + sourceName + " 表头"
        : "Map " + sourceName + " headers"
      : preview
        ? t(append ? "Add rows" : "Import")
        : t("Open database");
  const heading = preview
    ? t("Map columns")
    : result
      ? t("Import complete")
      : zh
        ? "导入 " + sourceName
        : "Import " + sourceName + " into Jarvis";
  const tableName = append
    ? target.title || t("Untitled")
    : step === "file"
      ? draft?.title || empty
      : title;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !lock.current) close();
      }}
    >
      <DialogContent
        className="import-table-dialog"
        data-testid="import-panel"
        overlayClassName="import-overlay"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onDragOver={(e) => {
          e.preventDefault();
          if (step === "file") hover(true);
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
          choose(Array.from(e.dataTransfer.files));
        }}
        data-over={over || undefined}
      >
        <div className="table-import-controls">
          {preview ? (
            <button
              className="focus-ring import-dismiss"
              disabled={busy}
              aria-label={t("Back")}
              onClick={() => {
                show("file");
                report("");
              }}
            >
              <ArrowLeft />
            </button>
          ) : (
            <DialogClose
              className="focus-ring import-dismiss"
              disabled={busy}
              aria-label={t("Close")}
            >
              <X />
            </DialogClose>
          )}
          <Title>{heading}</Title>
          <Description>
            {step === "file"
              ? zh
                ? "使用文件新建数据库，或将行追加到现有数据库。"
                : "Create a new database with your " +
                  sourceName +
                  " or merge it into an existing one."
              : result
                ? zh
                  ? "成功导入 " +
                    result.rows +
                    " 行，跳过 " +
                    result.skipped +
                    " 项。"
                  : result.rows +
                    " rows imported · " +
                    result.skipped +
                    " skipped"
                : append
                  ? t(
                      "Rows will be added to the selected database. Existing rows won’t change.",
                    )
                  : t(
                      "The first included column becomes the title. Choose a type for the remaining fields.",
                    )}
          </Description>
          {step === "file" ? (
            <div data-testid="import-step-choose">
              <div className="table-import-label">
                {zh ? "上传 " + sourceName : "Upload " + sourceName}
              </div>
              <input
                hidden
                type="file"
                ref={input}
                accept={source.accept}
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  choose(files);
                }}
              />
              <button
                type="button"
                disabled={reading || busy}
                className="table-select-file focus-ring"
                onClick={() => input.current?.click()}
              >
                {reading ? (
                  <LoaderCircle className="motion-safe:animate-spin" />
                ) : (
                  <Paperclip />
                )}
                <span className="truncate">
                  {reading
                    ? t("Reading files…")
                    : draft?.fileName || t("Choose file")}
                </span>
              </button>
              <ImportLocation
                locale={locale}
                location={location}
                allowDatabase
                set={(id) => {
                  report("");
                  setLocation(id);
                }}
                disabled={busy}
              />
              {append && (
                <p className="table-info">{t("Add rows to this database")}</p>
              )}
              {draft && (
                <p className="table-info">
                  {draft.rows.length} {t("rows")} · {draft.columns.length}{" "}
                  {t("columns")}
                </p>
              )}
            </div>
          ) : preview && draft ? (
            <div className="table-import-map scrollbar-thin">
              {!append && (
                <label className="table-import-label">
                  {t("Database name")}
                  <input
                    value={title}
                    maxLength={200}
                    onChange={(e) => setTitle(e.target.value)}
                    disabled={busy}
                  />
                </label>
              )}
              {draft.columns.map((column, i) => (
                <div key={i}>
                  {append ? (
                    <span title={column.header}>{column.header}</span>
                  ) : (
                    <input
                      aria-label={t("Column name") + " " + (i + 1)}
                      placeholder={column.header}
                      maxLength={80}
                      disabled={busy || !mapping[i]}
                      value={headers[i]}
                      onChange={(e) =>
                        setHeaders(
                          headers.map((s, n) => (n === i ? e.target.value : s)),
                        )
                      }
                    />
                  )}
                  <select
                    aria-label={t("Map") + " " + (column.header || i + 1)}
                    disabled={busy}
                    value={!append && i === first ? "text" : mapping[i]}
                    onChange={(e) => {
                      report("");
                      setMapping(
                        mapping.map((value, n) =>
                          n === i ? e.target.value : value,
                        ),
                      );
                    }}
                  >
                    <option value="">{t("Skip")}</option>
                    {append ? (
                      fields.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))
                    ) : first === i ? (
                      <option value="text">{t("Title")}</option>
                    ) : (
                      importTypes.map((type) => (
                        <option key={type} value={type}>
                          {t(names[type])}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              ))}
              {duplicates > 0 && (
                <p className="table-info">
                  {zh
                    ? "可能存在 " + duplicates + " 行重复数据。"
                    : duplicates + " potentially duplicate rows."}
                </p>
              )}
              {draft.warnings.map((note, i) => (
                <p className="table-info" key={i}>
                  {t(note)}
                </p>
              ))}
            </div>
          ) : (
            <Check className="table-finished" />
          )}
          <div className="table-import-actions">
            {(problem || error || invalid) && (
              <p role="alert">{problem || t(error) || invalid}</p>
            )}
            <button
              type="button"
              className="import-next focus-ring"
              disabled={disabled && !result}
              onClick={() => {
                if (result) {
                  close();
                  router.push("/w/" + workspace.slug + "/" + result.id);
                } else if (preview) void save();
                else void review();
              }}
            >
              {busy ? (
                <LoaderCircle
                  className="mx-auto motion-safe:animate-spin"
                  size={16}
                />
              ) : (
                action
              )}
            </button>
            <button
              type="button"
              className="import-learn focus-ring"
              aria-expanded={help}
              onClick={() => toggle(!help)}
            >
              <CircleHelp />
              {t("Learn about imports")}
            </button>
            {help && (
              <p className="import-tip">
                {t(
                  "Use a header row and one row per record. Select a page to create a new database, or select a database to add rows.",
                )}
              </p>
            )}
          </div>
        </div>
        <div className="table-preview" data-placeholder={!draft || undefined}>
          <strong>
            <Table2 />
            <span className="truncate">{tableName}</span>
          </strong>
          {!draft ? (
            <div className="table-placeholder" aria-hidden>
              {Array.from({ length: 3 }, (_, i) => (
                <div key={i}>
                  {Array.from({ length: 6 }, (_, i) => (
                    <i key={i} />
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <div className="table-preview-scroll scrollbar-thin">
              <table>
                <thead>
                  <tr>
                    {selected.map((c) => (
                      <th key={c.index}>{c.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {draft.rows.slice(0, 50).map((row, i) => (
                    <tr key={i}>
                      {selected.map((c) => (
                        <td key={c.index} title={row[c.index]}>
                          {row[c.index]}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
