"use client";

import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eraser,
  ListFilter,
  Paperclip,
  Pencil,
  Search,
} from "lucide-react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DatePanel } from "@/components/ui/date-panel";
import { PageGlyph } from "@/components/page-glyph";
import { normalizePhone } from "@/lib/phone-format";
import { readStoredDate } from "@/lib/date-draft";
import { parseGeo } from "@/lib/geo";
import { canonicalJson } from "@/lib/page-snapshots";
import { batchFields, bulkDelta, listKey, type CellDelta, type EditMode } from "@/lib/bulk-cells";
import { uploadFile } from "@/lib/upload-client";
import { t } from "@/lib/i18n";
import type { DBProperty, DBRow } from "./database-types";
import { OptionChip } from "./status-cell";
import { PropertyGlyph } from "./view-parts";

type Props = {
  locale: string;
  workspaceId: string;
  rows: DBRow[];
  fields: DBProperty[];
  primaryId?: string;
  members: { id: string; name: string }[];
  relations: (fieldId: string) => { id: string; title: string; icon: string | null }[];
  onCommit: (field: DBProperty, changes: CellDelta[]) => Promise<boolean>;
};
const optionsFor = (field: DBProperty, props: Props) => {
  const options: { id: string; name: string; icon?: string | null; color?: string }[] = [];
  if (field.type === "PEOPLE") {
    const ids = new Set<string>();
    for (const member of props.members)
      if (!ids.has(member.name)) {
        ids.add(member.name);
        options.push({ id: member.name, name: member.name });
      }
  } else if (field.type === "RELATION") {
    const current = new Set(props.rows.map((r) => r.id));
    for (const page of props.relations(field.id))
      if (!current.has(page.id)) options.push({ id: page.id, name: page.title, icon: page.icon });
  } else options.push(...(field.config?.options ?? []));
  return options;
};
const modeNames: Record<EditMode, [string, string]> = {
  add: ["Add", "添加"],
  set: ["Replace", "替换"],
  remove: ["Remove", "移除"],
  prefix: ["Prepend", "前面添加"],
  append: ["Append", "末尾添加"],
};

