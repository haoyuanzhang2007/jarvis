"use client";
import {
  ArrowDown,ChartNoAxesCombined,ListFilter,
  ArrowUp,
  ArrowUpDown,
  Check,
  CornerUpRight,
  Ellipsis,
  Hash,
  Plus,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  addSidebarTab,
  blankSidebarTab,
  displayFor,
  isSection,
  MAX_SIDEBAR_TABS,
  moveSidebarItem,
  reorderItems,
  replaceSidebarTab,
  SECTION_LIMITS,
  setShortcut,
  visibleItems,
  type SidebarTab,
  type SectionDisplay,
} from "@/lib/sidebar-tabs";
import {useRouter} from "next/navigation";
import { desktopLabel } from "@/lib/desktop-locale";
import { useSidebarEditor } from "./sidebar-context";
import { ICONS, tabName } from "./tab-content";

export function SidebarItemOptions({
  id,
  name,
  editing,
  onChange,
  source,
  items,
  preset = false,
}: {
  id: string;
  name: string;
  editing?: boolean;
  onChange?: (tab: SidebarTab) => void;
  source?: SidebarTab;
  items?: string[];
  preset?: boolean;
}) {
  const {
    workspace,layout,
    tab: current,
    sample,
    busy,
    edit,
    locale,
    customize,
    hasTeamspaces,
    activate,
    guest,
  } = useSidebarEditor();
  const t = (key: string) => desktopLabel(locale, key);
  const router=useRouter();
  const tab = source ?? current;
  const section = isSection(id);
  const group =
    items ??
    visibleItems(tab).filter(
      (i) => isSection(i) === section && (i !== "teamspaces" || hasTeamspaces),
    );
  const index = group.indexOf(id);
  const options = displayFor(tab, id);
  const sortable = id === "private";
  const limited =
    [
      "favorites",
      "private",
      "chats",
      "pinnedChats",
      "meetingNotes",
      "recents",
      "subpages",
      "agents",
      "agenda",
    ].includes(id) || id.startsWith("rows/");
  function update(next: SidebarTab) {
    if (onChange) onChange(next);
    else edit(replaceSidebarTab(layout, next));
  }
  function set(settings: SectionDisplay) {
    update({
      ...tab,
      sections: {
        ...tab.sections,
        [id]: { ...tab.sections?.[id], ...settings },
      },
    });
  }
  function move(target?: string) {
    const nextTab = target ?? crypto.randomUUID();
    const base = target
      ? layout
      : addSidebarTab(layout, blankSidebarTab(nextTab, name.slice(0, 40)));
    const next = moveSidebarItem(base, id, tab.id, nextTab);
    if (next === base) {
      toast.error(t("This tab can't accept another item"));
      return;
    }
    edit(next);
    if (!target) activate(nextTab);
  }
  const trigger = t("More actions") + " · " + name;
  // The live sidebar and a preset preview can show the same section.
  // Use the data identity instead of a streamed React tree position.
  const surface = editing ? (preset ? "preset" : "edit") : sample?.tab === tab ? "preview" : "panel";
  const triggerId = `sidebar-item-${surface}-${tab.id}-${id}`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild id={triggerId}>
        <button
          type="button"
          aria-label={trigger}
          className="side-row-option focus-ring"
          disabled={busy}
        >
          {editing ? <SlidersHorizontal /> : <Ellipsis />}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="side-options"
        aria-labelledby={triggerId}
        sideOffset={3}
      >
        {id==="chats"&&<>
          {!editing&&<DropdownMenuItem onSelect={()=>router.push("/w/"+workspace.slug+"/insights")}>
            <ChartNoAxesCombined/>{t("Insights")}
          </DropdownMenuItem>}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger><ListFilter/>{t("Filter")}
              <small>{t(options.chatFilter==="archived"?"Archived chats":options.chatFilter==="agents"?"Agent chats":"All chats")}</small>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="side-options">
              {(["all","agents","archived"] as const).map(filter=><DropdownMenuItem key={filter} onSelect={()=>set({chatFilter:filter})}>
                {t(filter==="all"?"All chats":filter==="agents"?"Agent chats":"Archived chats")}
                {(options.chatFilter??"all")===filter&&<Check className="ms-auto"/>}
              </DropdownMenuItem>)}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </>}
        {sortable && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <ArrowUpDown />
              {t("Sort")}
              <small>
                {t(options.sort === "manual" ? "Manual" : "Last edited")}
              </small>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="side-options">
              {(["manual", "edited"] as const).map((order) => (
                <DropdownMenuItem
                  key={order}
                  onSelect={() => set({ sort: order })}
                >
                  {t(order === "manual" ? "Manual" : "Last edited")}
                  {options.sort === order && <Check className="ms-auto" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        {limited && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Hash />
              {t("Show")}
              <small>{options.limit}</small>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="side-options">
              {SECTION_LIMITS.map((n) => (
                <DropdownMenuItem key={n} onSelect={() => set({ limit: n })}>
                  {n}
                  {locale.startsWith("zh") ? " 项" : " items"}
                  {options.limit === n && <Check className="ms-auto" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        {(limited || sortable) &&
          !((preset || guest) && group.length === 1 && editing) && (
            <DropdownMenuSeparator />
          )}
        {index > 0 && (
          <DropdownMenuItem
            onSelect={() => update(reorderItems(tab, id, group[index - 1]))}
          >
            <ArrowUp />
            {t("Move up")}
          </DropdownMenuItem>
        )}
        {index >= 0 && index < group.length - 1 && (
          <DropdownMenuItem
            onSelect={() => update(reorderItems(tab, id, group[index + 1]))}
          >
            <ArrowDown />
            {t("Move down")}
          </DropdownMenuItem>
        )}
        {!preset && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <CornerUpRight />
              {t("Move to tab")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="side-options">
              {layout.tabs.map((other) => {
                const Icon = ICONS[other.icon];
                return (
                  <DropdownMenuItem
                    key={other.id}
                    disabled={
                      other.id !== tab.id && visibleItems(other).includes(id)
                    }
                    onSelect={() => {
                      if (other.id !== tab.id) move(other.id);
                    }}
                  >
                    <Icon />
                    <span className="truncate">{tabName(other, locale)}</span>
                    {other.id === tab.id && <Check className="ms-auto" />}
                  </DropdownMenuItem>
                );
              })}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={layout.tabs.length >= MAX_SIDEBAR_TABS}
                onSelect={() => move()}
              >
                <Plus />
                {t("New tab")}
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        {(!editing || preset) && (
          <DropdownMenuItem
            onSelect={() => update(setShortcut(tab, id, false))}
          >
            <X />
            {t(section ? "Remove section" : "Remove shortcut")}
          </DropdownMenuItem>
        )}
        {!editing && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={customize}>
              <SlidersHorizontal />
              {t("Customize sidebar")}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
