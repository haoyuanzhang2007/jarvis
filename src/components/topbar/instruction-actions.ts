"use client";

import { AudioLines, BookOpenText, FilePenLine } from "lucide-react";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { AgentProfile } from "@/lib/agent-profile";
import { desktopLabel } from "@/lib/desktop-locale";
import { saveAgentProfileAction } from "@/server/actions/agent";
import { useAgentIdentity } from "../agent-profile-context";
import { useSkills } from "../skill-context";
import type { ActionChoice } from "./action-flyout";

type Target = "instructions" | "meetingInstructions";

export function useInstructionActions(workspaceId: string, pageId: string, locale: string, close: () => void) {
  const { profile, personalize } = useAgentIdentity();
  const library = useSkills();
  const skill = library.skills.find(item => item.pageId === pageId);
  const [busy, start] = useTransition();
  const router = useRouter();
  const l = (text: string) => desktopLabel(locale, text);

  function change(current: AgentProfile, target: Target, id?: string, undo = false) {
    if (busy) return;
    start(async () => {
      try {
        const before = current[target]?.id;
        const choice = id ? { kind: "link", pageId: id } : { kind: "remove" };
        const result = await saveAgentProfileAction(workspaceId, {
          name: current.name, accessory: current.accessory, version: current.version,
          instructions: target === "instructions" ? choice : { kind: "keep" },
          ...(target === "meetingInstructions" && { meetingInstructions: choice }),
        });
        const updated = result.profile;
        if (!updated) {
          toast.error(result.error || l("Could not save settings"));
          router.refresh();
          return;
        }
        router.refresh();
        if (!undo) toast.success(l(target === "instructions" ? "Agent instructions updated" : "Meeting instructions updated"), {
          action: { label: l("Undo"), onClick: () => change(updated, target, before, true) },
        });
      } catch { toast.error(l("Could not save settings")); }
    });
  }

  const entries: ActionChoice[] = [];
  if (library.available) entries.push({
    key: "skill", label: l(skill ? "Stop using as a skill" : "Use as AI skill"),
    icon: BookOpenText, disabled: library.busy,
    onSelect: () => {
      close();
      void library.save(skill ? { kind: "unlink", pageId, version: skill.version } : { kind: "link", pageId });
    },
  });
  if (personalize) {
    for (const target of ["instructions", "meetingInstructions"] as const) {
      const linked = profile[target]?.id === pageId;
      const label = target === "instructions"
        ? linked ? "Unlink Agent instructions" : "Use as Agent instructions"
        : linked ? "Unlink meeting instructions" : "Use as AI meeting instruction";
      entries.push({
        key: target, label: l(label), disabled: busy, checked: linked,
        icon: target === "instructions" ? FilePenLine : AudioLines,
        onSelect: () => { close(); change(profile, target, linked ? undefined : pageId); },
      });
    }
  }
  return entries;
}
