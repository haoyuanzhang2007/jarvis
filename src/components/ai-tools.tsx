"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Files,
  FilePenLine,
  Sparkles,
  Table2,
  Undo2,
  Zap,
} from "lucide-react";
import {
  autofillColumnsAction,
  autofillRowsAction,
} from "@/server/actions/ai-autofill";
import { safeAction } from "@/lib/actions-client";
import { Select } from "./ui/select";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { useAutofill } from "./use-autofill";

type Props = { workspaceId: string; slug: string; locale: string };
type Column = Awaited<ReturnType<typeof autofillColumnsAction>>[number];
type Rows = Awaited<ReturnType<typeof autofillRowsAction>>;

export function AgentTools({ locale, slug }: Pick<Props, "locale" | "slug">) {
  const zh = locale.startsWith("zh");
  return (
    <section className="agent-tools-list">
      <h2>{zh ? "智能体" : "Agent"}</h2>
      <p>
        {zh
          ? "在聊天框选择「智能体」直接编辑，选择「只读问答」仅读取内容。使用「来源」限制本次聊天的范围。"
          : "Choose Agent in chat to edit, or Ask for read-only answers. Use Sources to choose what this chat can access."}
      </p>
      <ul>
        {[
          {
            icon: FilePenLine,
            label: zh ? "页面和内容块" : "Pages and blocks",
            description: zh
              ? "搜索、写作、调整排版、移动和添加评论"
              : "Search, write, format, move and comment",
          },
          {
            icon: Table2,
            label: zh ? "数据库" : "Databases",
            description: zh
              ? "编辑记录、属性、视图和模板"
              : "Edit records, properties, views and templates",
          },
          {
            icon: Files,
            label: zh ? "本地文件" : "Local files",
            description: zh
              ? "只处理你从 Mac 添加的文件。可编辑文本、表格和部分 Office 文件。"
              : "Only files you attach from your Mac. Edit text, tables and supported Office files.",
          },
          {
            icon: Undo2,
            label: zh ? "撤销修改" : "Undo edits",
            description: zh
              ? "从聊天的改动记录中撤销。后续编辑过的内容不会被覆盖。"
              : "Undo from the chat’s change list. Later edits are protected.",
          },
        ].map((item) => (
          <li key={item.label}>
            <item.icon aria-hidden />
            <div>
              <strong>{item.label}</strong>
              <p>{item.description}</p>
            </div>
          </li>
        ))}
      </ul>
      <Link
        href={`/w/${slug}/library?tab=skills`}
        className="agent-tool-link focus-ring"
      >
        <Zap aria-hidden />
        {zh ? "管理技能" : "Manage skills"}
        <ArrowUpRight aria-hidden />
      </Link>
    </section>
  );
}

