"use client";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { desktopLabel } from "@/lib/desktop-locale";
import { TAB_ICONS, type SidebarTab } from "@/lib/sidebar-tabs";
import { ICONS, tabName } from "./tab-content";
import { useSidebarEditor } from "./sidebar-context";

export function TabIdentity({
  tab,
  onChange,
  readOnly,
}: {
  tab: SidebarTab;
  onChange: (next: SidebarTab) => void;
  readOnly?: boolean;
}) {
  const { locale, busy } = useSidebarEditor();
  const t = (text: string) => desktopLabel(locale, text);
  const Icon = ICONS[tab.icon];
  const [icons, setIcons] = useState(false);
  return (
    <div className="sidebar-editor-name">
      <Popover open={icons} onOpenChange={setIcons}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={busy || readOnly}
            className="focus-ring inline-flex items-center gap-0.5 rounded-control p-1.5 enabled:hover:bg-surface-2"
            aria-label={t("Tab icon")}
          >
            <Icon size={17} />
            {!readOnly && <ChevronDown size={12} className="text-muted" />}
          </button>
        </PopoverTrigger>
        <PopoverContent
          className="grid w-fit grid-cols-4 gap-0.5 p-1.5"
          aria-label={t("Tab icon")}
        >
          {TAB_ICONS.map((key) => {
            const Symbol = ICONS[key];
            return (
              <button
                type="button"
                className="shell-icon focus-ring aria-pressed:bg-surface-2"
                key={key}
                onClick={() => {
                  onChange({ ...tab, icon: key });
                  setIcons(false);
                }}
                aria-label={t(key[0].toUpperCase() + key.slice(1))}
                aria-pressed={key === tab.icon}
              >
                <Symbol size={17} />
              </button>
            );
          })}
        </PopoverContent>
      </Popover>
      <input
        type="text"
        maxLength={40}
        className="min-w-0 flex-1 bg-transparent px-1 text-sm font-medium outline-none"
        readOnly={readOnly || busy}
        aria-label={t("Tab name")}
        aria-invalid={!tab.name.trim()}
        placeholder={t("Tab name")}
        value={tabName(tab, locale)}
        onChange={(e) => onChange({ ...tab, name: e.target.value })}
      />
    </div>
  );
}
