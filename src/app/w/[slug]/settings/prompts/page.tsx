import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canEditContent, getWorkspaceAccess } from "@/lib/permissions";
import { getWorkspaceBySlug } from "@/server/queries";
import { listPromptsAction } from "@/server/actions/prompts";
import { PromptLibraryClient } from "./prompt-library-client";

export const metadata = { title: "Prompt library" };

/**
 * Workspace prompt library (settings → Prompt library).
 *
 * A reusable-prompt manager built on the pure `@/lib/ai-prompt-library` engine.
 * The server component resolves the workspace from the slug, gates on
 * membership, and seeds the client editor with the caller's visible rows
 * (`listPromptsAction`). The editor's create/update/delete/clone controls then
 * persist through `@/server/actions/prompts`, so the library survives a reload
 * and is shared with the rest of the workspace instead of living in local
 * state.
 */
export default async function PromptLibraryPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const user = await requireUser();
  const locale = user.locale ?? "en";
  const zh = locale.startsWith("zh");

  const workspace = await getWorkspaceBySlug(slug);
  if (!workspace) notFound();
  const access = await getWorkspaceAccess(user.id, workspace.id);
  if (!access) notFound();

  const result = await listPromptsAction({ workspaceId: workspace.id });

  return (
    <div className="mx-auto w-full max-w-[1600px] px-8 py-12">
      <header className="settings-intro mb-8">
        <h1>{zh ? "提示词库" : "Prompt library"}</h1>
        <p>
          {zh ? <>保存常用提示词，用 <code>{"{{变量}}"}</code> 标出每次要替换的内容。聊天时可以直接插入。</>
            : <>Save reusable prompts and insert them in chat. Use <code>{"{{variable}}"}</code> for values that change each time.</>}
        </p>
      </header>

      <PromptLibraryClient
        workspaceId={workspace.id}
        locale={locale}
        initialPrompts={result.ok ? result.prompts : []}
        initialCanEdit={result.ok ? result.canEdit : canEditContent(access.role)}
        initialError={result.ok ? null : result.error}
      />
    </div>
  );
}
