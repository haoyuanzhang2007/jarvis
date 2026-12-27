import { notFound } from "next/navigation";
import { workspaceRequest } from "@/server/workspace-request";
import { getCalendarFeeds, getUpcomingEvents } from "@/server/queries";
import { meetingIndex } from "@/server/queries/meeting-index";
import { MeetingCenter } from "@/components/meetings/center";

export const metadata = { title: "Meetings" };

export default async function MeetingsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { workspace, user, access, scope } = await workspaceRequest(slug);
  if (scope !== null) notFound();
  const [items, events, feeds] = await Promise.all([
    meetingIndex(workspace.id),
    getUpcomingEvents(workspace.id, 100),
    getCalendarFeeds(workspace.id),
  ]);
  return (
    <MeetingCenter
      workspaceId={workspace.id}
      slug={slug}
      userId={user.id}
      locale={user.locale}
      role={access.role}
      items={items}
      events={events}
      feeds={feeds}
    />
  );
}
