"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { BookOpen, ChevronDown, FileText, PenLine, Plus } from "lucide-react";
import {
  ACCESSORIES,
  accessoryNames,
  type Accessory,
} from "@/lib/agent-profile";
import { desktopLabel } from "@/lib/desktop-locale";
import { safeAction } from "@/lib/actions-client";
import { saveAgentProfileAction } from "@/server/actions/agent";
import type { ProfileInput } from "@/server/agent/profile";
import { useAgentIdentity } from "./agent-profile-context";
import { SelectInstructions } from "./agent-personalization";
import { AgentAvatar } from "./agent-avatar";
import { MemoryPreferences } from "./agent-memory-settings";
import { PageGlyph } from "./page-glyph";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

type Props = {
  workspaceId: string;
  locale: string;
  slug: string;
  connected: boolean;
};
export function AiPersonalSettings(props: Props) {
  const { locale, workspaceId, slug, connected } = props;
  const zh = locale.startsWith("zh");
  const t = (v: string) => desktopLabel(locale, v);
  const { profile: initial } = useAgentIdentity();
  const [saved, update] = useState(initial);
  const [name, type] = useState(initial.name);
  const [accessories, show] = useState(false);
  const [busy, start] = useTransition();
  const [error, fail] = useState("");
  const router = useRouter();
  const disabled = busy || !connected;
  function apply(
    accessory: Accessory,
    instructions: ProfileInput["instructions"] = { kind: "keep" },
  ) {
    if (disabled) return;
    const next = name.trim() || "Jarvis";
    if (
      instructions.kind === "keep" &&
      saved.name === next &&
      saved.accessory === accessory
    ) {
      type(next);
      return;
    }
    start(async () => {
      fail("");
      const response = await safeAction(
        () =>
          saveAgentProfileAction(workspaceId, {
            name: next,
            version: saved.version,
            accessory,
            instructions,
          }),
        { locale, retries: 0 },
      );
      if (!response.ok) {
        fail(response.error);
        return;
      }
      if (!response.value.profile) {
        fail(response.value.error || t("Could not save view settings"));
        return;
      }
      const profile = response.value.profile;
      update(profile);
      type(profile.name);
      if (instructions.kind === "create" && profile.instructions)
        router.push("/w/" + slug + "/" + profile.instructions.id);
      else router.refresh();
    });
  }
  return (
    <div className="ai-me">
      <section className="settings-section" data-setting="personalize">
        <h2>{t("Personalization")}</h2>
        {!connected && (
          <p className="ai-me-disconnected">
            {zh
              ? "连接本机 Codex 后可以更改名称、外观和指令。"
              : "Connect local Codex to change the name, appearance and instructions."}
          </p>
        )}
        <div className="settings-choice">
          <div>
            <div className="settings-choice-title">{t("Name")}</div>
            <p>
              {zh
                ? "选择助手的自称。"
                : "Choose how your agent refers to itself."}
            </p>
          </div>
          <input
            disabled={disabled}
            maxLength={40}
            aria-label={t("Agent name")}
            className="ai-me-name"
            value={name}
            onChange={(e) => type(e.target.value)}
            placeholder="Jarvis"
            onBlur={(e) => {
              if (
                !(
                  e.relatedTarget instanceof Element &&
                  e.relatedTarget.closest(".ai-me-avatar")
                )
              )
                apply(saved.accessory);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                type(saved.name);
              }
              if (e.key === "Enter") {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
          />
        </div>
        <div className="settings-choice">
          <div>
            <div className="settings-choice-title">{t("Appearance")}</div>
            <p>{zh ? "设置助手的外观。" : "How your agent looks."}</p>
          </div>
          <Popover open={accessories} onOpenChange={show}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="ai-me-avatar focus-ring"
                disabled={disabled}
                aria-label={t("Appearance")}
              >
                <span>
                  <AgentAvatar accessory={saved.accessory} />
                </span>
                <ChevronDown />
              </button>
            </PopoverTrigger>
            <PopoverContent className="ai-me-icons" align="end">
              {ACCESSORIES.map((item) => {
                const label = accessoryNames[item][zh ? 1 : 0];
                return (
                  <button
                    className="focus-ring"
                    key={item}
                    title={label}
                    aria-label={label}
                    aria-pressed={saved.accessory === item}
                    onClick={() => {
                      show(false);
                      apply(item);
                    }}
                  >
                    <AgentAvatar accessory={item} />
                  </button>
                );
              })}
            </PopoverContent>
          </Popover>
        </div>
        <div className="settings-choice">
          <div>
            <div className="settings-choice-title">{t("Skills")}</div>
            <p>
              {zh
                ? "在资料库中查看和设置技能。"
                : "Find and configure skills in your Library."}
            </p>
          </div>
          <Link
            href={"/w/" + slug + "/library?tab=skills"}
            className="ai-pref-action focus-ring"
          >
            <BookOpen />
            {t("Open Library")}
          </Link>
        </div>
        <div className="settings-choice" data-setting="instructions">
          <div>
            <div className="settings-choice-title">{t("Instructions")}</div>
            <p>
              {zh
                ? "选择一个页面，告诉助手你希望它如何工作。"
                : "Choose a page of instructions for your agent to follow."}
            </p>
          </div>
          {!saved.instructions && (
            <SelectInstructions
              zh={zh}
              linked={false}
              busy={disabled}
              choose={(choice) => apply(saved.accessory, choice)}
              button={
                <span className="ai-pref-action">
                  <Plus />
                  {t("Add instructions")}
                </span>
              }
            />
          )}
        </div>
        {saved.instructions && (
          <div className="ai-me-page">
            {saved.instructions.icon ? (
              <PageGlyph icon={saved.instructions.icon} />
            ) : (
              <FileText />
            )}
            <span className="truncate">
              {saved.instructions.title || t("Untitled")}
            </span>
            <SelectInstructions
              zh={zh}
              linked
              busy={disabled}
              button={<PenLine />}
              choose={(choice) => apply(saved.accessory, choice)}
            />
            <Link
              className="ai-pref-action focus-ring"
              href={"/w/" + slug + "/" + saved.instructions.id}
            >
              {t("Open page")}
            </Link>
          </div>
        )}
        {error && (
          <p role="alert" className="memory-error">
            {error}
          </p>
        )}
      </section>
      <MemoryPreferences {...props} />
    </div>
  );
}
