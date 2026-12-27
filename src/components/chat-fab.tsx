"use client";

import { useIsMac } from "@/lib/use-is-mac";
import { t } from "@/lib/i18n";
import { useReplyMotion } from "./brand/reply-motion";
import { AgentAvatar } from "./agent-avatar";
import { useAgentIdentity } from "./agent-profile-context";
import { cn } from "@/lib/utils";
import { DUR, EASE, Z } from "@/lib/design-tokens";
import { FLOATING_CORNER } from "@/lib/floating-corner";

/**
 * The floating "Ask AI" button, bottom-right.
 *
 * A real `<button>` (not a `div role="button"`): it is focusable, activates on
 * Enter/Space, and announces itself — the pattern it replaces had to re-implement
 * all three by hand.
 *
 * Its corner is a shared contract, not a local choice: `FLOATING_CORNER.fab`
 * (see `src/lib/floating-corner.ts`) is the same source the transient bars that
 * stack above it read, because this button and the editor's undo/redo bar used to
 * be pinned to the same inset and drew on top of each other. The geometry is
 * exercised by `floating-corner.test.ts` and measured in a browser by
 * `npm run check:floating`.
 *
 * The mark is `JarvisMark`, the butler portrait, painted with
 * `currentColor` so it stays legible in light, dark and high-contrast themes
 * without a second asset.
 *
 * Placement notes (learned the hard way elsewhere in this codebase): the button
 * is `position: fixed`, so it must NOT live inside an ancestor that has a
 * `transform` or `backdrop-filter` — those make that ancestor the containing block
 * and the button would drift. It is mounted as a direct child of the workspace
 * shell for that reason, and `check:popovers` measures it.
 */
export function ChatFab({
  open,
  onOpen,
  onIntent,
  locale,
}: {
  /** The chat panel is open — the panel itself becomes the entry point. */
  open: boolean;
  onOpen: () => void;
  onIntent?: () => void;
  locale: string;
}) {
  const label = t(locale, "askAI");
  const { motion } = useReplyMotion();
  const {profile}=useAgentIdentity();
  const mac=useIsMac();
  const shortcut=mac?"⌘J":"Ctrl J";
  return (
    <button
      type="button"
      onClick={onOpen}
      onPointerEnter={onIntent}
      onFocus={onIntent}
      aria-label={label}
      aria-keyshortcuts={mac ? "Meta+J" : "Control+J"}
      aria-controls="assistant-panel"
      aria-expanded={open}
      data-testid="chat-fab"
      // `hidden` (not unmounting) keeps the button's node stable while the panel
      // is open, so `aria-expanded` stays truthful.
      className={cn(
        "focus-ring u-interactive u-transform fixed z-0 grid h-10 w-10 place-items-center",
        FLOATING_CORNER.fab,
        "workspace-assistant rounded-full border border-border-strong bg-bg text-fg shadow-2 hover:scale-105 active:scale-95",
        open && "hidden",
      )}
      // Motion from the vocabulary: the spring easing is the one token that makes
      // a small control feel deliberate rather than abrupt.
      style={{
        zIndex: Z.sidebar,
        transition: `transform var(--dur-3) var(--ease-spring), box-shadow var(--dur-1) var(--ease-smooth)`,
      }}
    >
      <AgentAvatar compact accessory={profile.accessory} motion={open ? "idle" : motion} />
      <span className="chat-fab-hint" aria-hidden>
        {locale.startsWith("zh") ? "就此页面进行对话" : locale === "en" ? "Chat about this page" : label}
        <kbd>{shortcut}</kbd>
      </span>
    </button>
  );
}

/** Exported for tests and for anyone building a second entry point. */
export const CHAT_FAB_MOTION = {
  duration: DUR.slower,
  easing: EASE.spring,
} as const;
