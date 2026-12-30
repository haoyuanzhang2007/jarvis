"use client";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Check, Loader2, Mic, X } from "lucide-react";
import { toast } from "sonner";
import { clockTime, meetingData } from "@/lib/meeting-notes";
import { dictatedText, insertDictation } from "@/lib/chat-dictation";
import { useMeetingCapture } from "./editor/use-meeting-capture";

/** Only the native desktop app can offer dictation. Reusing the recognizer
 * keeps one microphone lease across meetings and chat. Partial results never
 * enter chat history, model routing or the controlled textarea. */
export function ChatDictation({
  locale,
  field,
  disabled,
  onActive,
  apply,
  reason = false,
}: {
  locale: string;
  reason?: boolean;
  field: RefObject<HTMLTextAreaElement | null>;
  disabled: boolean;
  onActive: (active: boolean) => void;
  apply: (value: string, caret: number) => void;
}) {
  const zh = locale.startsWith("zh");
  const [words, setWords] = useState("");
  const [discarded, discard] = useState(false);
  const save = useRef(false);
  const preview = useRef<HTMLDivElement>(null);
  const finish = useRef<HTMLButtonElement>(null);
  const source = useRef({ value: "", from: 0, to: 0 });
  const { phase, active, native, partial, seconds, start, command } =
    useMeetingCapture(
      locale,
      (items, _time, final) => {
        if (!save.current) return;
        const text = dictatedText(items);
        if (!final) {
          setWords(text);
          return;
        }
        save.current = false;
        const area = field.current;
        if (!area || !text) return;
        const { value, from, to } = source.current;
        // An external draft can arrive while the permission sheet is open.
        // Append in that case. Never replace any of the newer text.
        const next =
          area.value === value
            ? insertDictation(value, from, to, text)
            : insertDictation(
                area.value,
                area.value.length,
                area.value.length,
                text,
              );
        apply(next.value, next.caret);
      },
      (message) => {
        if (save.current) toast.error(message);
      },
      "dictation",
    );
  const live = dictatedText([{ text: words }], partial);
  const finishing = phase === "finishing";
  const ready = phase === "transcribing";
  useLayoutEffect(() => {
    if (!active) return;
    onActive(true);
    return () => onActive(false);
  }, [active, onActive]);
  useEffect(() => {
    if (ready) finish.current?.focus({ preventScroll: true });
  }, [ready]);
  useLayoutEffect(() => {
    const el = preview.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [live]);
  function cancel() {
    save.current = false;
    discard(true);
    command("stop");
  }
  useEffect(() => {
    if (!active) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel();
    }
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  });
  if (!native) return null;
  if (!active) {
    const label = reason && zh ? "语音输入" : zh ? "听写" : "Dictate";
    return (
      <button
        className="shell-icon focus-ring chat-mic"
        type="button"
        aria-label={label}
        title={zh ? "在这台电脑上听写" : "Dictate on this computer"}
        disabled={disabled}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          const area = field.current;
          if (!area || disabled) return;
          source.current = {
            value: area.value,
            from: area.selectionStart,
            to: area.selectionEnd,
          };
          setWords("");
          discard(false);
          save.current = true;
          const language = zh
            ? /TW|Hant/.test(locale)
              ? "zh-TW"
              : /HK/.test(locale)
                ? "zh-HK"
                : "zh-CN"
            : "auto";
          start(meetingData({ language }), false, false);
        }}
      >
        <Mic aria-hidden />
        {reason && <span>{label}</span>}
      </button>
    );
  }
  const status = finishing
    ? zh
      ? "正在结束听写…"
      : "Finishing dictation…"
    : ready
      ? zh
        ? "正在听写"
        : "Listening"
      : zh
        ? "正在准备听写…"
        : "Preparing dictation…";
  return (
    <div
      className="chat-dictation"
      role="group"
      aria-label={zh ? "本机听写" : "On-device dictation"}
    >
      <div
        className="chat-dictation-preview scrollbar-thin"
        ref={preview}
        dir="auto"
      >
        {discarded
          ? null
          : live || (
              <span>
                {zh ? "说出想输入的文字…" : "Speak to add text to your draft…"}
              </span>
            )}
      </div>
      <div className="chat-dictation-actions">
        {ready ? (
          <Mic aria-hidden />
        ) : (
          <Loader2 aria-hidden className="motion-safe:animate-spin" />
        )}
        <span role="status">{status}</span>
        {ready && <time>{clockTime(seconds)}</time>}
        <span className="flex-1" />
        <button
          type="button"
          className="shell-icon focus-ring"
          onClick={cancel}
          disabled={discarded}
          aria-label={zh ? "取消听写" : "Cancel dictation"}
          title={zh ? "取消听写 · Esc" : "Discard · Esc"}
        >
          <X />
        </button>
        <button
          type="button"
          className="assistant-send focus-ring"
          ref={finish}
          onClick={() => command("stop")}
          disabled={!ready}
          aria-label={zh ? "结束并插入草稿" : "Finish and insert in draft"}
          title={zh ? (reason ? "插入收藏理由" : "插入聊天草稿") : "Insert in draft"}
        >
          <Check />
        </button>
      </div>
    </div>
  );
}
