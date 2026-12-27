"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { JarvisMotion } from "./jarvis-mark";

type Reply = { motion: JarvisMotion; setMotion: (motion: JarvisMotion) => void };
const ReplyContext = createContext<Reply>({ motion: "idle", setMotion: () => {} });

/** Only the chat header and its collapsed launcher follow this turn.
 * No model text, timers per token, or updates to the surrounding editor. */
export function ReplyMotionProvider({ children }: { children: ReactNode }) {
  const [motion, setMotion] = useState<JarvisMotion>("idle");
  useEffect(() => {
    if (motion !== "done") return;
    const id = window.setTimeout(() => setMotion("idle"), 680);
    return () => window.clearTimeout(id);
  }, [motion]);
  const value = useMemo(() => ({ motion, setMotion }), [motion]);
  return <ReplyContext.Provider value={value}>{children}</ReplyContext.Provider>;
}

export function useReplyMotion() {
  return useContext(ReplyContext);
}
