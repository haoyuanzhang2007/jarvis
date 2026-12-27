"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { SettingsPageChoice } from "@/components/settings-page-choice";
import { MeetingFilingRules } from "@/components/meeting-filing-settings";
import { SettingsShortcut } from "./settings-frame";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { desktopLabel } from "@/lib/desktop-locale";
import { LOCALES, t } from "@/lib/i18n";
import { safeAction } from "@/lib/actions-client";
import {
  formats,
  languageNames,
  SPEECH_LANGUAGES,
  SUMMARY_STYLES,
} from "@/lib/meeting-options";
import {
  contrastPreference,
  HIGH_CONTRAST_KEY,
  NEWLINE_KEY,
  useDevicePreference,
  writePreference,
} from "@/components/device-preferences";
import {
  useAutoSummary,
  useTranscriptionEnabled,
  useMeetingFiling,
  useMeetingDefaults,
} from "@/components/meeting-preferences";
import { CommandSearchPreferences } from "./command-search-preferences";
import { DesktopTabPreferences } from "@/components/tab-preferences";
import { Switch } from "@/components/ui/switch";
import { useWeekStart, chooseWeekStart } from "@/components/ui/week-start";
import { weekStartsOnForLocale } from "@/components/ui/calendar-grid";
import {
  setLocaleAction,
} from "@/server/actions/preferences";
import { LatexSettings } from "./latex-settings";
import { choices, type PreferenceKey } from "./settings-search";

function Heading({ title, children }: { title: string; children: ReactNode }) {
  return (
    <header className="settings-intro">
      <h1>{title}</h1>
      <p>{children}</p>
    </header>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}
function Row({
  name,
  locale,
  children,
}: {
  name: PreferenceKey;
  locale: string;
  children: (label: string) => ReactNode;
}) {
  const lang = locale.startsWith("zh") ? 1 : 0;
  const { title, description } = choices[name];
  return (
    <div className="settings-choice" data-setting={name}>
      <div>
        <div className="settings-choice-title">{title[lang]}</div>
        <p>{description[lang]}</p>
      </div>
      {children(title[lang])}
    </div>
  );
}

export function Preferences({ locale, local = false, landingKey }: { locale: string; local?: boolean; landingKey?: string }) {
  const [packages,openPackages]=useState(false);
  const { theme, setTheme } = useTheme();
  const firstDay = useWeekStart(weekStartsOnForLocale(locale));
  const [pending, start] = useTransition();
  const router = useRouter();
  const zh = locale.startsWith("zh");
  const label = (name: string) => desktopLabel(locale, name);
  const newline = useDevicePreference(NEWLINE_KEY) === "1";
  const contrast = contrastPreference(useDevicePreference(HIGH_CONTRAST_KEY));
  const persist = (key: string, value: string) => {
    if (!writePreference(key, value)) toast.error(t(locale, "saveFailed"));
  };
  return (
    <div className="settings-page">
      <Heading title={label("Preferences")}>
        {zh
          ? "自定义 Jarvis 的外观和使用方式。"
          : "Choose how you want Jarvis to look and behave."}
      </Heading>
      <Group title={label("Appearance")}>
        <Row name="theme" locale={locale}>
          {(name) => (
            <select
              aria-label={name}
              value={theme ?? "system"}
              onChange={(e) => setTheme(e.target.value)}
            >
              <option value="system">{label("Use system setting")}</option>
              <option value="light">{label("Light")}</option>
              <option value="dark">{label("Dark")}</option>
            </select>
          )}
        </Row>
        <Row name="contrast" locale={locale}>
          {(name) => (
            <select
              aria-label={name}
              value={contrast}
              onChange={(e) => persist(HIGH_CONTRAST_KEY, e.target.value)}
            >
              <option value="system">{label("Use system setting")}</option>
              <option value="1">{zh ? "开启" : "On"}</option>
              <option value="off">{zh ? "关闭" : "Off"}</option>
            </select>
          )}
        </Row>
      </Group>
      <Group title={zh ? "输入选项" : "Input options"}>
        <Row name="newline" locale={locale}>
          {(name) => (
            <Switch
              size="sm"
              aria-label={name}
              checked={newline}
              onCheckedChange={(on) => persist(NEWLINE_KEY, on ? "1" : "0")}
            />
          )}
        </Row>
        {local&&<>
          <Row name="latex" locale={locale}>
            {()=> <button type="button" aria-controls={packages?"local-tex-packages":undefined}
              aria-expanded={packages} className="tex-setup-toggle focus-ring" onClick={()=>openPackages(!packages)}>
              {packages?zh?"收起":"Hide":zh?"管理":"Manage"}
            </button>}
          </Row>
          {packages&&<LatexSettings zh={zh}/>}
        </>}
      </Group>
      <Group title={zh ? "语言和时间" : "Language & time"}>
        <Row name="language" locale={locale}>
          {(name) => (
            <select
              aria-label={name}
              value={locale}
              disabled={pending}
              onChange={(event) => {
                const next = event.target.value;
                start(async () => {
                  const result = await safeAction(() => setLocaleAction(next));
                  if (!result.ok || "error" in result.value)
                    toast.error(t(locale, "saveFailed"));
                  else router.refresh();
                });
              }}
            >
              {LOCALES.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.label}
                </option>
              ))}
            </select>
          )}
        </Row>
        <Row name="monday" locale={locale}>
          {(name) => (
            <Switch
              checked={firstDay === 1}
              size="sm"
              aria-label={name}
              onCheckedChange={(on) => {
                if (!chooseWeekStart(on)) toast.error(t(locale, "saveFailed"));
              }}
            />
          )}
        </Row>
      </Group>
      <Group title={zh ? "桌面应用" : "Desktop app"}>
        <DesktopTabPreferences locale={locale} landingKey={landingKey}>
          {toggle=><>
            <Row name="searchtab" locale={locale}>{label=>toggle("search",label)}</Row>
            {local && <CommandSearchPreferences locale={locale} />}
            <Row name="autoHide" locale={locale}>{label=>toggle("autoHide",label)}</Row>
            <Row name="previewtab" locale={locale}>{label=>toggle("preview",label)}</Row>
          </>}
        </DesktopTabPreferences>
      </Group>
    </div>
  );
}

