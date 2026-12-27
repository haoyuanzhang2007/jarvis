"use client";

import { Check, ChevronRight, ImageIcon, LayoutGrid } from "lucide-react";
import type { ReactNode } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import type { ViewConfig } from "@/lib/database-query";
import type { GalleryLayout, GallerySource } from "@/lib/gallery-layout";
import type { DBProperty } from "./database-types";

export function Choice({ label, icon, options, value, change }: {
  label: string;
  icon?: ReactNode;
  options: { id: string; name: string }[];
  value: string;
  change: (next: string) => void;
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" className="db-settings-link focus-ring" aria-label={label}>
          {icon}{label}
          <span className="ms-auto max-w-30 truncate">{options.find(o => o.id === value)?.name}</span>
          <ChevronRight />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="left" align="start" aria-label={label} className="max-h-80 min-w-48 overflow-y-auto">
        {options.map(o => (
          <DropdownMenuItem key={o.id} onSelect={() => change(o.id)}>
            <span className="max-w-48 flex-1 truncate">{o.name}</span>
            {value === o.id && <Check size={16} aria-hidden />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Per-view choices. Changing a crop or title setting never edits the page. */
export function GallerySettings({ config, properties, onChange, locale, board }: {
  board?: boolean;
  config: ViewConfig;
  properties: DBProperty[];
  onChange: (patch: Partial<ViewConfig>) => void;
  locale: string;
}) {
  const zh = locale.startsWith("zh");
  const layout = config.gallery ?? {};
  const patch = (next: GalleryLayout) => onChange({ gallery: { ...layout, ...next } });
  const media = properties.filter(p => p.type === "FILES" || p.type === "URL");
  const property = media.find(p => p.id === config.previewPropertyId);
  const source = property ? "prop:" + property.id : layout.source ?? (board ? "none" : "auto");
  return (
    <div className="db-gallery-settings">
      <hr />
      <Choice label={zh ? "卡片预览" : "Card preview"} icon={<ImageIcon />} value={source}
        options={[
          { id: "auto", name: zh ? "自动" : "Automatic" },
          { id: "none", name: zh ? "无" : "None" },
          { id: "cover", name: zh ? "页面封面" : "Page cover" },
          { id: "content", name: zh ? "页面内容" : "Page content" },
          ...media.map(p => ({ id: "prop:" + p.id, name: p.name })),
        ]}
        change={id => onChange({
          gallery: { ...layout, source: id.startsWith("prop:") ? "auto" : id as GallerySource },
          previewPropertyId: id.startsWith("prop:") ? id.slice(5) : null,
        })} />
      <Choice label={zh ? "卡片大小" : "Card size"} icon={<LayoutGrid />} value={config.cardSize ?? "medium"}
        options={[
          { id: "small", name: zh ? "小" : "Small" },
          { id: "medium", name: zh ? "中" : "Medium" },
          { id: "large", name: zh ? "大" : "Large" },
        ]} change={cardSize => onChange({ cardSize })} />
      {source !== "none" && <Switch size="sm" label={zh ? "适应图片" : "Fit image"}
        checked={!!layout.fit} onCheckedChange={fit => patch({ fit })} />}
      <Switch size="sm" label={zh ? "显示页面名称" : "Show page name"}
        checked={!layout.hideTitle} onCheckedChange={show => patch({ hideTitle: !show })} />
      {!layout.hideTitle && <Switch size="sm" label={zh ? "显示页面图标" : "Show page icon"}
        checked={!layout.hideIcon} onCheckedChange={show => patch({ hideIcon: !show })} />}
      <Switch size="sm" label={zh ? "自动换行" : "Wrap all properties"}
        checked={!!layout.wrap} onCheckedChange={wrap => patch({ wrap })} />
    </div>
  );
}

