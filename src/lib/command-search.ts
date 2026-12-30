import { isTauri } from "@tauri-apps/api/core";
import { invokeShell } from "@/lib/runtime-mode";

export const COMMAND_SETTINGS =
  "/settings?section=preferences&focus=commandSearch";

export type CommandPreferences = {
  enabled: boolean;
  shortcut: string;
  aiEnabled: boolean;
  assistant: string;
  menuBar: boolean;
};

export type CommandChoice =
  | { kind: "page"; id: string; separate: boolean; created: boolean }
  | { kind: "ask"; prompt: string }
  | { kind: "route"; path: string };

export type CommandResponse = {
  preferences: CommandPreferences;
  error: string | null;
};
type CommandRequest =
  | { action: "get" }
  | { action: "configure"; preferences: CommandPreferences }
  | { action: "resize"; preview: boolean }
  | { action: "close" }
  | { action: "choose"; choice: CommandChoice };

export function nativeSearchAvailable() {
  return (
    typeof window !== "undefined" &&
    isTauri() &&
    /^(mac|win)/i.test(navigator.platform)
  );
}

export function requestCommand(request: CommandRequest) {
  return invokeShell("desktop_search", { request });
}

export function commandResponse(value: unknown): CommandResponse | null {
  if (!value || typeof value !== "object") return null;
  const { preferences: p, error } = value as Partial<CommandResponse>;
  if (
    !p ||
    typeof p.enabled !== "boolean" ||
    typeof p.aiEnabled !== "boolean" ||
    typeof p.menuBar !== "boolean" ||
    typeof p.shortcut !== "string" ||
    typeof p.assistant !== "string" ||
    !(error == null || typeof error === "string")
  )
    return null;
  return { preferences: p, error: error ?? null };
}

// No untrusted URL is handed to the router. The native shell applies the same
// restrictions before delivering a selection to the original window.
export function commandChoice(value: unknown): CommandChoice | null {
  if (!value || typeof value !== "object") return null;
  const row = value as CommandChoice;
  if (
    row.kind === "page" &&
    typeof row.id === "string" &&
    /^[\w-]{1,200}$/.test(row.id) &&
    typeof row.separate === "boolean" &&
    typeof row.created === "boolean"
  )
    return row;
  if (
    row.kind === "ask" &&
    typeof row.prompt === "string" &&
    row.prompt.length <= 16384 &&
    !row.prompt.includes("\0")
  ) {
    return { kind: "ask", prompt: row.prompt };
  }
  if (
    row.kind === "route" &&
    typeof row.path === "string" &&
    row.path.length <= 32768 &&
    !/[\\#\p{Cc}]/u.test(row.path) &&
    (["", "/inbox", "/settings", "/templates", COMMAND_SETTINGS].includes(
      row.path,
    ) ||
      /^\/(?:search|trash)(?:\?.*)?$/.test(row.path))
  )
    return row;
  return null;
}

export function recordCommandShortcut(
  e: Pick<
    KeyboardEvent,
    "code" | "metaKey" | "altKey" | "shiftKey" | "ctrlKey"
  >,
) {
  const windows = typeof navigator !== "undefined" && /^win/i.test(navigator.platform);
  if (windows ? (!e.ctrlKey || e.metaKey || !(e.altKey || e.shiftKey)) :
    (!e.metaKey || !(e.altKey || e.shiftKey || e.ctrlKey))) return null;
  const key =
    e.code === "Space"
      ? "Space"
      : /^Key[A-Z]$/.test(e.code)
        ? e.code.slice(3)
        : null;
  if (!key) return null;
  const result = [
    "Cmd",
    !windows && e.ctrlKey && "Ctrl",
    e.altKey && "Alt",
    e.shiftKey && "Shift",
    key,
  ]
    .filter(Boolean)
    .join("+");
  return [
    "Cmd+Shift+Q",
    "Cmd+Ctrl+Q",
    "Cmd+Alt+Shift+Q",
    "Cmd+Alt+Space",
    "Cmd+Ctrl+Space",
  ].includes(result)
    ? null
    : result;
}

export function commandKeyLabel(value: string, compact = false) {
  if (typeof navigator !== "undefined" && /^win/i.test(navigator.platform))
    return value.replace(/^Cmd\+/, "Ctrl+");
  const keys = value.split("+");
  const key = keys.pop() ?? "";
  const parts = [
    keys.includes("Ctrl") && (compact ? "⌃" : "ctrl"),
    keys.includes("Alt") && (compact ? "⌥" : "option"),
    keys.includes("Shift") && (compact ? "⇧" : "shift"),
    keys.includes("Cmd") && "⌘",
    key,
  ];
  return parts.filter(Boolean).join(compact ? " " : "+");
}
