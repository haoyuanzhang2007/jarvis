"use client";

import Link from "next/link";
import { useState, useRef } from "react";
import {
  BookOpen,
  ChevronRight,
  FileText,
  Files,
  Paperclip,
  Play,
  SlidersHorizontal,
  TextAlignStart,
  Unlink,
  X,
  Zap,
} from "lucide-react";
import {
  SKILL_DESCRIPTION_LIMIT,
  MAX_SKILL_FILES,
  skillTitle,
  runAgentSkill,
  type AgentSkill,
} from "@/lib/agent-skills";
import { useSkills } from "./skill-context";
import { Switch } from "./ui/switch";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

type Item = { skill: AgentSkill };
export function SkillSwitch({
  skill,
  property = "enabled",
  showLabel = false,
}: Item & {
  property?: "enabled" | "automatic" | "inEditor";
  showLabel?: boolean;
}) {
  const { zh, busy, save } = useSkills();
  const label =
    property === "enabled"
      ? zh
        ? "启用"
        : "Enabled"
      : property === "automatic"
        ? zh
          ? "自动使用"
          : "Use automatically"
        : zh
          ? "在页面中显示"
          : "Show in pages";
  const [target, setTarget] = useState<boolean>();
  return (
    <Switch
      id={showLabel ? undefined : "library-enabled-" + skill.pageId}
      checked={target ?? skill[property]}
      pending={target !== undefined}
      disabled={busy}
      aria-label={showLabel ? label : label + " · " + skillTitle(skill, zh)}
      size="sm"
      label={showLabel ? label : undefined}
      onCheckedChange={async (value) => {
        setTarget(value);
        await save({
          kind: "update",
          pageId: skill.pageId,
          version: skill.version,
          patch: { [property]: value },
        });
        setTarget(undefined);
      }}
    />
  );
}

export function SkillSettings({
  skill,
  library = false,
}: Item & { library?: boolean }) {
  const { zh, save, slug, busy } = useSkills();
  const [open, setOpen] = useState(false);
  const name =
    (zh ? "技能设置" : "Skill settings") + " · " + skillTitle(skill, zh);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="skill-settings-trigger shell-icon focus-ring"
          aria-label={name}
          title={name}
        >
          <SlidersHorizontal />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={name} className="skill-settings">
        <p className="truncate">{skillTitle(skill, zh)}</p>
        <SkillSwitch skill={skill} property="automatic" showLabel />
        {!skill.description && skill.automatic && (
          <small>
            {zh
              ? "先添加描述，AI 才知道何时使用这个技能。"
              : "Add a description so AI knows when to use this skill."}
          </small>
        )}
        <SkillSwitch skill={skill} property="inEditor" showLabel />
        <hr />
        {library ? (
          <Link
            href={`/w/${slug}/${skill.pageId}`}
            onClick={() => setOpen(false)}
            className="focus-ring"
          >
            <FileText />
            {zh ? "打开技能页面" : "Open skill page"}
          </Link>
        ) : (
          <Link
            href={`/w/${slug}/library?tab=skills`}
            onClick={() => setOpen(false)}
            className="focus-ring"
          >
            <BookOpen />
            {zh ? "在资料库中查看全部技能" : "See all skills in Library"}
          </Link>
        )}
        <button
          type="button"
          disabled={busy}
          className="focus-ring"
          onClick={() => {
            void save({
              kind: "unlink",
              pageId: skill.pageId,
              version: skill.version,
            });
            setOpen(false);
          }}
        >
          <Unlink />
          {zh ? "停止用作技能" : "Stop using as a skill"}
        </button>
      </PopoverContent>
    </Popover>
  );
}

export function SkillRun({
  skill,
  compact = false,
}: Item & { compact?: boolean }) {
  const { zh, busy } = useSkills();
  const label = zh ? "运行" : "Run";
  return (
    <button
      type="button"
      className="focus-ring skill-run"
      disabled={!skill.enabled || busy}
      title={
        skill.enabled
          ? label
          : zh
            ? "先启用这个技能"
            : "Enable this skill first"
      }
      aria-label={compact ? label + " · " + skillTitle(skill, zh) : label}
      onClick={() => runAgentSkill(skill.pageId)}
    >
      <Play fill="currentColor" />
      {!compact && label}
    </button>
  );
}

function SkillProperties({ skill }: Item) {
  const { zh, busy, save, slug } = useSkills();
  const [value, setValue] = useState(skill.description);
  const file = useRef<HTMLInputElement>(null);
  const key = { pageId: skill.pageId, version: skill.version };
  const label = zh ? "描述" : "Description";
  const cancel = useRef(false);
  return (
    <section className="page-skill" aria-label={zh ? "AI 技能" : "AI skill"}>
      <div className="skill-action-bar">
        <Link href={`/w/${slug}/library?tab=skills`} className="focus-ring">
          <Zap />
          {zh ? "技能" : "Skill"}
          <ChevronRight />
        </Link>
        <SkillSwitch skill={skill} showLabel />
        <SkillSettings skill={skill} />
        <SkillRun skill={skill} />
      </div>
      <div className="skill-field">
        <span>
          <TextAlignStart />
          {label}
        </span>
        <textarea
          rows={1}
          value={value}
          aria-label={label}
          className="focus-ring"
          placeholder={
            zh
              ? "这个技能能做什么，何时使用？"
              : "Describe what this skill does and when to use it"
          }
          maxLength={SKILL_DESCRIPTION_LIMIT}
          ref={(node) => {
            if (node) {
              node.style.height = "auto";
              node.style.height = node.scrollHeight + "px";
            }
          }}
          onChange={(e) => setValue(e.target.value)}
          onBlur={async () => {
            if (cancel.current) {
              cancel.current = false;
              return;
            }
            const description = value.trim();
            if (description !== skill.description) {
              await save({ kind: "update", ...key, patch: { description } });
            } else setValue(description);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setValue(skill.description);
              cancel.current = true;
              e.currentTarget.blur();
            } else if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
        />
      </div>
      <div className="skill-field">
        <span>
          <Files />
          {zh ? "文件" : "Files"}
        </span>
        <div className="skill-files">
          {skill.files.map((f) => (
            <div key={f.name}>
              <FileText />
              <span title={f.name} className="truncate">
                {f.name}
              </span>
              <button
                type="button"
                className="shell-icon focus-ring"
                disabled={busy}
                aria-label={(zh ? "移除 " : "Remove ") + f.name}
                onClick={() =>
                  void save({ kind: "removeFile", ...key, name: f.name })
                }
              >
                <X />
              </button>
            </div>
          ))}
          <input
            hidden
            type="file"
            ref={file}
            accept=".md,.markdown,.txt,.csv,.tsv"
            onChange={(e) => {
              const f = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (f) void save({ kind: "addFile", ...key }, f);
            }}
          />
          {skill.files.length < MAX_SKILL_FILES && (
            <button
              type="button"
              className="skill-add-file focus-ring"
              disabled={busy}
              onClick={() => file.current?.click()}
              title={
                zh ? "添加文本示例或模板" : "Add a text example or template"
              }
            >
              <Paperclip />
              {zh ? "添加文件" : "Add a file"}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
export function PageSkill({ pageId }: { pageId: string }) {
  const { skills } = useSkills();
  const skill = skills.find((s) => s.pageId === pageId);
  return skill ? (
    <SkillProperties
      key={skill.pageId + "-" + skill.description}
      skill={skill}
    />
  ) : null;
}
