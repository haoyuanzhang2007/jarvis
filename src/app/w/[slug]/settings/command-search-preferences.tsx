"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useIsMac } from "@/lib/use-is-mac";
import { Switch } from "@/components/ui/switch";
import {
  commandKeyLabel,
  commandResponse,
  nativeSearchAvailable,
  recordCommandShortcut,
  requestCommand,
  type CommandPreferences,
  type CommandResponse,
} from "@/lib/command-search";
import { listenShell } from "@/lib/runtime-mode";
import { choices } from "./settings-search";

const explanation: Record<string, [string, string]> = {
  invalid: [
    "Use ⌘, another modifier and a letter or Space.",
    "请使用 ⌘、另一个修饰键及字母或空格键。",
  ],
  duplicate: [
    "Choose different shortcuts for search and Jarvis.",
    "请给搜索和 Jarvis 设置不同的快捷键。",
  ],
  searchBusy: [
    "This search shortcut is in use. Choose another one.",
    "搜索快捷键已被占用，请换一个组合。",
  ],
  assistantBusy: [
    "This AI shortcut is in use. Choose another one.",
    "AI 快捷键已被占用，请换一个组合。",
  ],
  tray: ["Couldn’t change the menu bar icon.", "无法更新菜单栏图标。"],
  unavailable: [
    "Couldn’t update the desktop shortcuts. Reopen Preferences and try again.",
    "无法更新桌面快捷键。请重新打开偏好设置后重试。",
  ],
};

type Key = "shortcut" | "assistant";
type RowName =
  | "commandSearch"
  | "searchShortcut"
  | "assistantShortcut"
  | "menuBar";

export function CommandSearchPreferences({ locale }: { locale: string }) {
  const lang = locale.startsWith("zh") ? 1 : 0;
  const apple = useIsMac();
  const platformText = (text: string) =>
    apple
      ? text
      : text
          .replace("⌘, another modifier", "Ctrl, Shift or Alt")
          .replace("⌘、另一个修饰键", "Ctrl、Shift 或 Alt")
          .replaceAll("menu bar", "system tray")
          .replaceAll("菜单栏", "系统托盘")
          .replace("from the top right of your screen", "from the taskbar")
          .replace("屏幕右上角", "任务栏");
  const [data, setData] = useState<CommandResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const writing = useRef(false);
  const [record, setRecord] = useState<Key | null>(null);
  const note = lang ? "按下组合键，按 Esc 取消" : "Press shortcut or Esc";
  useEffect(() => {
    if (!nativeSearchAvailable()) return;
    let active = true;
    const sync = (value: unknown) => {
      if (!active) return;
      const next = commandResponse(value);
      if (next) setData(next);
      setError(next ? next.error : "unavailable");
    };
    void requestCommand({ action: "get" })?.then(sync);
    const off = listenShell("shell://command-settings", sync);
    return () => {
      active = false;
      off?.();
    };
  }, []);

  const save = async (
    field: keyof CommandPreferences,
    value: boolean | string,
  ) => {
    if (!data || writing.current) return;
    setError(null);
    setRecord(null);
    if (data.preferences[field] === value) return;
    writing.current = true;
    setPending(true);
    const next = commandResponse(
      await requestCommand({
        action: "configure",
        preferences: { ...data.preferences, [field]: value },
      }),
    );
    if (next) setData(next);
    setError(next ? next.error : "unavailable");
    writing.current = false;
    setPending(false);
  };

  // Capture on the window before the settings dialog handles Escape or
  // another shortcut. Leave Tab free to move focus and cancel recording.
  useLayoutEffect(() => {
    if (!record) return;
    const capture = (event: KeyboardEvent) => {
      if (event.key === "Tab") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") {
        setRecord(null);
        setError(null);
        return;
      }
      if (
        event.repeat ||
        event.isComposing ||
        ["Meta", "Control", "Alt", "Shift", "CapsLock"].includes(event.key)
      )
        return;
      const value = recordCommandShortcut(event);
      if (!value) {
        setError("invalid");
        return;
      }
      void save(record, value);
    };
    window.addEventListener("keydown", capture, true);
    return () => window.removeEventListener("keydown", capture, true);
  });
  const alert = error && (
    <p role="alert" className="settings-shortcut-error">
      {platformText((explanation[error] ?? explanation.unavailable)[lang])}
    </p>
  );
  if (!data) return alert;
  const { preferences: p } = data;
  const row = (name: RowName, controls: ReactNode) => (
    <div
      className="settings-choice settings-desktop-option"
      data-setting={name}
    >
      <div>
        <div className="settings-choice-title">
          {platformText(choices[name].title[lang])}
        </div>
        <p>{platformText(choices[name].description[lang])}</p>
      </div>
      <div className="settings-desktop-controls">{controls}</div>
    </div>
  );
  const toggle = (
    name: RowName,
    field: "enabled" | "aiEnabled" | "menuBar",
  ) => (
    <Switch
      checked={p[field]}
      size="sm"
      aria-label={platformText(choices[name].title[lang])}
      disabled={pending}
      onCheckedChange={(value) => void save(field, value)}
    />
  );
  const shortcut = (name: RowName, field: Key) => (
    <button
      type="button"
      className="settings-shortcut-input"
      data-recording={record === field || undefined}
      aria-pressed={record === field}
      aria-label={platformText(choices[name].title[lang])}
      disabled={pending}
      onClick={(event) => {
        event.currentTarget.focus();
        setError(null);
        setRecord(record === field ? null : field);
      }}
      onBlur={() => setRecord(null)}
    >
      {record === field ? note : commandKeyLabel(p[field])}
    </button>
  );
  return (
    <>
      {row("commandSearch", toggle("commandSearch", "enabled"))}
      {row("searchShortcut", shortcut("searchShortcut", "shortcut"))}
      {row(
        "assistantShortcut",
        <>
          {shortcut("assistantShortcut", "assistant")}
          {toggle("assistantShortcut", "aiEnabled")}
        </>,
      )}
      {alert}
      {row("menuBar", toggle("menuBar", "menuBar"))}
    </>
  );
}
