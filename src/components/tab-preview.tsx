"use client";

import { useTabPreferences } from "./tab-preferences";
import * as Tip from "@radix-ui/react-tooltip";
import { useEffect, useState, type ReactElement } from "react";
import { PageGlyph } from "./page-glyph";
import { safeAction } from "@/lib/actions-client";
import { Z } from "@/lib/design-tokens";
import { formatObjectPosition } from "@/lib/cover-position";
import { coverCss, decodeCover } from "@/lib/page-cover";
import { t } from "@/lib/i18n";
import type { PageTreeNode } from "@/server/queries";
import { getTabPreviewAction } from "@/server/actions/pages";

// Mount only when the dwell delay elapses. A new hover checks permissions
// again instead of retaining private excerpts in a shared or persistent cache.
function Peek({ node, locale }: { node: PageTreeNode; locale: string }) {
  const [text, setText] = useState<string | null>(null);
  const title = node.title.trim() || t(locale, "untitled");
  const database = node.type === "DATABASE";
  const cover = decodeCover(node.coverUrl ?? null);
  const image =
    cover &&
    (cover.value.type === "gradient" || /^\/(?!\/)/.test(cover.value.url ?? ""))
      ? coverCss(cover.value)
      : null;
  const zh = locale.startsWith("zh");
  useEffect(() => {
    if (database) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void safeAction(() => getTabPreviewAction(node.id), { retries: 0 }).then(
        (result) => {
          if (active)
            setText(
              result.ok && typeof result.value === "string" ? result.value : "",
            );
        },
      );
    }, 50);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [node.id, database]);
  return (
    <>
      {image && (
        <div
          className="tab-peek-cover"
          style={{
            backgroundImage: image,
            backgroundPosition: formatObjectPosition(cover!.position),
          }}
        />
      )}
      <div className="tab-peek-body">
        <div className="tab-peek-title">
          <PageGlyph icon={node.icon} type={node.type} />
          <span>{title}</span>
        </div>
        {database ? (
          <div className="tab-peek-views">
            {node.views?.map((view) => (
              <span key={view.id}>{view.name}</span>
            ))}
            {!node.views?.length && (zh ? "数据库" : "Database")}
          </div>
        ) : text === null ? (
          <div aria-hidden className="tab-peek-loading">
            <i />
            <i />
            <i />
          </div>
        ) : text ? (
          <div className="tab-peek-text">{text}</div>
        ) : null}
      </div>
    </>
  );
}

export function TabPreview({
  node,
  children,
  locale,
}: {
  node: PageTreeNode;
  locale: string;
  children: ReactElement;
}) {
  const { preview } = useTabPreferences();
  if (!preview||node.assistant) return children;
  return (
    <Tip.Root delayDuration={430} disableHoverableContent>
      <Tip.Trigger asChild>{children}</Tip.Trigger>
      <Tip.Portal>
        <Tip.Content
          className="tab-peek"
          side="bottom"
          align="start"
          sideOffset={5}
          collisionPadding={10}
          style={{ zIndex: Z.tooltip }}
          aria-label={node.title || t(locale, "untitled")}
        >
          <Peek node={node} locale={locale} />
        </Tip.Content>
      </Tip.Portal>
    </Tip.Root>
  );
}
