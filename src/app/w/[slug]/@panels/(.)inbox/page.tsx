import { WorkspaceOverlay } from "@/components/workspace-overlay";
import Screen from "../../inbox/page";

export default function Panel({ params, searchParams }: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ filter?: string }>;
}) {
  return (
    <WorkspaceOverlay kind="inbox" title="Inbox">
      <Screen params={params} searchParams={searchParams} />
    </WorkspaceOverlay>
  );
}
