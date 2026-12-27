"use client";

import { useState } from "react";
import {
  ArrowUp,
  Clock3,
  ListChecks,
  MessageCircle,
  PenLine,
  ScanText,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useSkills } from "@/components/skill-context";
import { desktopLabel } from "@/lib/desktop-locale";

const shortcuts = [
  {
    id: "catch-up",
    icon: Clock3,
    label: "Catch me up",
    prompt:
      "Catch me up on this meeting so far. Give me the latest decisions, open questions and next steps. Include timestamps for the key points.",
    zh: "帮我跟上这场会议的进度。简述目前的决定、待确认的问题和下一步，给出关键发言的时间。",
  },
  {
    id: "decisions",
    icon: ScanText,
    label: "What did we decide?",
    prompt:
      "What did we decide in this meeting? Separate final decisions from proposals and show when each decision was made.",
    zh: "这场会议做了哪些决定？区分最终决定和提议，并给出对应的发言时间。",
  },
  {
    id: "recap",
    icon: PenLine,
    label: "Draft a recap",
    prompt:
      "Draft a short recap of this meeting in chat. Include decisions and agreed next steps with owners and dates where stated. Do not send it.",
    zh: "在对话里起草一份简短的会后回顾，写明决定和商定的下一步，保留已明确的负责人和日期。不要发送给其他人。",
  },
  {
    id: "tasks",
    icon: ListChecks,
    label: "Create follow-up tasks",
    prompt:
      "Read this meeting’s notes and transcript. Insert any agreed follow-up tasks as a checklist directly below this meeting block. Preserve stated owners and deadlines. Skip duplicates and leave everything else unchanged.",
    zh: "阅读本次会议的笔记和转写原文，把已商定的跟进事项写成可勾选的待办清单，插入本次会议记录正下方。保留已明确的负责人和期限，跳过重复事项，其他内容保持不变。",
  },
] as const;

export function MeetingActions({
  pageId,
  blockId,
  locale,
  live,
  close,
  tasksOnly = false,
}: {
  pageId: string;
  blockId: unknown;
  locale: string;
  live: boolean;
  close: () => void;
  tasksOnly?: boolean;
}) {
  const { available, submit, zh } = useSkills();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const t = (key: string) => desktopLabel(locale, key);
  if (!available || !submit) return null;
  const run = (prompt: string, id = "ask", label = "Ask AI") => {
    if (typeof blockId !== "string" || !blockId) {
      toast.error(zh ? "请先保存这条会议记录。" : "Save this meeting first.");
      return;
    }
    if (!prompt.trim() || (live && id === "tasks")) return;
    setOpen(false);
    setQuestion("");
    close();
    // Only the block id travels as a reference. Keep the user's text separate
    // from the transcript and never paste meeting content into the composer.
    submit({
      pageId,
      meetingBlockId: blockId,
      withoutSelection: true,
      anchor: () => undefined,
      release: () => {},
      skill: {
        id: "meeting-" + id,
        label: t(label),
        icon: Sparkles,
        hint: "",
        aliases: "",
        prompt: prompt.trim(),
        readOnly: live || !(id === "tasks" || id === "ask"),
      },
    });
  };
  const buttons = shortcuts.map(
    ({ id, label, icon: Icon, prompt, zh: local }) => {
      if ((tasksOnly && id !== "tasks") || (live && id === "tasks"))
        return null;
      return (
        <button
          type="button"
          key={id}
          className="meet-action focus-ring"
          onClick={() => run(zh ? local : prompt, id, label)}
        >
          <Icon aria-hidden />
          {t(label)}
        </button>
      );
    },
  );
  if (tasksOnly) return <>{buttons}</>;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button className="meet-action focus-ring" type="button">
          <MessageCircle aria-hidden />
          {t("Ask AI")}
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="meeting-menu meeting-questions w-80"
        align="start"
        aria-label={t("Ask about this meeting")}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(question);
          }}
        >
          <input
            maxLength={4000}
            value={question}
            autoComplete="off"
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                (e.nativeEvent.isComposing || e.keyCode === 229)
              )
                e.preventDefault();
            }}
            aria-label={t("Ask about this meeting")}
            placeholder={t("Ask about this meeting") + "…"}
          />
          <button
            type="submit"
            className="shell-icon focus-ring"
            disabled={!question.trim()}
            aria-label={t("Send")}
          >
            <ArrowUp />
          </button>
        </form>
        {buttons}
        {live && (
          <p className="meet-hint">{t("Read-only during transcription")}</p>
        )}
      </PopoverContent>
    </Popover>
  );
}
