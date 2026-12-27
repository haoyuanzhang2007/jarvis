"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { updateWorkspaceAction } from "@/server/actions/workspaces";
import { safeAction } from "@/lib/actions-client";
import { desktopLabel } from "@/lib/desktop-locale";
import { t } from "@/lib/i18n";
import { useDevicePreference, writePreference } from "./device-preferences";
import { useTabPreferences } from "./tab-preferences";
import {
  PageDecorationPopover,
  usePageDecorations,
} from "./page-decoration-popover";
import { WorkspaceIcon } from "./workspace-icon";
import { SettingsPageChoice } from "./settings-page-choice";
import { DangerZone } from "./danger-zone";

type Props = {
  workspaceId: string;
  slug: string;
  locale: string;
  initialName: string;
  initialIcon: string | null;
  canDelete: boolean;
  landingKey: string;
};
export function LocalWorkspaceSettings({
  workspaceId,
  slug,
  locale,
  initialName,
  initialIcon,
  landingKey,
  canDelete,
}: Props) {
  const router = useRouter();
  const zh = locale.startsWith("zh");
  const label = (value: string) => desktopLabel(locale, value);
  const [editing, setEditing] = useState<{ text: string; original: string }>();
  const [saving, busy] = useState(false);
  const [picking, waiting] = useState(false);
  const [error, setError] = useState("");
  const [icon, preview] = useState<string | null>();
  const shownIcon = icon === undefined ? initialIcon : icon;
  const controls = usePageDecorations(!picking);
  const selected = useDevicePreference(landingKey);
  const prefs = useTabPreferences();
  const update = async (
    change: { name: string } | { icon: string | null },
    expected: { name: string } | { icon: string | null },
  ) => {
    const result = await safeAction(
      () => updateWorkspaceAction({ workspaceId, ...change, expected }),
      { locale, retries: 0 },
    );
    if (!result.ok) return result.error;
    if ("error" in result.value) {
      router.refresh();
      return label(result.value.error);
    }
    return "";
  };
  const commit = async () => {
    if (!editing || saving) return;
    const name = editing.text.trim();
    if (!name) {
      setError(zh ? "请输入工作区名称。" : "Workspace name cannot be empty.");
      return;
    }
    if (name === editing.original) {
      setEditing(undefined);
      setError("");
      return;
    }
    busy(true);
    const message = await update({ name }, { name: editing.original });
    busy(false);
    setError(message);
    if (!message) setEditing(undefined);
  };
  const pick = async (value: string | null) => {
    controls.setPickerOpen(false);
    if (value === initialIcon || picking) return;
    waiting(true);
    preview(value);
    const message = await update({ icon: value }, { icon: initialIcon });
    if (message) toast.error(message);
    preview(undefined);
    waiting(false);
  };
  const landingLabel = zh ? "自定义启动页" : "Custom landing page";
  return (
    <div className="settings-page settings-workspace">
      <header className="settings-intro">
        <h1>{t(locale, "general")}</h1>
        <p>
          {zh
            ? "管理工作区的名称、图标和启动页。"
            : "Manage your workspace name, icon and landing page."}
        </p>
      </header>
      <section className="settings-section">
        <h2>{zh ? "工作区设置" : "Workspace settings"}</h2>
        <div
          className="settings-choice workspace-stack"
          data-setting="workspaceName"
        >
          <label htmlFor="local-workspace-name">
            {zh ? "工作区名称" : "Workspace name"}
          </label>
          <p>
            {zh
              ? "名称最长为 80 个字符。"
              : "Your workspace name can be up to 80 characters."}
          </p>
          <input
            id="local-workspace-name"
            className="local-settings-input"
            value={editing?.text ?? initialName}
            maxLength={80}
            readOnly={saving}
            aria-invalid={!!error}
            onChange={(e) => {
              setError("");
              setEditing({
                text: e.target.value,
                original: editing?.original ?? initialName,
              });
            }}
            onBlur={() => void commit()}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter") {
                e.preventDefault();
                e.currentTarget.blur();
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setEditing(undefined);
                setError("");
              }
            }}
          />
          {error && (
            <div role="alert">
              {error}
              <button
                type="button"
                onClick={() => {
                  setEditing(undefined);
                  setError("");
                  router.refresh();
                }}
              >
                {label("Refresh")}
              </button>
            </div>
          )}
        </div>
        <div
          className="settings-choice workspace-stack"
          data-setting="workspaceIcon"
        >
          <span>{zh ? "图标" : "Icon"}</span>
          <p>
            {zh
              ? "上传图片或选择表情符号。这个图标将显示在侧边栏和工作区菜单中。"
              : "Upload an image or pick an emoji. This icon will appear in your sidebar and workspace menu."}
          </p>
          <button
            className="workspace-icon-picker focus-ring"
            aria-haspopup="dialog"
            aria-expanded={controls.pickerOpen}
            onClick={(e) => controls.showPicker("icon", e)}
            aria-label={t(locale, "pickAnIcon")}
            disabled={picking}
          >
            {shownIcon && <WorkspaceIcon value={shownIcon} />}
          </button>
          <PageDecorationPopover
            controls={controls}
            workspaceId={workspaceId}
            locale={locale}
            icon={shownIcon}
            storedCover={null}
            pickIcon={(value) => void pick(value)}
            pickCover={() => {}}
            localOnly
          />
        </div>
        <div className="settings-choice" data-setting="landing">
          <div>
            <span>{landingLabel}</span>
            <p>
              {prefs.startup === "last"
                ? zh
                  ? "当前优先打开上次访问的页面。你可以在偏好设置里更改启动方式。"
                  : "Last visited page takes priority. Change this in Preferences."
                : zh
                  ? "在此设备上启动时，直接打开所选页面。"
                  : "Open this page when you launch the workspace on this device."}
            </p>
          </div>
          <SettingsPageChoice
            locale={locale}
            label={landingLabel}
            value={selected}
            onSelect={(value) => {
              if (!writePreference(landingKey, value ?? ""))
                toast.error(t(locale, "saveFailed"));
            }}
          />
        </div>
      </section>
      <section className="settings-section">
        <h2>{t(locale, "exportHeading")}</h2>
        <div className="settings-choice">
          <div>
            <span>{zh ? "导出工作区内容" : "Export workspace content"}</span>
            <p>
              {zh
                ? "将工作区的内容保存在本机。"
                : "Keep a copy of your workspace content on this device."}
            </p>
          </div>
          <a
            href={`/api/export/workspace/${encodeURIComponent(slug)}`}
            className="ai-pref-action focus-ring"
            download
          >
            <Download size={14} />
            {t(locale, "downloadWorkspace")}
          </a>
        </div>
      </section>
      <DangerZone
        workspaceName={initialName}
        workspaceId={workspaceId}
        canDelete={canDelete}
        locale={locale}
      />
    </div>
  );
}
