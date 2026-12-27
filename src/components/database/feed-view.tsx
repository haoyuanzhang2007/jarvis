"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { Plus, SmilePlus } from "lucide-react";
import { PageGlyph } from "../page-glyph";
import { EmojiPicker } from "../ui/emoji-picker";
import { formatCell, type QueryProperty } from "@/lib/database-query";
import { formatRelativeTime } from "@/lib/i18n-format";
import { t } from "@/lib/i18n";
import type { FeedView } from "@/lib/dashboard";
import type { DBProperty, DBRow } from "./database-types";
import { recordComment, RowMenuTrigger } from "./row-discussions";

/** A personal annotation is local to this profile. Never manufacture an empty
 * comment just to hold a reaction, or notify the authors of other pages. */
function FeedReactions({ viewer, rowId, locale }: { viewer: string; rowId: string; locale: string }) {
  const key = "latent:feed:" + viewer + ":" + rowId;
  const [items, setItems] = useState<string[]>([]);
  useEffect(() => {
    const read = () => {
      try {
        const raw: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
        if (Array.isArray(raw)) setItems(raw.filter(s => typeof s === "string" && s.length < 64).slice(-20));
      } catch { /* Only local annotations. */ }
    };
    read();
    const sync = (e: StorageEvent) => { if (e.key === key) read(); };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  const toggle = (emoji: string) => {
    const next = items.includes(emoji) ? items.filter(s => s !== emoji) : items.concat(emoji).slice(-20);
    setItems(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep for this session. */ }
  };
  return (
    <div className="feed-reactions">
      {items.map(s => <button key={s} type="button" aria-pressed="true" className="focus-ring"
        onClick={() => toggle(s)}>{s} <span>1</span></button>)}
      <EmojiPicker locale={locale} userId={viewer} storageKey="latent:emoji-frecency:reactions"
        triggerLabel={t(locale, "addReaction")} onSelect={toggle}
        trigger={({ open, toggle, label, controls }) => (
          <button type="button" className="focus-ring" onClick={toggle}
            aria-label={label} title={label} aria-expanded={open} aria-controls={controls}>
            <SmilePlus aria-hidden/>
          </button>
        )} />
    </div>
  );
}

function Initials({ name }: { name: string }) {
  return <span className="feed-initials" aria-hidden>{Array.from(name.trim())[0]?.toLocaleUpperCase() || "·"}</span>;
}

export default function Feed({
  rows, locale, workspaceSlug, properties, viewerId, viewerName, config, fields, computedFor, valueFor,
  add, load, pending,
}: {
  rows: DBRow[];
  locale: string;
  workspaceSlug: string;
  viewerId?: string;
  viewerName?: string;
  config: FeedView;
  properties: DBProperty[];
  fields?: string[];
  valueFor: (row: DBRow, property: string) => unknown;
  computedFor: (row: DBRow, property: DBProperty) => string | undefined;
  add?: () => void;
  load?: () => void;
  pending: boolean;
}) {
  const [count, show] = useState(config.limit as number);
  const zh = locale.startsWith("zh");
  const visible = fields?.length ? properties.filter(p => fields.includes(p.id)) : [];
  return (
    <section className="db-feed" aria-label={zh ? "动态" : "Feed"}>
      {rows.slice(0, count).map(row => {
        const author = row.createdByName || (zh ? "匿名" : "Anonymous");
        const title = row.title || t(locale, "untitled");
        const edited = row.updatedAt && row.createdAt && Date.parse(row.updatedAt) - Date.parse(row.createdAt) > 3000;
        return (
          <article className="feed-card" data-row-card={row.id} key={row.id} data-byline={config.byline}>
            <RowMenuTrigger row={row} locale={locale} />
            {config.byline && (
              <header>
                <Initials name={author} />
                <strong>{author}</strong>
                {row.createdAt && <time dateTime={row.createdAt} suppressHydrationWarning>
                  {formatRelativeTime(row.createdAt, { locale })}
                </time>}
                {edited && <span>{zh ? "（已编辑）" : "(Edited)"}</span>}
              </header>
            )}
            <a className="feed-story focus-ring" href={"/w/" + workspaceSlug + "/" + row.id} aria-label={title}>
              <h3>{config.icon && row.icon && <PageGlyph icon={row.icon} />}{title}</h3>
              {visible.length > 0 && <div className="feed-fields" data-wrap={config.wrap}>
                {visible.map(p => {
                  const text = computedFor(row, p) ?? formatCell(valueFor(row, p.id), p as QueryProperty);
                  return text ? <span key={p.id} title={p.name}>{text}</span> : null;
                })}
              </div>}
              {row.preview?.image && <Image unoptimized src={row.preview.image} width={700} height={380} style={{ width:"auto", height:"auto" }} alt="" loading="lazy" />}
              {row.preview?.text && <p>{row.preview.text}</p>}
            </a>
            {viewerId && <FeedReactions viewer={viewerId} rowId={row.id} locale={locale} />}
            <button type="button" className="feed-comment focus-ring" data-comment-trigger
              onClick={e => recordComment(e.currentTarget)}>
              <Initials name={viewerName || (zh ? "我" : "Me")} />
              {row.discussionCount
                ? zh ? row.discussionCount + " 条讨论" : row.discussionCount + (row.discussionCount === 1 ? " comment" : " comments")
                : t(locale, "addComment") + "…"}
            </button>
          </article>
        );
      })}
      {(count < rows.length || load) && <button type="button" className="feed-new focus-ring" disabled={pending}
        onClick={() => {
          if (count >= rows.length) load?.();
          show(count + config.limit);
        }}>{t(locale, pending ? "loading" : "loadMore")}</button>}
      {add && <button type="button" className="feed-new focus-ring" onClick={add}><Plus/>{t(locale, "newPage")}</button>}
    </section>
  );
}
