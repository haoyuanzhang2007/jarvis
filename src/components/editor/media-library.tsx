"use client";

import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { pictureLibraryAction } from "@/server/actions/media-library";

type Page = Awaited<ReturnType<typeof pictureLibraryAction>>;
type Item = Page["items"][number];

export function MediaLibrary({
  workspaceId,
  gif,
  zh,
  choose,
  upload,
}: {
  workspaceId: string;
  gif: boolean;
  zh: boolean;
  choose: (item: Item) => void;
  upload: () => void;
}) {
  const [query, setQuery] = useState("");
  const [after, setAfter] = useState<string | null>(null);
  const [page, setPage] = useState<Page>({ items: [], next: null });
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [rev, setRevision] = useState(0);
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(
      () => {
        void pictureLibraryAction(workspaceId, gif, query, after).then(
          (reply) => {
            if (!live) return;
            setPage((prev) =>
              after
                ? { items: [...prev.items, ...reply.items], next: reply.next }
                : reply,
            );
            setLoading(false);
            if (!after && grid.current) grid.current.scrollTop = 0;
          },
          () => {
            if (live) {
              setFailed(true);
              setLoading(false);
            }
          },
        );
      },
      query && !after ? 160 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [workspaceId, query, gif, after, rev]);
  const placeholder = zh
    ? gif
      ? "搜索工作区中的 GIF…"
      : "搜索工作区图片…"
    : gif
      ? "Search workspace GIFs…"
      : "Search workspace images…";
  return (
    <div className="media-library">
      <label>
        <Search size={16} />
        <input
          type="search"
          value={query}
          maxLength={160}
          placeholder={placeholder}
          aria-label={placeholder}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter" && page.items[0] && !loading) {
              event.preventDefault();
              choose(page.items[0]);
            }
            if (event.key === "ArrowDown") {
              event.preventDefault();
              grid.current?.querySelector("button")?.focus();
            }
          }}
          onChange={(event) => {
            setQuery(event.target.value);
            setAfter(null);
            setLoading(true);
            setFailed(false);
            setPage({ items: [], next: null });
          }}
        />
      </label>
      <div
        ref={grid}
        className="media-library-grid scrollbar-thin"
        aria-busy={loading}
      >
        {page.items.map((item) => (
          <button
            type="button"
            key={item.id}
            title={item.name}
            aria-label={item.name}
            className="focus-ring"
            onClick={() => choose(item)}
          >
            {/* Local, authenticated, opaque file paths. Avoid proxying the user's
              private image through Next's public image optimizer. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img loading="lazy" decoding="async" src={item.url} alt="" />
          </button>
        ))}
        {loading &&
          Array.from({ length: 4 }, (_, i) => (
            <i className="notion-skeleton" key={i} />
          ))}
        {!loading && failed ? (
          <button
            type="button"
            className="media-library-more"
            onClick={() => {
              setLoading(true);
              setFailed(false);
              setRevision((n) => n + 1);
            }}
          >
            {zh ? "加载失败，点按重试" : "Couldn’t load images. Try again"}
          </button>
        ) : !loading && page.next ? (
          <button
            type="button"
            className="media-library-more"
            onClick={() => {
              setLoading(true);
              setAfter(page.next);
            }}
          >
            {zh ? "显示更多" : "Show more"}
          </button>
        ) : (
          !loading &&
          !page.items.length && (
            <div className="media-library-empty">
              <span role="status">
                {query.trim()
                  ? zh
                    ? "未找到匹配项"
                    : "No matches"
                  : gif
                    ? zh
                      ? "工作区里还没有 GIF"
                      : "No GIFs in this workspace yet"
                    : zh
                      ? "工作区里还没有图片"
                      : "No images in this workspace yet"}
              </span>
              <button type="button" onClick={upload}>
                {zh ? "上传文件" : "Upload file"}
              </button>
            </div>
          )
        )}
      </div>
    </div>
  );
}
