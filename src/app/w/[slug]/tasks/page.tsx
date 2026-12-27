import { notFound } from "next/navigation";
import { workspaceRequest } from "@/server/workspace-request";
import { taskSnapshot } from "@/server/queries/my-tasks";
import { datePartsIn } from "@/lib/date-draft";
import { TaskCenter } from "@/components/tasks/center";
import "./tasks.css";

export const metadata = { title: "My tasks" };

export default async function TasksPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { workspace, user, scope } = await workspaceRequest(slug);
  if (scope !== null) notFound();
  const snapshot = await taskSnapshot({
    workspaceId: workspace.id,
    userId: user.id,
  });
  if (!snapshot) notFound();
  const today = datePartsIn(
    new Date(),
    Intl.DateTimeFormat().resolvedOptions().timeZone,
  ).slice(0, 10);
  return (
    <TaskCenter
      key={workspace.id}
      workspaceId={workspace.id}
      viewer={{ id: user.id, name: user.name, avatarUrl: user.avatarUrl }}
      locale={user.locale}
      slug={slug}
      snapshot={snapshot}
      today={today}
    />
  );
}
