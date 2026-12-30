"use client";

import dynamic from "next/dynamic";
import { ImportCenter } from "@/components/import-center";
import { SettingsBlock } from "./settings-frame";
import { SidebarPresets } from "@/components/sidebar/presets";
import { LocalNotificationSettings } from "@/components/local-notification-settings";

const OneDriveSettings = dynamic(() => import("@/components/onedrive/settings"), { ssr:false });

// These panes use the active workspace context. Load the controls with the
// settings bundle but only mount the selected pane. A lazy boundary here
// delays the first interaction even after the importer has finished loading.
export function LocalDevicePanes({ workspaceId, slug, locale, sidebar }: {
  workspaceId: string;
  slug: string;
  locale: string;
  sidebar: boolean;
}) {
  return <>
    {sidebar && <SettingsBlock name="sidebar"><SidebarPresets /></SettingsBlock>}
    {sidebar && <SettingsBlock name="onedrive">
      <OneDriveSettings workspaceId={workspaceId} locale={locale}/>
    </SettingsBlock>}
    <SettingsBlock name="notifications">
      <LocalNotificationSettings workspaceId={workspaceId} locale={locale} />
    </SettingsBlock>
    <SettingsBlock name="import">
      <ImportCenter workspace={{id: workspaceId, slug}} local locale={locale} />
    </SettingsBlock>
  </>;
}
