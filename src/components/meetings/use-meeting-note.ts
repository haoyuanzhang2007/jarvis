"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { getMeetingCreationOptions } from "@/components/meeting-preferences";
import { safeAction } from "@/lib/actions-client";
import { createBlockTemplateAction } from "@/server/actions/home-templates";
import { createMeetingNoteAction } from "@/server/actions/calendar";

/** Share the calendar event, filing rules and duplicate protection on Home and Meetings. */
export function useMeetingNote(workspaceId: string) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const openNote = (eventId?: string) =>
    start(async () => {
      const outcome = await safeAction(
        async () => {
          const defaults = getMeetingCreationOptions(workspaceId);
          return eventId
            ? createMeetingNoteAction(eventId, defaults)
            : createBlockTemplateAction({
                workspaceId,
                templateId: "meeting",
                meeting: defaults,
              });
        },
        { retries: 0 },
      );
      if (!outcome.ok) {
        toast.error(outcome.error);
        return;
      }
      if ("error" in outcome.value) {
        toast.error(outcome.value.error);
        return;
      }
      router.push("/w/" + outcome.value.slug + "/" + outcome.value.id);
    });
  return { busy, openNote };
}
