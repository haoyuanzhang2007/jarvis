export const SPEECH_LANGUAGES = [
  "auto",
  "en-US",
  "en-GB",
  "zh-CN",
  "zh-TW",
  "zh-HK",
  "ja-JP",
  "ko-KR",
  "fr-FR",
  "es-ES",
  "de-DE",
  "it-IT",
  "pt-BR",
] as const;
export const SUMMARY_STYLES = [
  "standard",
  "standup",
  "project",
  "sales",
  "interview",
] as const;
export type Language = (typeof SPEECH_LANGUAGES)[number];
export type SummaryStyle = (typeof SUMMARY_STYLES)[number];
export const formats: Record<SummaryStyle, string> = {
  standard: "General meeting",
  standup: "Standup",
  project: "Project review",
  sales: "Sales call",
  interview: "Interview",
};
export const languageNames: Record<Language, string> = {
  auto: "System language",
  "en-US": "English (US)",
  "en-GB": "English (UK)",
  "zh-CN": "简体中文",
  "zh-TW": "繁體中文",
  "zh-HK": "廣東話",
  "ja-JP": "日本語",
  "ko-KR": "한국어",
  "fr-FR": "Français",
  "es-ES": "Español",
  "de-DE": "Deutsch",
  "pt-BR": "Português",
  "it-IT": "Italiano",
};

export type MeetingDefaults = { language: Language; style: SummaryStyle };

/** Allow only known values to reach a new meeting. Never accept arbitrary block attributes. */
export function meetingDefaults(input: unknown): MeetingDefaults {
  const raw =
    input && typeof input === "object"
      ? (input as Record<string, unknown>)
      : {};
  return {
    language: SPEECH_LANGUAGES.find((code) => code === raw.language) ?? "auto",
    style: SUMMARY_STYLES.find((style) => style === raw.style) ?? "standard",
  };
}