export function MeetingPreferences({
  workspaceId,
  locale,
  slug,
  canManage,
}: {
  workspaceId: string;
  locale: string;
  slug: string;
  canManage: boolean;
}) {
  const zh = locale.startsWith("zh");
  const label = (name: string) => desktopLabel(locale, name);
  const [defaults, update] = useMeetingDefaults(workspaceId, locale);

  const [auto, setAuto] = useAutoSummary(workspaceId, locale);
  const [enabled, setEnabled]=useTranscriptionEnabled(workspaceId,locale);
  const [filing,save]=useMeetingFiling(workspaceId,locale);
  const [pane,select]=useState("workspace");
  const picker=label("Select a database");
  return (
    <div className="settings-page meeting-settings">
      <Heading title={label("Meeting notes")}>
        {zh ? "管理会议记录偏好与工作区设置" : "Manage your meeting notes preferences and workspace settings"}
      </Heading>
      <div className="settings-panes">
        {[["workspace",zh?"工作区":"Workspace"],["preferences",zh?"偏好设置":"Preferences"],["filing",zh?"归档":"Filing"]].map(([id,name])=>(
          <button type="button" key={id} data-meeting-pane={id} aria-pressed={pane===id} onClick={()=>select(id)}>{name}</button>
        ))}
      </div>
      {pane==="workspace"&&<>
        <Group title={label("General")}>
          <Row name="recording" locale={locale}>
            {name=><Switch checked={enabled} size="sm" aria-label={name} onCheckedChange={setEnabled}/>}
          </Row>
          <div className="settings-choice">
            <div>
              <div className="settings-choice-title">{zh?"保存转写文字":"Transcript storage"}</div>
              <p>{zh?"转写文字会保存在页面中。本机识别完成后，Jarvis 不保留录音副本。":"Transcripts stay on the page. Jarvis keeps no copy of the recording after on-device transcription."}</p>
            </div>
            <span className="meeting-fixed">{zh?"仅文字":"Text only"}</span>
          </div>
          <Row name="meetingDatabase" locale={locale}>
            {name=><SettingsPageChoice locale={locale} databasesOnly value={filing.workspace} label={name} placeholder={picker}
              resetLabel={zh?"工作区根目录":"Workspace root"} onSelect={workspace=>save({workspace})}/>}
          </Row>
        </Group>
        <Group title={zh?"录音与同意":"Recording and consent"}>
          <div className="settings-choice"><div>
            <div className="settings-choice-title">{zh?"开始转写前":"Before transcribing"}</div>
            <p>{zh?"请先征得与会者同意。可以在会议记录的设置中复制征求同意的消息。":"Ask participants for consent. You can copy a consent message from the meeting block settings."}</p>
          </div></div>
          <div className="settings-choice"><div>
            <div className="settings-choice-title">{zh?"整理会议记录":"Summarizing with Codex"}</div>
            <p>{zh?"创建摘要时会将会议文字发送给 Codex。你可以在偏好设置中关闭自动摘要。":"When you request a summary, the meeting text goes to Codex. You can turn off automatic summaries in Preferences."}</p>
          </div><button className="ai-pref-action" type="button" onClick={()=>select("preferences")}>{label("Preferences")}</button></div>
        </Group>
      </>}
      {pane==="filing"&&<>
        <Group title={zh?"默认设置":"Defaults"}>
          <Row name="filing" locale={locale}>
            {name=><SettingsPageChoice locale={locale} databasesOnly value={filing.personal} label={name}
              placeholder={filing.workspace?(zh?"工作区默认位置":"Workspace default"):label("My meetings")}
              resetLabel={zh?"使用工作区默认位置":"Use workspace default"} onSelect={personal=>save({personal})}/>}
          </Row>
        </Group>
        <MeetingFilingRules locale={locale} workspaceId={workspaceId} rules={filing.rules} save={save}/>
      </>}
      {pane==="preferences"&&<>
      <Group title={label("General")}>
        <Row name="speech" locale={locale}>
          {(name) => (
            <select
              aria-label={name}
              value={defaults.language}
              onChange={(event) => {
                const language = SPEECH_LANGUAGES.find(
                  (code) => code === event.target.value,
                );
                if (language) update({ language });
              }}
            >
              {SPEECH_LANGUAGES.map((code) => (
                <option value={code} key={code}>
                  {label(languageNames[code])}
                </option>
              ))}
            </select>
          )}
        </Row>
      </Group>
      <Group title={zh ? "AI 会议纪要" : "AI summaries"}>
        <Row name="format" locale={locale}>
          {(name) => (
            <select
              aria-label={name}
              value={defaults.style}
              onChange={(event) => {
                const style = SUMMARY_STYLES.find(
                  (key) => key === event.target.value,
                );
                if (style) update({ style });
              }}
            >
              {SUMMARY_STYLES.map((style) => (
                <option key={style} value={style}>
                  {label(formats[style])}
                </option>
              ))}
            </select>
          )}
        </Row>
        <Row name="summarize" locale={locale}>
          {(name) => (
            <Switch
              checked={auto}
              size="sm"
              aria-label={name}
              onCheckedChange={setAuto}
            />
          )}
        </Row>
        {canManage && (
          <SettingsShortcut slug={slug} section="ai" target="task-meeting">
            {zh ? "选择会议整理模型" : "Choose the meeting summary model"}
          </SettingsShortcut>
        )}
      </Group>
      </>}
    </div>
  );
}