export function BulkEditor(props: Props) {
  const { locale, fields, onCommit, rows, primaryId, workspaceId } = props;
  const zh = locale.startsWith("zh");
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(0);
  const [input, setInput] = useState("");
  const [mode, setMode] = useState<EditMode>("set");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const control = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const saving = useRef(false);
  const field = fields.find((p) => p.id === selected);
  const label = zh ? "编辑属性" : "Edit property";
  const available = fields.filter((p) => batchFields.includes(p.type));
  const key = field ? listKey(field.type) : null;
  const multiple = key && !(field?.type === "RELATION" && field.config?.multi === false);
  const primary = primaryId === field?.id;
  const common =
    field &&
    rows.map((r) =>
      primary ? { text: r.title } : (r.propertyValues.find((c) => c.propertyId === field.id)?.value ?? null),
    );
  const current = common && common.every((v) => canonicalJson(v) === canonicalJson(common[0])) ? common[0] : null;
  const modes: EditMode[] = multiple
    ? field?.type === "FILES"
      ? ["add", "set"]
      : ["add", "remove", "set"]
    : field?.type === "TEXT"
      ? ["set", "prefix", "append"]
      : [];
  function reset(next?: DBProperty) {
    setSelected(next?.id ?? "");
    setSearch("");
    setInput("");
    setActive(0);
    setPicked([]);
    setMode(
      next && listKey(next.type) && !(next.type === "RELATION" && next.config?.multi === false) ? "add" : "set",
    );
  }
  function changeOpen(next: boolean) {
    if (saving.current) return;
    if (next) reset();
    setOpen(next);
  }
  useEffect(() => {
    if (!open) return;
    const handle = requestAnimationFrame(() => control.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(handle);
  }, [open, selected]);
  useEffect(() => {
    list.current?.querySelector("[data-current]")?.scrollIntoView({ block: "nearest" });
  }, [active, search, selected]);
  async function save(next: unknown, override = mode) {
    if (!field || saving.current) return;
    const changes = bulkDelta(rows, field, next, override, primary);
    if (!changes.length) {
      setOpen(false);
      return;
    }
    saving.current = true;
    setBusy(true);
    try {
      if (await onCommit(field, changes)) setOpen(false);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  const submitText = () => {
    if (!field || !input.trim()) return;
    if (field.type === "NUMBER") {
      const value = Number(input.trim());
      if (!Number.isFinite(value)) return toast.error(zh ? "请输入数字" : "Enter a number.");
      return void save({ number: field.config?.format === "percent" ? value / 100 : value });
    }
    if (field.type === "PLACE") {
      const point = parseGeo(input);
      if (!point.ok) return toast.error(zh ? "请输入纬度、经度" : "Enter latitude, longitude.");
      return void save(point.value);
    }
    void save({ text: field.type === "PHONE" ? normalizePhone(input) || input.trim() : input });
  };
  const choices = !field ? available : optionsFor(field, props);
  const filtered = choices.filter((item) => item.name.toLowerCase().includes(search.trim().toLowerCase()));
  const choose = (id: string) => {
    if (!field) {
      reset(available.find((p) => p.id === id));
      return;
    }
    if (multiple) {
      setPicked((current) => (current.includes(id) ? current.filter((v) => v !== id) : [...current, id]));
      return;
    }
    void save(key ? { [key]: [id] } : { optionId: id });
  };
  const chooseFiles = async (files: FileList | null) => {
    if (!files?.length || saving.current) return;
    setBusy(true);
    saving.current = true;
    try {
      const uploaded = [];
      for (const file of Array.from(files)) uploaded.push(await uploadFile(file, workspaceId));
      saving.current = false;
      await save({ files: uploaded });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t(locale, "somethingWentWrong"));
    } finally {
      setBusy(false);
      saving.current = false;
    }
  };
  const clearLabel = zh ? "清空属性" : "Clear property";
  const chooseFromList = !field || ["PEOPLE", "RELATION", "MULTI_SELECT", "SELECT", "STATUS"].includes(field.type);
  const canApply = chooseFromList ? picked.length > 0 : input.trim().length > 0;
  const showApply = field && (chooseFromList ? multiple : !["CHECKBOX", "FILES", "DATE"].includes(field.type));
  const optionsLabel = field ? field.name : zh ? "搜索属性" : "Search properties";
  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="focus-ring" disabled={!available.length}>
          <Pencil aria-hidden />
          {label}
          <ChevronDown aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="db-bulk-editor"
        sideOffset={8}
        align="center"
        aria-label={label}
        onKeyDown={(e) => {
          if (e.key === "Escape" && field) {
            e.preventDefault();
            e.stopPropagation();
            reset();
          } else if (e.key !== "Escape") e.stopPropagation();
        }}
      >
        {field && (
          <button type="button" className="db-bulk-back focus-ring" disabled={busy} onClick={() => reset()}>
            <ChevronLeft />
            <PropertyGlyph type={field.type} />
            <span className="truncate">{field.name}</span>
          </button>
        )}
        {modes.length > 0 && (
          <div className="db-bulk-mode">
            {modes.map((action) => (
              <button
                key={action}
                type="button"
                className="focus-ring"
                disabled={busy}
                aria-pressed={mode === action}
                onClick={() => setMode(action)}
              >
                {modeNames[action][zh ? 1 : 0]}
              </button>
            ))}
          </div>
        )}
        {chooseFromList ? (
          <>
            <div className="db-bulk-search">
              {field ? <ListFilter /> : <Search />}
              <input
                key={field?.id || "all"}
                type="text"
                placeholder={field ? t(locale, "search") : optionsLabel}
                aria-label={optionsLabel}
                value={search}
                ref={(node) => {
                  control.current = node;
                }}
                disabled={busy}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setActive(0);
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || !filtered.length) return;
                  if (event.key === "Enter") {
                    event.preventDefault();
                    if ((event.metaKey || event.ctrlKey) && key && picked.length) void save({ [key]: picked });
                    else if (filtered[active]) choose(filtered[active].id);
                  } else if (["ArrowUp", "ArrowDown"].includes(event.key)) {
                    event.preventDefault();
                    setActive((i) => (i + (event.key === "ArrowUp" ? -1 : 1) + filtered.length) % filtered.length);
                  }
                }}
              />
            </div>
            <div className="db-bulk-items scrollbar-thin" ref={list}>
              {!filtered.length && <p>{t(locale, "noResults")}</p>}
              {filtered.map((entry, i) => {
                const id = entry.id;
                const color = "color" in entry ? entry.color : undefined;
                const checked =
                  (!multiple && (current as { optionId?: string })?.optionId === id) || picked.includes(id);
                return (
                  <button
                    className="focus-ring"
                    type="button"
                    key={id}
                    disabled={busy}
                    onMouseMove={() => setActive(i)}
                    data-current={i === active || undefined}
                    onClick={() => choose(id)}
                    aria-pressed={field ? checked : undefined}
                  >
                    {"type" in entry ? (
                      <PropertyGlyph type={entry.type} />
                    ) : "icon" in entry ? (
                      <PageGlyph icon={entry.icon ?? null} />
                    ) : null}
                    {field && ["SELECT", "STATUS", "MULTI_SELECT"].includes(field.type) ? (
                      <OptionChip option={{ id, name: entry.name, color }} status={field.type === "STATUS"} />
                    ) : (
                      <span className="truncate">{entry.name || t(locale, "untitled")}</span>
                    )}
                    {!field ? <ChevronRight className="ms-auto" /> : checked ? <Check className="ms-auto" /> : null}
                  </button>
                );
              })}
            </div>
          </>
        ) : field?.type === "CHECKBOX" ? (
          <div className="db-bulk-items">
            {[true, false].map((value) => (
              <button
                key={String(value)}
                className="focus-ring"
                type="button"
                disabled={busy}
                onClick={() => save({ checked: value })}
              >
                <span className="db-bulk-box" data-on={value}>
                  {value && <Check />}
                </span>
                {value ? (zh ? "勾选" : "Check") : zh ? "取消勾选" : "Uncheck"}
              </button>
            ))}
          </div>
        ) : field?.type === "DATE" ? (
          <DatePanel
            name={field.name}
            locale={locale}
            value={readStoredDate(current)}
            defaults={field.config?.date}
            onCommit={(date) => void save(date)}
            onClear={() => void save(null)}
          />
        ) : field?.type === "FILES" ? (
          <label className="db-bulk-file">
            <Paperclip />
            {busy ? t(locale, "saving") : zh ? "添加文件" : "Attach files"}
            <input
              type="file"
              multiple
              disabled={busy}
              className="sr-only"
              onChange={(e) => chooseFiles(e.target.files)}
            />
          </label>
        ) : (
          <textarea
            ref={(node) => {
              control.current = node;
            }}
            rows={field?.type === "TEXT" ? 3 : 1}
            value={input}
            disabled={busy}
            className="db-bulk-value"
            aria-label={field?.name}
            placeholder={field?.type === "PLACE" ? "22.33, 114.12" : field?.name}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && (!e.shiftKey || field?.type !== "TEXT")) {
                e.preventDefault();
                submitText();
              }
            }}
          />
        )}
        {field && field.type !== "DATE" && (
          <div className="db-bulk-actions">
            {!primary && (
              <button type="button" className="focus-ring" disabled={busy} onClick={() => save(null)}>
                <Eraser />
                {clearLabel}
              </button>
            )}
            {showApply && (
              <button
                type="button"
                className="focus-ring"
                data-apply=""
                disabled={!canApply || busy}
                onClick={() => (key ? save({ [key]: picked }) : submitText())}
              >
                {busy ? t(locale, "saving") : zh ? "应用" : "Apply"}
              </button>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
