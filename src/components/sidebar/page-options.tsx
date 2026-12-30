"use client";
import { shortcutText, useIsMac } from "@/lib/use-is-mac";

import { useEffect, useState } from "react";
import {
  AppWindow,
  ArrowUpRight,
  Check,
  CircleArrowDown,
  CircleDot,
  Copy,
  CornerUpRight,
  FolderKanban,
  Link2,
  MessagesSquare,
  MoreHorizontal,
  PanelRight,
  Pencil,
  Plus,
  Star,
  Trash2,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { safeAction } from "@/lib/actions-client";
import { desktopLabel } from "@/lib/desktop-locale";
import { formatFooterTime } from "@/lib/actions-menu";
import { truncateEnd } from "@/lib/truncate";
import { useSidebar } from "./sidebar-context";
import { t } from "@/lib/i18n";
import {
  getPageEditedAction,
  type PageMenuData,
} from "@/server/actions/page-menu";
import type { PageTreeNode } from "@/server/queries";
import { openDocumentWindow } from "../use-document-tabs";
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubTrigger,
  ContextMenuSubContent,
} from "../ui/context-menu";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from "../ui/dropdown-menu";

type Destination = { id: string; name: string; icon: string | null };
type Summary = Pick<PageMenuData, "lastEditedBy" | "updatedAt" | "stats">;

function PageSummary({ id, locale }: { id: string; locale: string }) {
  const [info, setInfo] = useState<Summary>();
  useEffect(() => {
    let current = true;
    void safeAction(() => getPageEditedAction(id, true), { retries: 0 }).then(
      (outcome) => {
        if (!current || !outcome.ok) return;
        const value = outcome.value;
        if ("stats" in value && value.stats)
          setInfo({ ...value, stats: value.stats });
      },
    );
    return () => {
      current = false;
    };
  }, [id]);
  const zh = locale.startsWith("zh");
  return (
    <div className="tree-page-summary" aria-busy={!info}>
      <strong>{desktopLabel(locale, "Last edited")}</strong>
      {info ? (
        <>
          {info.lastEditedBy && (
            <span className="truncate">
              <i aria-hidden>{Array.from(info.lastEditedBy)[0]}</i>
              {info.lastEditedBy}
            </span>
          )}
          <time dateTime={info.updatedAt}>
            {zh
              ? new Date(info.updatedAt).toLocaleString("zh-CN", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })
              : formatFooterTime(info.updatedAt, new Date())}
          </time>
          <span>
            {zh
              ? info.stats.words + " 词，" + info.stats.chars + " 字符"
              : info.stats.words +
                (info.stats.words === 1 ? " word, " : " words, ") +
                info.stats.chars +
                (info.stats.chars === 1 ? " character" : " characters")}
          </span>
        </>
      ) : (
        <span className="notion-skeleton h-3 w-32 rounded" />
      )}
    </div>
  );
}

export type PageOptionAction =
  | "tab"
  | "peek"
  | "add"
  | "discuss"
  | "ticket"
  | "rename"
  | "favorite"
  | "duplicate"
  | "archive"
  | "move"
  | "project"
  | "teamspace";

