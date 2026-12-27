"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { toast } from "sonner";
import { desktopLabel } from "@/lib/desktop-locale";
import { t } from "@/lib/i18n";
import { useDevicePreference } from "./device-preferences";
import { useWorkspacePages } from "./workspace-pages";
import { Switch } from "./ui/switch";
import { parseTabPreferences, type TabPreferences } from "@/lib/workspace-tabs";

const key = "latent:desktop-tab-settings";
const changed = "latent:tab-preferences";
function subscribe(refresh: () => void) {
  const storage = (ev: StorageEvent) => {
    if (!ev.key || ev.key === key) refresh();
  };
  window.addEventListener("storage", storage);
  window.addEventListener(changed, refresh);
  return () => {
    window.removeEventListener("storage", storage);
    window.removeEventListener(changed, refresh);
  };
}
function snapshot() {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
export const getTabPreferences = () => parseTabPreferences(snapshot());
export function useTabPreferences() {
  return parseTabPreferences(
    useSyncExternalStore(subscribe, snapshot, () => null),
  );
}

export function DesktopTabPreferences({
  locale,
  landingKey,
  children,
}: {
  locale: string;
  landingKey?: string;
  children: (
    toggle: (
      prop: "search" | "autoHide" | "preview",
      label: string,
    ) => ReactNode,
  ) => ReactNode;
}) {
  const landingId = useDevicePreference(landingKey ?? "");
  const landing = useWorkspacePages().get(landingId ?? "");
  const prefs = useTabPreferences();
  const save = (change: Partial<TabPreferences>) => {
    try {
      localStorage.setItem(
        key,
        JSON.stringify({ ...parseTabPreferences(snapshot()), ...change }),
      );
      window.dispatchEvent(new Event(changed));
    } catch {
      toast.error(t(locale, "saveFailed"));
    }
  };
  const label = (text: string) => desktopLabel(locale, text);
  return (
    <>
      <label className="settings-choice" data-setting="startup">
        {label("On startup")}
        <select
          aria-label={label("On startup")}
          value={prefs.startup}
          onChange={(e) =>
            save({ startup: e.target.value === "last" ? "last" : "home" })
          }
        >
          <option value="home">
            {landing && landingKey
              ? landing.title || label("Untitled")
              : label("Home")}
          </option>
          <option value="last">{label("Last visited page")}</option>
        </select>
      </label>
      {children((prop, name) => (
        <Switch
          size="sm"
          aria-label={name}
          checked={prefs[prop]}
          onCheckedChange={(value) => save({ [prop]: value })}
        />
      ))}
    </>
  );
}
