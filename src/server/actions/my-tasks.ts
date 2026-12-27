"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import type { TaskBinding } from "@/lib/my-tasks";
import { saveTaskBindings, taskSnapshot } from "../queries/my-tasks";
const valid = (id: string) =>
  typeof id === "string" && id.length > 0 && id.length <= 96;

export async function saveTaskSourcesAction(
  workspaceId: string,
  revision: string | null,
  items: TaskBinding[],
) {
  const user = await requireUser();
  if (!valid(workspaceId)) return false;
  const ok = await saveTaskBindings(
    { workspaceId, userId: user.id },
    revision,
    items,
  );
  if (ok) revalidatePath("/w/[slug]/tasks", "page");
  return ok;
}

export async function moreTasksAction(
  workspaceId: string,
  revision: string | null,
  cursor: string,
) {
  const user = await requireUser();
  if (!valid(workspaceId) || !valid(cursor)) return null;
  const snapshot = await taskSnapshot(
    { userId: user.id, workspaceId },
    { cursor, revision },
  );
  return snapshot
    ? {
        entries: snapshot.entries,
        cursor: snapshot.cursor,
        bindings: snapshot.bindings,
      }
    : null;
}