export function PageOptions({
  context,
  node,
  href,
  locale,
  canEdit,
  projects,
  teamspaces,
  act,
}: {
  context: boolean;
  node: PageTreeNode;
  href: string;
  locale: string;
  canEdit: boolean;
  projects: readonly Destination[];
  teamspaces: readonly Destination[];
  act: (action: PageOptionAction, id?: string | null) => void;
}) {
  // Both triggers keep their native Radix positioning and keyboard behaviour.
  // Only the open menu mounts the stats request and the nested option lists.
  const Item = context ? ContextMenuItem : DropdownMenuItem;
  const Separator = context ? ContextMenuSeparator : DropdownMenuSeparator;
  const Sub = context ? ContextMenuSub : DropdownMenuSub;
  const Trigger = context ? ContextMenuSubTrigger : DropdownMenuSubTrigger;
  const Content = context ? ContextMenuSubContent : DropdownMenuSubContent;
  const l = (value: string) => desktopLabel(locale, value);
  const appleKeys = useIsMac();
  const key = (combo: string) => <kbd aria-hidden>{shortcutText(combo, appleKeys)}</kbd>;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        new URL(href, window.location.origin).href,
      );
      toast.success(l("Link copied"));
    } catch {
      toast.error(l("Could not copy link"));
    }
  };
  const local = useSidebar()?.local;
  return (
    <>
      <div className="tree-page-kind">
        {l(node.type === "DATABASE" ? "Database" : "Page")}
      </div>
      <Item onSelect={() => act("favorite")}>
        <Star fill={node.isFavorite ? "currentColor" : "none"} />
        {l(node.isFavorite ? "Remove from Favorites" : "Add to Favorites")}
      </Item>
      {local && (
        <>
          <Separator />
          <div
            className="tree-page-local"
            title={l("Pages on this computer are always available offline")}
          >
            <CircleArrowDown />
            {l("Available offline")}
            <Check />
          </div>
        </>
      )}
      {(!local || canEdit) && <Separator />}
      {!local && <Item onSelect={() => void copy()}>
        <Link2 />
        {l("Copy link")}
      </Item>}
      {canEdit && (
        <>
          <Item onSelect={() => act("duplicate")}>
            <Copy />
            {l("Duplicate")}
            {key("⌘D")}
          </Item>
          <Item onSelect={() => act("rename")}>
            <Pencil />
            {l("Rename")}
            {key("⌘⇧R")}
          </Item>
          <Item onSelect={() => act("move")}>
            <CornerUpRight />
            {l("Move to")}
            {key("⌘⇧P")}
          </Item>
          <Item onSelect={() => act("archive")} className="tree-page-trash">
            <Trash2 />
            {l("Move to Trash")}
          </Item>
        </>
      )}
      <Separator />
      <Item onSelect={() => act("tab")}>
        <ArrowUpRight />
        {l("Open in new tab")}
        {key("⌘⇧↩︎")}
      </Item>
      <Item onSelect={() => void openDocumentWindow(href, locale)}>
        <AppWindow />
        {l("Open in new window")}
      </Item>
      <Item onSelect={() => act("peek")}>
        <PanelRight />
        {l("Open in side peek")}
        {key(locale.startsWith("zh") ? "⌥单击" : "⌥Click")}
      </Item>
      {canEdit && (
        <Sub>
          <Trigger>
            <MoreHorizontal />
            {l("More")}
          </Trigger>
          <Content className="tree-page-extra">
            <Item onSelect={() => act("add")}>
              <Plus />
              {t(locale, "addSubPage")}
            </Item>
            <Item onSelect={() => act("discuss")}>
              <MessagesSquare />
              {l("Discuss in chat")}
            </Item>
            <Item onSelect={() => act("ticket")}>
              <CircleDot />
              {l("Create ticket from page")}
            </Item>
            {teamspaces.length > 0 && (
              <Sub>
                <Trigger>
                  <Users />
                  {l("Move to teamspace")}
                </Trigger>
                <Content>
                  {teamspaces.map((space) => (
                    <Item
                      key={space.id}
                      onSelect={() => act("teamspace", space.id)}
                    >
                      {space.icon}
                      <span className="truncate">
                        {truncateEnd(space.name, 40)}
                      </span>
                    </Item>
                  ))}
                  <Item onSelect={() => act("teamspace", null)}>
                    {l("None")}
                  </Item>
                </Content>
              </Sub>
            )}
            {projects.length > 0 && (
              <Sub>
                <Trigger>
                  <FolderKanban />
                  {l("Add to project")}
                </Trigger>
                <Content>
                  {projects.map((project) => (
                    <Item
                      key={project.id}
                      onSelect={() => act("project", project.id)}
                    >
                      {project.icon}
                      <span className="truncate">
                        {truncateEnd(project.name, 40)}
                      </span>
                    </Item>
                  ))}
                  <Item onSelect={() => act("project", null)}>
                    {l("Remove from project")}
                  </Item>
                </Content>
              </Sub>
            )}
          </Content>
        </Sub>
      )}
      <Separator />
      <PageSummary id={node.id} locale={locale} />
    </>
  );
}
