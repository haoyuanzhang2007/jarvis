"use client";
import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listenShell } from "@/lib/runtime-mode";
import {
  type MeetingData,
  type Segment,
  type Language,
  withSegments,
} from "@/lib/meeting-notes";
import { SpeechChannels } from "@/lib/meeting-speech";
import { desktopLabel } from "@/lib/desktop-locale";

export const MEETING_EVENT = "meeting://speech";
type Command = "dictate" | "start" | "upload" | "pause" | "resume" | "stop";
type Phase =
  "idle" | "confirm" | "preparing" | "transcribing" | "paused" | "finishing";
type Session = {
  id: string;
  zh: boolean;
  auto: boolean;
  channels: SpeechChannels;
  alive: number;
  language: Language;
  file: boolean;
  before: MeetingData;
  words: Segment[];
  seconds: number;
  limit: boolean;
};
export type SpeechMessage = {
  id: string;
  kind: string;
  text?: string;
  at?: number;
  end?: number;
  source?: string;
};
const failures: Record<string, string> = {
  unsupported:
    "On-device transcription requires a supported Mac with macOS 26 or later.",
  language:
    "On-device recognition is unavailable for this language. Choose a different language.",
  model: "Install this speech language on your Mac, then try again.",
  microphone:
    "Allow microphone access for Jarvis in System Settings and check the input device.",
  system:
    "Mac audio was unavailable. Check Screen & System Audio Recording in System Settings, or use only the microphone.",
  busy: "Finish the other transcription first.",
  format: "Choose a supported, local audio file up to 4 hours long.",
  timeout:
    "Transcription stopped because the meeting window is no longer available.",
  interrupted: "Transcription stopped. Check your audio device and resume.",
  unavailable:
    "Couldn’t start transcription. You can still paste a transcript.",
};
function request(session: Session, command: Command) {
  window.location.assign(
    "/_latent/meeting/" +
      command +
      "/" +
      session.id +
      "/" +
      session.language +
      "/" +
      (session.zh ? "zh" : "en") +
      "/" +
      (session.auto ? "auto" : "manual"),
  );
}
export function useMeetingCapture(
  locale: string,
  receive: (
    transcript: Segment[],
    duration: number,
    final: boolean,
    summarize: boolean,
    completed?: boolean,
  ) => void,
  fail: (error: string) => void,
  purpose: "meeting" | "dictation" = "meeting",
) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [file, setFile] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [partial, setPartial] = useState("");
  const [native, setNative] = useState(false);
  const session = useRef<Session | null>(null);
  const receiver = useRef({ receive, fail, locale });
  useEffect(() => {
    receiver.current = { receive, fail, locale };
  }, [receive, fail, locale]);
  useEffect(() => {
    const available = isTauri() && /^(Mac|Win)/i.test(navigator.platform);
    setNative(available);
    if (!available) return;
    const stop = () => {
      const current = session.current;
      session.current = null;
      if (current) request(current, "stop");
    };
    const off = listenShell(MEETING_EVENT, (raw) => {
      const current = session.current;
      if (!current || !raw || typeof raw !== "object") return;
      const evt = raw as SpeechMessage;
      if (evt.id !== current.id) return;
      current.alive = evt.kind === "confirm" ? Infinity : Date.now();
      const { locale, receive, fail } = receiver.current;
      const label = (name: string) => {
        if (/^win/i.test(navigator.platform)) {
          const zh = locale.startsWith("zh");
          if (name === "Computer audio") return zh ? "电脑声音" : name;
          if ([failures.language,failures.model,failures.unsupported].includes(name))
            return zh ? "请在 Windows 设置中安装与会议语言对应的语音识别包。" : "Install a Windows speech pack for this language in Settings.";
          if (name === failures.system) return zh ? "无法录制电脑声音，请检查播放设备或仅使用麦克风。" : "Check your playback device or use only the microphone.";
          if (name === failures.microphone) return zh ? "请在 Windows 隐私设置中允许桌面应用使用麦克风。" : "Allow desktop apps to access the microphone in Windows Settings.";
        }
        return desktopLabel(locale, name);
      };
      const at =
        Number.isFinite(evt.at) && evt.at! >= 0 ? evt.at! : current.seconds;
      const text = typeof evt.text === "string" ? evt.text : "";
      if (evt.kind === "preparing") setPhase("preparing");
      if (evt.kind === "recording") {
        current.channels = new SpeechChannels();
        setPhase("transcribing");
      }
      if (evt.kind === "paused") {
        current.channels.clearPreview();
        setPartial("");
        setPhase("paused");
      }
      const channel = evt.source ?? "audio";
      if (evt.kind === "finishing") setPhase("finishing");
      if (
        evt.kind === "time" ||
        evt.kind === "complete" ||
        evt.kind === "final"
      ) {
        current.seconds = Math.max(
          current.seconds,
          at,
          Number.isFinite(evt.end) ? evt.end! : 0,
        );
        setSeconds(current.seconds);
      }
      if (evt.kind === "partial") {
        setPartial(current.channels.preview(channel, { at, text, end: evt.end }));
      }
      if (evt.kind === "final" && !current.limit) {
        const speaker =
          evt.source === "mic"
            ? label("Microphone")
            : evt.source === "system"
              ? label(/^win/i.test(navigator.platform) ? "Computer audio" : "Mac audio")
              : "";
        const words = current.channels.finalize(current.words, channel, { at, text, speaker }, evt.end);
        setPartial(current.channels.partial);
        if (words === current.words) return;
        const transcript = withSegments(current.before, words);
        if (!transcript) {
          current.limit = true;
          setPhase("finishing");
          request(current, "stop");
          fail(label("This block is full. Continue in a new meeting block."));
          return;
        }
        current.words = words;
        // Persist final utterances as they arrive. Avoid replacing the whole
        // document or overwriting the participant's parallel handwritten notes.
        receive(
          transcript,
          current.before.duration + current.seconds,
          false,
          false,
        );
      }
      if (["error", "cancelled", "complete"].includes(evt.kind)) {
        session.current = null;
        setPhase("idle");
        setSeconds(0);
        setPartial("");
        if (evt.kind === "error")
          fail(
            label(
              Object.hasOwn(failures, text)
                ? failures[text]
                : failures.unavailable,
            ),
          );
        if (evt.kind === "complete" && !current.words.length && !current.limit)
          fail(label("No speech was recognized."));
        if (current.words.length) {
          const transcript = withSegments(
            current.before,
            current.words.sort((a, b) => a.at - b.at),
          );
          if (transcript)
            receive(
              transcript,
              current.before.duration + current.seconds,
              true,
              evt.kind === "complete" &&
                current.auto &&
                !current.limit &&
                (current.file ||
                  current.before.duration + current.seconds >= 60),
              evt.kind === "complete" && !current.limit,
            );
        }
      }
    });
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      off?.();
      stop();
    };
  }, []);
  const active = phase !== "idle";
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      const active = session.current;
      if (!active || Date.now() - active.alive <= 15000) return;
      session.current = null;
      request(active, "stop");
      setPhase("idle");
      setSeconds(0);
      setPartial("");
      receiver.current.fail(
        desktopLabel(receiver.current.locale, failures.timeout),
      );
    }, 3000);
    return () => clearInterval(timer);
  }, [active]);
  function start(before: MeetingData, file = false, auto = true) {
    if (!native || session.current) return;
    if (purpose === "dictation") {
      auto = false;
      file = false;
    }
    const current: Session = {
      id: crypto.randomUUID(),
      zh: locale.startsWith("zh"),
      auto,
      channels: new SpeechChannels(),
      alive: Date.now(),
      language: before.language,
      file,
      before,
      words: [],
      seconds: 0,
      limit: false,
    };
    session.current = current;
    setFile(file);
    setPhase("confirm");
    request(
      current,
      purpose === "dictation" ? "dictate" : file ? "upload" : "start",
    );
  }
  function command(action: "pause" | "resume" | "stop") {
    const current = session.current;
    if (!current) return;
    if (action === "stop") setPhase("finishing");
    request(current, action);
  }
  return { phase, file, native, command, start, partial, seconds, active };
}