export function AutofillTools({ workspaceId, locale, slug }: Props) {
  const zh = locale.startsWith("zh");
  const [columns, setColumns] = useState<Column[]>();
  const [field, setField] = useState("");
  const [records, setRecords] = useState<Rows>();
  const [row, setRow] = useState("");
  const [value, setValue] = useState<{
    rowId: string;
    field: string;
    text: string;
  }>();
  const {run} = useAutofill(workspaceId, locale, (_, change) => {
    const text = (change.after as { text?: string } | null)?.text || "";
    setValue({ rowId: change.rowId, field, text });
  });
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [error, setError] = useState("");
  const [retry, reload] = useState(0);
  const [large, setLarge] = useState(false);
  const selected = columns?.find((c) => c.id === field);
  const chosen = records?.rows.some((r) => r.id === row);
  const dbLink = selected ? `/w/${slug}/${selected.databaseId}` : null;
  const loading = !!field && !records;

  useEffect(() => {
    let alive = true;
    void safeAction(() => autofillColumnsAction(workspaceId)).then((result) => {
      if (!alive) return;
      if (!result.ok) return setError(result.error);
      setColumns(result.value);
      setField((current) =>
        result.value.some((c) => c.id === current)
          ? current
          : result.value.length === 1
            ? result.value[0].id
            : "",
      );
    });
    return () => {
      alive = false;
    };
  }, [workspaceId, retry]);

  useEffect(() => {
    if (!field) return;
    let alive = true;
    const timer = setTimeout(
      () => {
        void safeAction(() =>
          autofillRowsAction(workspaceId, field, page * 100, query),
        ).then((result) => {
          if (!alive) return;
          if (!result.ok) return setError(result.error);
          setRecords(result.value);
          if (result.value.more) setLarge(true);
        });
      },
      query ? 180 : 0,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [field, query, page, workspaceId, retry]);

  const reset = () => {
    setRecords(undefined);
    setRow("");
    setValue(undefined);
    setError("");
  };
  const empty = columns?.length === 0;
  return (
    <section className="autofill-tool">
      <div className="autofill-tool-heading">
        <h2>{zh ? "AI 自动填充" : "AI autofill"}</h2>
        {dbLink && (
          <Link className="agent-tool-link focus-ring" href={dbLink}>
            {selected?.database || (zh ? "未命名" : "Untitled")}
            <ArrowUpRight aria-hidden />
          </Link>
        )}
      </div>
      <p>
        {empty
          ? zh
            ? "在数据库中添加「AI 自动填充」属性，即可根据页面内容提取摘要、待办或翻译。"
            : "Add an AI autofill property to a database to summarize a page, extract action items or translate text."
          : zh
            ? "根据记录的正文、标题和其他属性，生成并保存一个单元格的内容。"
            : "Fill one cell using the record’s page, title and other properties."}
      </p>
      {error && (
        <p role="alert">
          {error}{" "}
          <button
            type="button"
            className="underline"
            onClick={() => {
              reset();
              reload((x) => x + 1);
            }}
          >
            {zh ? "重试" : "Try again"}
          </button>
        </p>
      )}
      {!error && !columns && (
        <p role="status">{zh ? "正在读取数据库…" : "Loading databases…"}</p>
      )}
      {!empty && columns && (
        <>
          <div className="autofill-pickers">
            <div>
              <label htmlFor="autofill-prop">{zh ? "属性" : "Property"}</label>
              <Select
                id="autofill-prop"
                disabled={busy}
                locale={locale}
                searchable
                options={columns.map((c) => ({
                  value: c.id,
                  label: c.name,
                  description: c.database || (zh ? "未命名" : "Untitled"),
                  keywords: [c.database],
                }))}
                value={field}
                placeholder={zh ? "选择属性" : "Choose a property"}
                onChange={(id) => {
                  reset();
                  setField(id);
                  setPage(0);
                  setQuery("");
                  setLarge(false);
                }}
              />
            </div>
            <div>
              <label htmlFor="autofill-record">{zh ? "记录" : "Record"}</label>
              <Select
                id="autofill-record"
                locale={locale}
                value={row}
                loading={loading}
                disabled={busy || !selected || loading}
                searchable
                onChange={(next) => {
                  setRow(next);
                  setValue(undefined);
                }}
                options={
                  records?.rows.map((r) => ({
                    value: r.id,
                    label: r.title || (zh ? "未命名" : "Untitled"),
                  })) ?? []
                }
                placeholder={
                  loading
                    ? zh
                      ? "正在读取…"
                      : "Loading…"
                    : records && !records.rows.length
                      ? zh
                        ? "无可用记录"
                        : "No available records"
                      : zh
                        ? "选择记录"
                        : "Choose a record"
                }
              />
            </div>
          </div>
          {large && (
            <div className="autofill-pagination">
              <Input
                size="sm"
                aria-label={zh ? "搜索全部记录" : "Search all records"}
                placeholder={zh ? "搜索全部记录" : "Search all records"}
                value={query}
                maxLength={200}
                disabled={busy}
                onChange={(e) => {
                  reset();
                  setPage(0);
                  setQuery(e.target.value);
                }}
              />
              <Button
                variant="ghost"
                size="sm"
                disabled={busy || loading || !page}
                onClick={() => {
                  reset();
                  setPage((p) => p - 1);
                }}
              >
                {zh ? "上一页" : "Previous"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy || !records?.more}
                onClick={() => {
                  reset();
                  setPage((p) => p + 1);
                }}
              >
                {zh ? "下一页" : "Next"}
              </Button>
            </div>
          )}
          {selected && (
            <p className="autofill-instructions">
              {selected.ready
                ? selected.prompt
                : zh
                  ? "请在数据库属性设置里填写提示词。"
                  : "Add instructions in the database’s property settings."}
            </p>
          )}
          <Button
            variant="secondary"
            size="sm"
            loading={busy}
            disabled={!selected?.ready || !chosen || busy}
            onClick={async () => {
              if (!selected || !chosen || busy) return;
              setBusy(true);
              try {
                const text = await run(row, field, selected.name);
                if (text !== undefined) setValue({ rowId: row, field, text });
              } finally {
                setBusy(false);
              }
            }}
          >
            <Sparkles aria-hidden className="size-4" />
            {zh ? "运行自动填充" : "Run autofill"}
          </Button>
          {value?.rowId === row && value.field === field && (
            <output className="autofill-output" aria-live="polite">
              <span>{zh ? "单元格内容" : "Cell value"}</span>
              {value.text || (zh ? "空" : "Empty")}
            </output>
          )}
        </>
      )}
    </section>
  );
}
