"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Title } from "@radix-ui/react-dialog";
import { ArrowDown, ArrowUp, Check, Copy, Download, ExternalLink, Maximize2, Search, Table2, X } from "lucide-react";
import { toast } from "sonner";
import { browserDownload, downloadResult } from "@/lib/agent-download-client";
import { isTauri } from "@tauri-apps/api/core";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import type { AgentChange } from "@/lib/agent-changes";
import { importIssue, nextOrder, tableData, tableExport, visibleRows, type AnswerTable, type TableOrder } from "@/lib/assistant-table";
import type { Inline } from "@/lib/markdown";

export type AssistantTableActions = {
  save?: (index: number) => void;
  origin?: { workspaceId: string; messageId: string; version: () => string };
  changes?: AgentChange[];
  pending?: boolean;
};

type Props = {
  block: AnswerTable;
  index: number;
  locale: string;
  slug?: string;
  actions: AssistantTableActions;
  renderCell: (nodes: Inline[], slug?: string) => ReactNode;
};

export function AssistantTable({ block, index, locale, slug, actions, renderCell }: Props) {
  const [order, setOrder] = useState<TableOrder>(null);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const uid = useId();
  const zh = locale.startsWith("zh");
  const data = tableData(block);
  const ids = visibleRows(data.rows, query, order, locale);
  const saved = actions.changes?.find(item => item.tableIndex === index && !item.undone);
  const label = zh ? "表格" : "Table";
  const count = ids.length === data.rows.length ? String(ids.length) : ids.length + " / " + data.rows.length;
  const rowCount = count + (zh ? " 行" : data.rows.length === 1 ? " row" : " rows");
  const find = zh ? "筛选表格" : "Filter table";
  const copyLabel = zh ? "复制可见行" : "Copy visible rows";
  const exportLabel = zh ? "导出可见行为 CSV" : "Download visible rows as CSV";
  const expandLabel = zh ? "展开表格" : "Expand table";
  const closeLabel = zh ? "收起表格" : "Close table";
  const issue = importIssue(data);
  const saveLabel = issue ? (zh ? "请先拆分表格再导入" : "Split the table into smaller parts to import it") :
    (zh ? "将全部行保存为数据库" : "Save all rows as a database");

  async function copy() {
    try {
      await navigator.clipboard.writeText(tableExport(data, ids, "\t"));
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error(zh ? "无法访问剪贴板" : "Clipboard unavailable");
    }
  }
  function download() {
    if (actions.origin && isTauri() && /^(Mac|Win)/i.test(navigator.platform)) {
      const { workspaceId, messageId, version } = actions.origin;
      void downloadResult(workspaceId, { kind: "table", messageId, version: version(), index, rows: ids });
      return;
    }
    const blob = new Blob(["\uFEFF", tableExport(data, ids, ",") + "\r\n"], { type: "text/csv;charset=utf-8" });
    const base = data.headers.slice(0, 2).join(" ").trim().replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 60);
    browserDownload(blob, (base || "Table") + ".csv");
  }

  function display(large: boolean) {
    const id = uid + (large ? "-full" : "-compact");
    const active = large === expanded;
    return (
      <div className="answer-table" data-expanded={large || undefined}>
        <div className="answer-table-tools">
          <Table2 aria-hidden />
          <span className="truncate" aria-live={active ? "polite" : "off"}>{rowCount}</span>
          <span className="flex-1" />
          <button type="button" title={find} aria-label={find} aria-expanded={search}
            aria-controls={search ? id + "-search" : undefined} onClick={() => {
              setSearch(!search);
              if (search) setQuery("");
            }}><Search /></button>
          <button type="button" title={copyLabel} aria-label={copyLabel} disabled={!ids.length} onClick={copy}>
            {copied ? <Check /> : <Copy />}
          </button>
          <button type="button" title={exportLabel} aria-label={exportLabel} disabled={!ids.length}
            onClick={download}><Download /></button>
          {large ? (
            <button type="button" title={closeLabel} aria-label={closeLabel} onClick={() => setExpanded(false)}><X /></button>
          ) : (
            <DialogTrigger asChild><button type="button" title={expandLabel} aria-label={expandLabel}><Maximize2 /></button></DialogTrigger>
          )}
        </div>
        {search && (
          <label className="answer-table-search" id={id + "-search"}>
            <Search aria-hidden />
            <input autoFocus={active} aria-label={find} placeholder={find} autoComplete="off" value={query}
              onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.key !== "Escape") return;
                event.stopPropagation();
                event.preventDefault();
                setSearch(false);
                setQuery("");
                event.currentTarget.closest(".answer-table")?.querySelector<HTMLButtonElement>("button")?.focus();
              }} />
            {query && <button type="button" aria-label={zh ? "清除筛选" : "Clear filter"}
              onClick={event => { setQuery(""); event.currentTarget.parentElement?.querySelector("input")?.focus(); }}>
              <X />
            </button>}
          </label>
        )}
        <div className="answer-table-scroll scrollbar-thin" tabIndex={0} role="region" aria-label={label}>
          <table aria-label={label}>
            <thead>
              <tr>{data.headers.map((name, i) => {
                const sorted = order?.column === i;
                const caption = name || (zh ? "列 " : "Column ") + (i + 1);
                const action = !sorted ? (zh ? "升序" : "Sort ascending")
                  : order.ascending ? (zh ? "降序" : "Sort descending") : (zh ? "取消排序" : "Clear sort");
                return (
                  <th key={i} scope="col" aria-sort={sorted ? order.ascending ? "ascending" : "descending" : undefined}>
                    <button type="button" onClick={() => setOrder(value => nextOrder(value, i))}
                      title={action} aria-label={caption + " · " + action}>
                      <span className="truncate">{caption}</span>
                      {sorted && (order.ascending ? <ArrowUp /> : <ArrowDown />)}
                    </button>
                  </th>
                );
              })}</tr>
            </thead>
            <tbody>{ids.map(row => (
              <tr key={row}>{data.rows[row].map((_, column) => (
                <td key={column} style={{ textAlign: block.align[column] ?? undefined }}>
                  {renderCell(block.rows[row][column] ?? [], slug)}
                </td>
              ))}</tr>
            ))}</tbody>
          </table>
          {!ids.length && <div className="answer-table-empty">{zh ? "没有匹配的行" : "No matching rows"}</div>}
        </div>
        {(saved?.pageId || actions.save) && (
          <div className="answer-table-save">
            {saved?.pageId ? (
              <Link href={"/w/" + slug + "/" + saved.pageId} onClick={() => setExpanded(false)}>
                <ExternalLink /><span className="truncate">{zh ? "打开数据库" : "Open database"}</span>
              </Link>
            ) : (
              <button type="button" title={saveLabel} disabled={actions.pending || !!issue} onClick={() => actions.save?.(index)}>
                <Table2 />{zh ? "保存为数据库" : "Save as database"}
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <Dialog open={expanded} onOpenChange={setExpanded}>
      {display(false)}
      {expanded && (
        <DialogContent className="answer-table-dialog" aria-describedby={undefined}
          onEscapeKeyDown={event => {
            if (search) { event.preventDefault(); setSearch(false); setQuery(""); }
          }}>
          <Title className="sr-only">{label}</Title>
          {display(true)}
        </DialogContent>
      )}
    </Dialog>
  );
}
