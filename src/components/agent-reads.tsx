"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ChevronRight,
  Database,
  FileText,
  MessageSquare,
  Paperclip,
  Search,
  Zap,
} from "lucide-react";
import type { AgentRead } from "@/lib/agent-changes";
import { activitySummary } from "@/lib/agent-verbs";

function readLabel(item: AgentRead, zh: boolean) {
  if (item.title) {
    if (item.name === "read_skill") return zh ? "已使用技能" : "Used skill";
    if (item.name === "query_database_view")
      return zh ? "已查看视图" : "Read view";
    if (item.name === "get_database_schema")
      return zh ? "已查看属性" : "Checked properties in";
    return zh ? "已读取" : "Read";
  }
  return activitySummary([item.name], zh);
}

function readIcon(name: string) {
  if (name === "read_skill") return Zap;
  if (name.includes("file") || name.includes("attachment")) return Paperclip;
  if (name.includes("database")) return Database;
  if (name.includes("comment")||name==="read_discussion") return MessageSquare;
  return name.startsWith("list_") || name.includes("search")
    ? Search
    : FileText;
}

export function AgentReads({
  reads,
  slug,
  zh,
}: {
  reads: AgentRead[];
  slug: string;
  zh: boolean;
}) {
  const [open, setOpen] = useState(false);
  const summary = reads.find((item) => item.name === "read_skill") ?? reads[0];
  if (!summary) return null;
  const title = [readLabel(summary, zh), summary.title]
    .filter(Boolean)
    .join(" ");
  const count = reads.length;
  if (count === 1 && !summary.pageId)
    return (
      <span className="agent-read-caption truncate" title={title}>
        {title}
      </span>
    );
  return (
    <div className="agent-reads" data-open={open}>
      <button
        type="button"
        className="focus-ring"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="truncate" title={title}>
          {title}
        </span>
        {count > 1 && (
          <span className="shrink-0">
            {zh ? `等 ${count} 项` : `+ ${count - 1} more`}
          </span>
        )}
        <ChevronRight aria-hidden />
      </button>
      <div className="agent-read-fold" inert={!open}>
        <ol>
          {reads.map((item, index) => {
            const Icon = readIcon(item.name);
            const caption =
              item.title || (item.pageId ? (zh ? "无标题" : "Untitled") : "");
            return (
              <li key={index}>
                <Icon aria-hidden />
                <span className="shrink-0">{readLabel(item, zh)}</span>
                {item.pageId && /^[\w-]{1,128}$/.test(item.pageId) ? (
                  <Link
                    className="focus-ring truncate"
                    title={caption}
                    href={
                      "/w/" +
                      slug +
                      "/" +
                      item.pageId +
                      (item.viewId
                        ? "?v=" + encodeURIComponent(item.viewId)
                        : "")
                    }
                  >
                    {caption}
                  </Link>
                ) : caption ? (
                  <span className="truncate" title={caption}>
                    {caption}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
