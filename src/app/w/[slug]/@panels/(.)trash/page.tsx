import { WorkspaceOverlay } from "@/components/workspace-overlay";
import Screen from "../../trash/page";

export default function Panel({ params, searchParams }: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{q?:string|string[]}>;
}) {
  return (
    <WorkspaceOverlay kind="trash" title="Trash">
      <Screen params={params} searchParams={searchParams} />
    </WorkspaceOverlay>
  );
}
