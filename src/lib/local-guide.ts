import { isLocale, type LocaleCode } from "./i18n";

/** Only the original local workspace opts in. Null also covers upgrades and imports. */
export const guideSteps = ["profile", "editor", "assistant", "start"] as const;
export type GuideStep = (typeof guideSteps)[number];

export function guideStep(value: unknown): GuideStep | null {
  return guideSteps.find((step) => step === value) ?? null;
}

export function initialLocale(header: string | null): LocaleCode {
  // Respect explicit language weights and retain WebKit's original order for ties.
  let best = 0;
  let locale: LocaleCode = "en";
  for (const part of (header ?? "").split(",")) {
    const [language, weight] = part.trim().split(";");
    const score = weight === undefined ? 1 : Number(weight.trim().replace(/^q=/i, ""));
    const code = language.trim().toLowerCase().split("-")[0];
    if (score > best && score <= 1 && isLocale(code)) {
      best = score;
      locale = code;
    }
  }
  return locale;
}

export function defaultLocalNames(locale: string) {
  return locale === "zh"
    ? { name: "本机用户", workspace: "我的工作区" }
    : { name: "Local", workspace: "My Workspace" };
}

export type GuidePreferences = {
  name: string;
  workspace: string;
  locale: string;
};

export function validGuideName(value: string) {
  return !!value.trim() && value.trim().length <= 80 && !/\p{Cc}/u.test(value);
}
