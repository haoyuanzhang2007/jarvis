"use client";

import dynamic from "next/dynamic";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { sourceNames, type SourcePreset } from "@/lib/database-sources";
import { desktopLabel } from "@/lib/desktop-locale";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEditorState, type Editor } from "@tiptap/react";
import { PanelTop, ArrowUpRight, CalendarDays, ClipboardList, Database, FileText, LayoutTemplate, Loader2, MoreHorizontal, NotebookPen, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useWorkspacePages } from "@/components/workspace-pages";
import { safeAction } from "@/lib/actions-client";
import { OPEN_BLOCK_PICKER } from "@/lib/editor-events";
import { t } from "@/lib/i18n";
import { TEMPLATES, type TemplateId } from "@/lib/templates";
import { startDatabaseAction } from "@/server/actions/pages";

const SourcePicker = dynamic(() => import("../database/source-picker").then(m => m.SourcePicker));

const templateIcons = { meeting: NotebookPen, tasks: ClipboardList, decision: FileText, weekly: CalendarDays };

function blank(editor: Editor) {
  const { doc } = editor.state;
  return doc.childCount === 1 && doc.firstChild?.type.name === "paragraph" && !doc.firstChild.content.size;
}

export function PageStarter({
  editor, locale, pageId, workspaceId, workspaceSlug, onWrite, flush, collaborative,
}: {
  editor: Editor;
  locale: string;
  pageId: string;
  workspaceId: string;
  workspaceSlug: string;
  onWrite: () => void;
  flush: () => Promise<boolean>;
  collaborative: boolean;
}) {
  const router = useRouter();
  const pages = useWorkspacePages();
  const page = pages.get(pageId);
  const empty = useEditorState({ editor, selector: ({ editor }) => blank(editor) });
  const [templates, setTemplates] = useState(false);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [picking, showPicker] = useState(false);
  if (!empty) return null;

  // A normal page with child notes can't become a table of those notes.
  const databaseAllowed = !collaborative && page?.type === "PAGE" &&
    (!page.parentId || pages.get(page.parentId)?.type === "PAGE") &&
    !Array.from(pages.values()).some(item => item.parentId === pageId);
  const changed = { error: locale.startsWith("zh") ? "页面已发生变更，请重试。" : "The page has changed. Try again." };
  const beginTable = async (preset: SourcePreset) => {
    if (busy.current || editor.isDestroyed || !editor.isEditable || !blank(editor)) return changed;
    busy.current = true;
    setPending(true);
    editor.setEditable(false, false);
    try {
      if (!await flush() || editor.isDestroyed || !blank(editor)) return changed;
      const result = await safeAction(() => startDatabaseAction(pageId, preset), { retries: 0, locale });
      if (!result.ok) return { error: result.error };
      if ("error" in result.value) return result.value;
      return { id: pageId, title: page?.title || sourceNames[preset][locale.startsWith("zh") ? 1 : 0] };
    } finally {
      busy.current = false;
      setPending(false);
      if (!editor.isDestroyed) editor.setEditable(true, false);
    }
  };
  const apply = (id: TemplateId) => {
    const template = TEMPLATES.find(candidate => candidate.id === id);
    if (!template || editor.isDestroyed || !editor.isEditable || !blank(editor)) return;
    const replaced = editor.chain().insertContentAt(
      { from: 0, to: editor.state.doc.content.size },
      template.build(),
    ).focus("end").run();
    if (!replaced) toast.error(desktopLabel(locale, "Could not apply this template."));
  };

  return (
    <div className="page-start" aria-label={desktopLabel(locale, "Get started with")} role="group" aria-busy={pending}>
      <span className="page-start-label">{desktopLabel(locale, "Get started with")}</span>
      <button type="button" className="focus-ring" onClick={onWrite} disabled={pending}>
        <Sparkles /> {desktopLabel(locale, "Write with AI")}
      </button>
      {databaseAllowed && (
        <Popover open={picking} onOpenChange={showPicker}>
          <PopoverTrigger asChild>
            <button type="button" className="focus-ring" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : <Database />} {desktopLabel(locale, "Database")}
            </button>
          </PopoverTrigger>
          <PopoverContent className="db-source-menu scrollbar-thin" side="right" align="start" sideOffset={12}
            sticky="always" collisionPadding={14} onCloseAutoFocus={e => e.preventDefault()}>
            <SourcePicker locale={locale} workspaceId={workspaceId} parentId={pageId} exclude={pageId}
              start={beginTable} close={() => showPicker(false)}
              onSelect={async source => {
                if (source.id !== pageId) {
                  if (editor.isDestroyed || !editor.isEditable || !blank(editor)) return changed;
                  const ok = editor.chain().focus("start").setLinkedDatabase({
                    databasePageId: source.id, title: source.title, inline: true,
                  }).run();
                  if (!ok) return changed;
                  await flush();
                }
                showPicker(false);
                router.refresh();
              }}/>
          </PopoverContent>
        </Popover>
      )}
      <DropdownMenu open={templates} onOpenChange={setTemplates} modal={false}>
        <DropdownMenuTrigger asChild>
          <button type="button" className="focus-ring" disabled={pending}><LayoutTemplate /> {t(locale, "templates")}</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="page-template-menu" align="start" onCloseAutoFocus={e => {
          if (editor.isDestroyed || !blank(editor)) e.preventDefault();
        }}>
          {!collaborative && <DropdownMenuItem onSelect={()=>{
            if(!editor.isDestroyed && editor.isEditable && blank(editor))
              editor.chain().focus("start").insertVisual("html","","page").run();
          }}><PanelTop/>{desktopLabel(locale,"Custom page")}</DropdownMenuItem>}
          {TEMPLATES.map(template => {
            const Icon = templateIcons[template.id];
            return <DropdownMenuItem key={template.id} onSelect={() => apply(template.id)}>
              <Icon />
              <div>
                <div>{desktopLabel(locale, template.label)}</div>
                <div className="text-xs text-muted">{desktopLabel(locale, template.hint)}</div>
              </div>
            </DropdownMenuItem>;
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href={"/w/" + workspaceSlug + "/templates"}>
              {desktopLabel(locale, "Browse templates")} <ArrowUpRight className="ms-auto" />
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <button type="button" className="focus-ring" aria-label={desktopLabel(locale, "More blocks")} disabled={pending}
        onClick={() => {
          editor.commands.focus("start");
          editor.view.dom.dispatchEvent(new Event(OPEN_BLOCK_PICKER));
        }}>
        <MoreHorizontal />
      </button>
    </div>
  );
}
