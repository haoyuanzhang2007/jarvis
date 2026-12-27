"use client";

import dynamic from "next/dynamic";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { createPageAction } from "@/server/actions/pages";
import { safeAction } from "@/lib/actions-client";
import { ChatImportDialog } from "./chat-import";
import { ImportSection } from "@/components/sidebar/importers";
import { NotionImportDialog } from "@/components/notion-import-dialog";
const AudioImportDialog=dynamic(()=>import("./import-audio").then(m=>m.AudioImportDialog),{ssr:false});

/**
 * The import center, moved out of the page tree and into Settings.
 *
 * The source pickers and their dialogs are unchanged; only the host moved, so
 * importing no longer competes with page navigation for space in the sidebar.
 */
export function ImportCenter({
  workspace,
  local=false,
  locale,
}: {
  workspace: { id: string; slug: string };
  locale: string;
  local?: boolean;
}) {
  const router = useRouter();
  const [audio,setAudio]=useState<{file?:File}>();
  const [chat, setChat] = useState<{ file?: File }>();
  const [notionOpen, setNotionOpen] = useState(false);
  const [, startTransition] = useTransition();

  const addPage = (parentId: string | null, type: "PAGE" | "DATABASE") => {
    startTransition(async () => {
      const outcome = await safeAction(() =>
        createPageAction({
          workspaceId: workspace.id,
          parentId,
          type,
          emptyDatabase: type === "DATABASE",
        }),
      );
      if (!outcome.ok) {
        toast.error(outcome.error);
        return;
      }
      const result = outcome.value;
      if ("ok" in result) router.push(`/w/${workspace.slug}/${result.id}`);
      else toast.error(result.error);
    });
  };

  return (
    <>
      <ImportSection
        workspace={workspace}
        addPage={addPage}
        locale={locale}
        startTransition={(callback) => startTransition(callback)}
        onOpenAudio={local?file=>setAudio({file}):undefined}
        onOpenChat={(file) => setChat({ file })}
        onOpenNotion={() => setNotionOpen(true)}
      />
      {audio && <AudioImportDialog workspace={workspace} initialFile={audio.file} locale={locale} close={()=>setAudio(undefined)} />}
      {chat && (
        <ChatImportDialog
          initialFile={chat.file}
          locale={locale}
          workspaceId={workspace.id}
          close={() => setChat(undefined)}
        />
      )}
      <NotionImportDialog
        locale={locale}
        open={notionOpen}
        onOpenChange={setNotionOpen}
        workspaceId={workspace.id}
        slug={workspace.slug}
      />
    </>
  );
}
