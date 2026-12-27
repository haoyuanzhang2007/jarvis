import type { AgentStreamEvent } from "@/lib/agent-changes";
import type { JarvisMotion } from "./jarvis-mark";

/** A fresh tracker per turn. Only changes of expression reach React. */
export function trackReplyMotion(setMotion: (next: JarvisMotion) => void) {
  let motion: JarvisMotion = "thinking";
  const tools: string[] = [];
  return (frame: AgentStreamEvent) => {
    if (motion === "idle") return;
    let next: JarvisMotion = motion;
    if (frame.type === "error") {
      next = "idle";
    } else if (frame.type === "activity") {
      const { name, state } = frame.event;
      if (state === "started") tools.push(name);
      else {
        const index = tools.indexOf(name);
        if (index !== -1) tools.splice(index, 1);
      }
      next = tools.length ? "tool" : "thinking";
    } else if (!tools.length) {
      if (frame.type === "text" && frame.delta) next = "replying";
      if (frame.type === "progress" || frame.type === "review")
        next = "thinking";
    }
    if (next !== motion) {
      motion = next;
      setMotion(next);
    }
  };
}
