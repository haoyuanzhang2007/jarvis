"use client";

import { useState, useRef, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Title, Description } from "@radix-ui/react-dialog";
import {
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  FilePlus,
  FileText,
  GraduationCap,
  ListChecks,
  NotebookPen,
  PenLine,
  Plus,
  Search,
  Unlink,
  X,
} from "lucide-react";
import {
  ACCESSORIES,
  accessoryNames,
  INSTRUCTION_KINDS,
  instructionLabels,
  type AgentProfile,
} from "@/lib/agent-profile";
import type { ProfileInput } from "@/server/agent/profile";
import { saveAgentProfileAction } from "@/server/actions/agent";
import { Dialog, DialogContent } from "./ui/dialog";
import { Popover, PopoverTrigger, PopoverContent } from "./ui/popover";
import { AgentAvatar, Ornament } from "./agent-avatar";
import { useWorkspacePages } from "./workspace-pages";
import { PageGlyph } from "./page-glyph";

type Choice = ProfileInput["instructions"];

export function SelectInstructions({
  zh,
  busy,
  button,
  linked,
  meeting = false,
  choose,
}: {
  zh: boolean;
  busy: boolean;
  button: ReactNode;
  linked: boolean;
  meeting?: boolean;
  choose: (choice: Choice) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, filter] = useState("");
  const [picking, setPicking] = useState(false);
  const tree = useWorkspacePages();
  const pages = [...tree.values()]
    .filter(
      (page) =>
        page.type === "PAGE" &&
        page.title
          .toLocaleLowerCase()
          .includes(query.trim().toLocaleLowerCase()),
    )
    .slice(0, 45);
  const label = meeting ? (zh ? "选择会议指令页" : "Choose meeting instructions") : zh ? "选择指令页" : "Choose instructions";
  const apply = (value: Choice) => {
    setOpen(false);
    choose(value);
  };
  const icons = {
    custom: FilePlus,
    study: GraduationCap,
    writing: NotebookPen,
    project: ListChecks,
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setPicking(false);
        filter("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          className="focus-ring"
          disabled={busy}
          type="button"
          aria-label={linked || meeting ? label : undefined}
        >
          {button}
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="agent-instructions-menu"
        align="end"
        aria-label={label}
        collisionPadding={15}
        onKeyDown={(event) => {
          if (event.key === "Escape" && picking) {
            event.preventDefault();
            event.stopPropagation();
            setPicking(false);
          }
        }}
      >
        {picking ? (
          <>
            <div className="agent-instructions-search">
              <button
                type="button"
                className="focus-ring"
                aria-label={zh ? "返回" : "Back"}
                onClick={() => setPicking(false)}
              >
                <ChevronLeft />
              </button>
              <input
                autoFocus
                type="text"
                value={query}
                onChange={(e) => filter(e.target.value)}
                placeholder={zh ? "选择现有页面…" : "Choose an existing page…"}
                aria-label={zh ? "搜索页面" : "Search pages"}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.nativeEvent.isComposing &&
                    pages[0]
                  ) {
                    e.preventDefault();
                    apply({ kind: "link", pageId: pages[0].id });
                  }
                }}
              />
            </div>
            <div className="scrollbar-thin">
              {pages.map((page) => (
                <button
                  type="button"
                  key={page.id}
                  onClick={() => apply({ kind: "link", pageId: page.id })}
                  className="focus-ring"
                >
                  <PageGlyph icon={page.icon} />
                  <span className="truncate">
                    {page.title || (zh ? "无标题" : "Untitled")}
                  </span>
                </button>
              ))}
              {!pages.length && (
                <p>{zh ? "没有匹配的页面" : "No pages found"}</p>
              )}
            </div>
            <p>
              {zh
                ? "能编辑此页面的其他人也能影响助手偏好。"
                : "Anyone who can edit this page can influence your agent’s preferences."}
            </p>
          </>
        ) : (
          <>
            <button
              type="button"
              className="focus-ring"
              onClick={() => setPicking(true)}
            >
              <Search />
              {zh ? "选择现有页面" : "Choose an existing page"}
              <ChevronRight className="ms-auto" />
            </button>
            {!meeting && INSTRUCTION_KINDS.map((template, index) => {
              const Icon = icons[template];
              return (
                <div key={template}>
                  {index === 1 && (
                    <h4>{zh ? "从模板开始" : "Start with a template"}</h4>
                  )}
                  <button
                    type="button"
                    className="focus-ring"
                    onClick={() => apply({ kind: "create", template })}
                  >
                    <Icon />
                    {instructionLabels[template][zh ? 1 : 0]}
                  </button>
                </div>
              );
            })}
            {linked && (
              <>
                <hr />
                <button
                  type="button"
                  className="focus-ring"
                  onClick={() => apply({ kind: "remove" })}
                >
                  <Unlink />
                  {zh ? "移除指令，保留页面" : "Unlink instructions"}
                </button>
              </>
            )}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function AgentPersonalization({
  workspaceId,
  slug,
  locale,
  initial,
  onDismiss,
  onNavigate,
}: {
  workspaceId: string;
  slug: string;
  locale: string;
  initial: AgentProfile;
  onDismiss: () => void;
  onNavigate: () => void;
}) {
  const router = useRouter();
  const [profile, setProfile] = useState(initial);
  const [name, setName] = useState(initial.name);
  const [item, setItem] = useState(initial.accessory);
  const [busy, start] = useTransition();
  const [error, setError] = useState("");
  const [open, setOpen] = useState(true);
  const navigating = useRef(false);
  const zh = locale.startsWith("zh");
  const instructions = profile.instructions;
  const meeting = profile.meetingInstructions;
  const close = (target?: string) => {
    navigating.current = !!target;
    setOpen(false);
    if (target) {
      onNavigate();
      router.push("/w/" + slug + "/" + target);
    }
  };
  const save = (choice: Choice = { kind: "keep" }, edit = false, forMeeting = false) => {
    const editId = forMeeting ? meeting?.id : instructions?.id;
    if (busy) return;
    const next = name.trim() || "Jarvis";
    if (
      choice.kind === "keep" &&
      next === profile.name &&
      item === profile.accessory
    ) {
      close(edit ? editId : undefined);
      return;
    }
    setError("");
    start(async () => {
      try {
        const result = await saveAgentProfileAction(workspaceId, {
          name: next,
          accessory: item,
          version: profile.version,
          instructions: forMeeting ? { kind: "keep" } : choice,
          ...(forMeeting && { meetingInstructions: choice }),
        });
        if (!result.profile) {
          setError(
            result.error || (zh ? "保存失败" : "Could not save settings"),
          );
          return;
        }
        setProfile(result.profile);
        setName(result.profile.name);
        if (choice.kind === "create" || edit)
          close(forMeeting ? result.profile.meetingInstructions?.id : result.profile.instructions?.id);
        else if (choice.kind === "keep") close();
        router.refresh();
      } catch {
        setError(
          zh
            ? "无法保存设置，请重试。"
            : "Could not save your preferences. Try again.",
        );
      }
    });
  };
  const select = (direction: number) => {
    const index = ACCESSORIES.indexOf(item);
    setItem(
      ACCESSORIES[
        (index + direction + ACCESSORIES.length) % ACCESSORIES.length
      ],
    );
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) save();
      }}
    >
      <DialogContent
        className="agent-personalize"
        overlayClassName="agent-personalize-backdrop"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement)?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => {
          if (navigating.current) event.preventDefault();
          onDismiss();
        }}
        aria-busy={busy}
      >
        <Title>
          {zh ? "个性化你的 Jarvis" : "Personalize your Jarvis"}
        </Title>
        <Description className="sr-only">
          {zh
            ? "设置名称、配饰和个人指令，关闭时会自动保存。"
            : "Choose a name, accessories and instructions. Changes save on close."}
        </Description>
        <button
          type="button"
          className="agent-profile-close focus-ring"
          aria-label={zh ? "保存并关闭" : "Save and close"}
          disabled={busy}
          onClick={() => save()}
        >
          <X />
        </button>
        <div className="agent-profile-preview">
          <button
            type="button"
            className="focus-ring"
            aria-label={zh ? "上一个配饰" : "Previous accessory"}
            disabled={busy}
            onClick={() => select(-1)}
          >
            <ChevronLeft />
          </button>
          <span className="assistant-symbol">
            <AgentAvatar accessory={item} />
          </span>
          <button
            type="button"
            className="focus-ring"
            aria-label={zh ? "下一个配饰" : "Next accessory"}
            disabled={busy}
            onClick={() => select(1)}
          >
            <ChevronRight />
          </button>
        </div>
        <input
          className="agent-profile-name"
          value={name}
          disabled={busy}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              save();
            }
          }}
          maxLength={40}
          aria-label={zh ? "助手名称" : "Agent name"}
          placeholder="Jarvis"
          onFocus={(event) => event.target.select()}
        />
        <h3>{zh ? "指令" : "Instructions"}</h3>
        <div className="agent-profile-instructions">
          <span className="agent-profile-file">
            {instructions ? (
              <PageGlyph icon={instructions.icon} />
            ) : (
              <FileText />
            )}
          </span>
          <span className="truncate">
            {instructions
              ? instructions.title || (zh ? "无标题" : "Untitled")
              : zh
                ? "告诉助手你的工作偏好"
                : "Tell your agent how to work with you"}
          </span>
          {instructions && (
            <button
              type="button"
              className="focus-ring"
              disabled={busy}
              onClick={() => save({ kind: "keep" }, true)}
            >
              <PenLine />
              {zh ? "编辑指令" : "Edit instructions"}
            </button>
          )}
          <SelectInstructions
            zh={zh}
            busy={busy}
            linked={!!instructions}
            choose={save}
            button={
              instructions ? (
                <Ellipsis />
              ) : (
                <>
                  <Plus />
                  {zh ? "添加指令" : "Add instructions"}
                </>
              )
            }
          />
        </div>
        <h3>{zh ? "会议指令" : "Meeting instructions"}</h3>
        <div className="agent-profile-instructions">
          <span className="agent-profile-file">
            {meeting ? <PageGlyph icon={meeting.icon} /> : <FileText />}
          </span>
          <span className="truncate">
            {meeting ? meeting.title || (zh ? "无标题" : "Untitled") :
              zh ? "用页面指定会议纪要的格式" : "Choose a page for meeting summaries"}
          </span>
          {meeting && (
            <button type="button" className="focus-ring" disabled={busy} onClick={() => save({ kind: "keep" }, true, true)}>
              <PenLine />{zh ? "编辑指令" : "Edit instructions"}
            </button>
          )}
          <SelectInstructions meeting zh={zh} busy={busy} linked={!!meeting}
            choose={choice => save(choice, false, true)}
            button={meeting ? <Ellipsis /> : <><Plus />{zh ? "添加指令" : "Add instructions"}</>}
          />
        </div>
        {error && (
          <div className="agent-profile-error" role="alert">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => {
                router.refresh();
                close();
              }}
            >
              {zh ? "放弃未保存的更改" : "Discard unsaved changes"}
            </button>
          </div>
        )}
        <div
          className="agent-accessories"
          role="group"
          aria-label={zh ? "配饰" : "Accessories"}
        >
          {ACCESSORIES.map((option) => {
            const label = accessoryNames[option][zh ? 1 : 0];
            return (
              <button
                type="button"
                key={option}
                className="focus-ring"
                title={label}
                aria-label={label}
                aria-pressed={option === item}
                disabled={busy}
                onClick={() => setItem(option)}
              >
                <Ornament item={option} />
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
