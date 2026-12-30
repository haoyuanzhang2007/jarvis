"use client";
import { shortcutText, useIsMac } from "@/lib/use-is-mac";
import { sendChatPrompt } from "@/components/topbar/chat-bridge";
import { Sparkles } from "lucide-react";
import { useRef, useState } from "react";
import { Check, CodeXml, RotateCcw, Upload } from "lucide-react";
import { toast } from "sonner";
import { maxCustomSource, type CustomView } from "@/lib/dashboard";
import { customExample, customSource } from "@/lib/custom-database-view";
import HTMLView from "@/components/visuals/html-view";
import type { CanvasProps } from "./database-canvas";

export default function CustomDatabaseView({
  rows,
  config,
  properties,
  computed,
  locale,
  save,
  partial,
}: CanvasProps & { config: CustomView }) {
  const zh = locale.startsWith("zh");
  const appleKeys = useIsMac();
  const [draft, setDraft] = useState<CustomView>();
  const [preview, setPreview] = useState<CustomView>();
  const [revision, setRevision] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const editing = save && draft;
  const current = editing && preview ? preview : config;
  const { source, shown } = customSource(
    current,
    rows,
    properties,
    zh,
    computed,
  );
  const available = properties.filter((p) => !p.config?.primary);
  const reload = () => setRevision((n) => n + 1);
  function edit() {
    const next = {
      ...config,
      html: config.html || customExample(zh),
      fields: config.fields.filter((id) => available.some((p) => p.id === id)),
    };
    setDraft(next);
    setPreview(next);
  }
  function close() {
    setDraft(undefined);
    setPreview(undefined);
  }
  async function load(file?: File) {
    if (!file) return;
    try {
      if (file.size > maxCustomSource * 4) throw new Error();
      const html = await file.text();
      if (!html.trim() || html.length > maxCustomSource || html.includes("\0"))
        throw new Error();
      setDraft((old) => old && { ...old, html });
    } catch {
      toast.error(
        zh
          ? "请使用非空且不超过 64,000 个字符的 HTML 文件。"
          : "Choose a non-empty HTML file up to 64,000 characters.",
      );
    }
  }
  const valid =
    !!editing &&
    !!editing.html.trim() &&
    !editing.html.includes("\0") &&
    editing.html.length <= maxCustomSource;
  return (
    <section className="db-canvas db-custom">
      <div className="dc-tools">
        <span role="status">
          {shown < rows.length
            ? zh
              ? `仅传入前 ${shown} 条记录`
              : `First ${shown} records only`
            : partial
              ? zh
                ? "仅含已加载记录"
                : "Loaded records only"
              : zh
                ? `${shown} 条记录`
                : `${shown} records`}
        </span>
        <button
          type="button"
          className="dc-action"
          aria-label={zh ? "重新运行" : "Run again"}
          onClick={reload}
        >
          <RotateCcw size={15} />
        </button>
        {save && !editing && (
          <button
            type="button"
            className="dc-action"
            onClick={() =>
              sendChatPrompt(
                zh
                  ? "请直接修改当前自定义视图，使用数据库里的实时记录生成可交互的 HTML。我的需求是"
                  : "Update this custom view with interactive HTML based on its live database records. I want ",
              )
            }
          >
            <Sparkles size={15} />
            {zh ? "用 AI 编辑" : "Edit with AI"}
          </button>
        )}
        {save &&
          (editing ? (
            <>
              <button type="button" className="dc-action" onClick={close}>
                {zh ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                className="dc-action primary"
                disabled={!valid}
                onClick={() => {
                  save(editing);
                  close();
                }}
              >
                <Check size={15} />
                {zh ? "保存" : "Save"}
              </button>
            </>
          ) : (
            <button type="button" className="dc-action" onClick={edit}>
              <CodeXml size={16} />
              {zh ? "编辑视图" : "Edit view"}
            </button>
          ))}
      </div>
      <div className="dc-studio" data-edit={!!editing || undefined}>
        {editing && (
          <div className="dc-code">
            <div className="dc-tools">
              <strong>HTML</strong>
              <button
                type="button"
                className="dc-action"
                onClick={() => input.current?.click()}
              >
                <Upload size={14} />
                {zh ? "导入" : "Import"}
              </button>
              <input
                ref={input}
                hidden
                type="file"
                accept=".html,.htm,text/html"
                onChange={(event) => {
                  void load(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
              <button
                type="button"
                className="dc-action"
                disabled={!valid}
                onClick={() => {
                  setPreview(editing);
                  reload();
                }}
              >
                {zh ? "预览" : "Preview"}
              </button>
            </div>
            <textarea
              aria-label="HTML"
              value={editing.html}
              spellCheck={false}
              maxLength={maxCustomSource}
              onChange={(event) =>
                setDraft({ ...editing, html: event.target.value })
              }
              onKeyDown={(event) => {
                event.stopPropagation();
                if (
                  (event.metaKey || event.ctrlKey) &&
                  event.key === "Enter" &&
                  valid
                ) {
                  setPreview(editing);
                  reload();
                }
              }}
            />
            <p>
              {shortcutText(zh
                ? "只读数据 · 标题始终可用。勾选要传入的列，点击预览或按 ⌘ Enter 运行。"
                : "Read-only data. Titles are included. Choose fields, then preview or press ⌘ Enter.", appleKeys)}
            </p>
            <code>
              window.columns · window.records[i].title ·
              window.records[i].values
            </code>
            <div className="dc-fields">
              {available.map((p) => {
                const selected = editing.fields.includes(p.id);
                return (
                  <label key={p.id}>
                    <input
                      type="checkbox"
                      checked={selected}
                      disabled={!selected && editing.fields.length >= 24}
                      onChange={() =>
                        setDraft({
                          ...editing,
                          fields: selected
                            ? editing.fields.filter((id) => id !== p.id)
                            : [...editing.fields, p.id],
                        })
                      }
                    />
                    {p.name}
                  </label>
                );
              })}
            </div>
            <button
              type="button"
              className="dc-action"
              onClick={() => setDraft({ ...editing, html: customExample(zh) })}
            >
              {zh ? "载入示例" : "Load example"}
            </button>
          </div>
        )}
        <div className="dc-preview">
          <HTMLView
            key={revision}
            source={source}
            svg={false}
            initial={null}
            streaming={false}
            zh={zh}
            change={() => {}}
            title={zh ? "自定义视图" : "Custom view"}
          />
        </div>
      </div>
    </section>
  );
}
