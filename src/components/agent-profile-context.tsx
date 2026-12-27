"use client";

import { createContext, useContext } from "react";
import { DEFAULT_PROFILE, type AgentProfile } from "@/lib/agent-profile";
import { AgentAvatar } from "./agent-avatar";

type State = { profile: AgentProfile; personalize?: () => void };
export const AgentIdentity = createContext<State>({ profile: DEFAULT_PROFILE });
export function useAgentIdentity() {
  return useContext(AgentIdentity);
}

export function InstructionBanner({
  pageId,
  locale,
}: {
  pageId: string;
  locale: string;
}) {
  const { profile, personalize } = useAgentIdentity();
  const agent = profile.instructions?.id === pageId;
  const meeting = profile.meetingInstructions?.id === pageId;
  if (!personalize || (!agent && !meeting)) return null;
  const zh = locale.startsWith("zh");
  return (
    <aside className="agent-instruction-banner">
      <div>
        <span className="assistant-symbol">
          <AgentAvatar accessory={profile.accessory} />
        </span>
        <div>
          <p>
            {meeting && (zh ? "生成会议纪要时会参考此页的指令。" : "This page guides meeting summaries. ")}
            {agent && (zh
              ? profile.name + " 将参考这页指令。编辑后，下次对话就会生效。"
              : "This page sets instructions for " +
                profile.name +
                ". Edits apply to your next message.")}
          </p>
          <button type="button" className="focus-ring" onClick={personalize}>
            {zh ? "更改设置" : "Change settings"}
          </button>
        </div>
      </div>
    </aside>
  );
}
