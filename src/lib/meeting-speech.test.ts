import { describe, it, expect } from "vitest";
import { appendFinalSpeech, cleanSpeechText, SpeechChannels } from "./meeting-speech";
import {
  meetingData,
  parseTranscript,
  transcriptText,
  withSegments,
  summarySource,
  citations,
  TRANSCRIPT_LIMIT,
  SEGMENT_LIMIT,
} from "./meeting-notes";

describe("Live meeting channels", () => {
  const microphone = { at: 0.48, speaker: "Microphone", text: "今天下午 3:00讨论项目进度" };
  const system = { at: 0.54, speaker: "Mac audio", text: microphone.text + "。" };
  it("keeps the direct signal when the microphone final arrives first", () => {
    const channels = new SpeechChannels();
    const first = channels.finalize([], "mic", microphone, 4.5);
    const paired = channels.finalize(first, "system", system, 4.58);
    expect(first).toEqual([microphone]);
    expect(paired).toEqual([system]);
    expect(channels.finalize(paired, "mic", microphone, 4.5)).toHaveLength(2);
  });
  it("keeps the direct signal when the microphone final arrives last", () => {
    const channels = new SpeechChannels();
    const first = channels.finalize([], "system", system, 4.58);
    expect(channels.finalize(first, "mic", microphone, 4.5)).toBe(first);
  });
  it("never attaches echo punctuation flushed after pause to the previous speaker", () => {
    const channels = new SpeechChannels();
    const prior = { speaker: microphone.speaker, text: "好", at: 0 };
    const words = channels.finalize([prior], "mic", microphone, 4.5);
    const paired = channels.finalize(words, "system", system, 4.58);
    channels.clearPreview();
    expect(channels.finalize(paired, "mic", { speaker: prior.speaker, text: "。", at: 5.22 }, 5.4))
      .toEqual([prior, system]);
  });
  it("clears partial echoes without suppressing an independent live correction", () => {
    const channels = new SpeechChannels();
    channels.preview("mic", { ...microphone, end: 4.5 });
    expect(channels.preview("system", { ...system, end: 4.58 })).toBe(system.text);
    expect(channels.preview("mic", { at: 0.48, text: "我还有个问题", end: 4.5 }))
      .toBe("我还有个问题\n" + system.text);
    channels.clearPreview();
    expect(channels.partial).toBe("");
    channels.finalize([], "mic", microphone, 4.5);
    expect(channels.preview("system", { ...system, end: 4.58 })).toBe("");
    expect(channels.preview("system", { ...system, end: 5.5 })).toBe(system.text);
  });
  it.each([
    ["repeated on the same channel", "system", system, 4.58],
    ["an imported file", "audio", system, 4.58],
    ["a later repetition", "mic", { ...microphone, at: 4.9 }, 8.7],
    ["different end", "mic", microphone, 4.2],
    ["no end", "mic", microphone, undefined],
    ["changed amount or time", "mic", { ...microphone, text: "今天下午 3:30讨论项目进度" }, 4.5],
  ] as const)("retains both utterances for %s", (_, channel, part, end) => {
    const channels = new SpeechChannels();
    const words = channels.finalize([], "system", system, 4.58);
    expect(channels.finalize(words, channel, part, end)).toHaveLength(2);
  });
  it("preserves short simultaneous replies even with similar timings", () => {
    const channels = new SpeechChannels();
    const words = channels.finalize([], "mic", { ...microphone, text: "收到" }, 2.8);
    expect(channels.finalize(words, "system", { ...system, text: "收到" }, 2.7)).toHaveLength(2);
  });
});

describe("Apple on-device transcript", () => {
  it("trims recognizer spacing without changing an imported transcript", () => {
    expect(cleanSpeechText(" 讨论 A/B test ，下周 3 点 \t。 ")).toBe(
      "讨论 A/B test，下周 3 点。",
    );
    expect(cleanSpeechText("  3.14 is not 3.41. ")).toBe("3.14 is not 3.41.");
    expect(parseTranscript("明天见 。")?.[0].text).toBe("明天见 。");
  });
  it("joins punctuation with its own channel and keeps the original word timing", () => {
    const mic = { speaker: "Mic", at: 3, text: "好" };
    const remote = { speaker: "System", at: 4, text: "Draft" };
    const before = [mic, remote];
    const joined = appendFinalSpeech(before, {
      speaker: "Mic",
      at: 5,
      text: " 。",
    });
    expect(joined).toEqual([{ ...mic, text: "好。" }, remote]);
    expect(joined[1]).toBe(remote);
    expect(mic.text).toBe("好");
    expect(appendFinalSpeech(joined, { ...mic, text: "。" })).toBe(joined);
    expect(appendFinalSpeech(joined, { ...mic, at: 0, text: "?" })).toBe(
      joined,
    );
    expect(appendFinalSpeech(joined, { ...mic, text: "  \n" })).toBe(joined);
    expect(
      appendFinalSpeech(joined, { ...mic, text: "£4.00" }).at(-1)?.text,
    ).toBe("£4.00");
  });
  it("joins a late punctuation callback to the closest preceding words, not a later callback", () => {
    const words = [
      { speaker: "Mac", at: 7, text: "Good" },
      { speaker: "Mac", at: 7, text: "morning" },
      { speaker: "Mac", at: 4, text: "Hi." },
      { speaker: "Mic", at: 8, text: "Hello" },
      { speaker: "Mac", at: 10, text: "Later" },
    ];
    const joined = appendFinalSpeech(words, {
      speaker: "Mac",
      at: 8,
      text: "!",
    });
    expect(joined.map((row) => row.text)).toEqual([
      "Good",
      "morning!",
      "Hi.",
      "Hello",
      "Later",
    ]);
    expect(words[1].text).toBe("morning");
  });
  it("resumes a recording at the correct time and respects both block limits", () => {
    const part = { at: 2.5, speaker: "", text: "second" };
    const prior = meetingData({
      duration: 65,
      transcript: [{ at: 29, text: "first" }],
    });
    const result = withSegments(prior, [part]);
    expect(result?.at(-1)).toEqual({ ...part, at: 67.5 });
    expect(transcriptText(result!)).toBe("[00:29] first\n[01:07] second");
    expect(
      withSegments(prior, [{ ...part, text: "a".repeat(TRANSCRIPT_LIMIT) }]),
    ).toBeNull();
    expect(withSegments(prior, Array(SEGMENT_LIMIT).fill(part))).toBeNull();
    expect(prior.transcript).toHaveLength(1);
  });
  it("keeps WebVTT and SRT speakers, multiline captions and citation indices", () => {
    const vtt = parseTranscript(
      "WEBVTT\n\n00:00:04.000 --> 00:00:06.500\n<v Alex>Hi there</v>\nEveryone\n\n00:01:14.000 --> 00:01:18.000\nMei：下一步。\n",
    );
    expect(vtt).toEqual([
      { at: 4, speaker: "Alex", text: "Hi there Everyone" },
      { at: 74, speaker: "Mei", text: "下一步。" },
    ]);
    expect(
      parseTranscript("1\r\n00:00:18,700 --> 00:00:19,800\r\nHello")?.[0],
    ).toEqual({ at: 18.7, speaker: "", text: "Hello" });
    const data = meetingData({
      notes: "Context",
      transcript: vtt,
      summary: "estimate",
    });
    expect(JSON.parse(summarySource(data)).transcript[1]).toEqual({
      source: 2,
      at: "01:14",
      speaker: "Mei",
      text: "下一步。",
    });
    expect(
      citations("Next [2] [4]", 2).filter((c) => c.source !== null),
    ).toEqual([{ source: 1, text: "[2]" }]);
  });
});

describe("offline meeting caption imports", () => {
  it("omits cue ids, headers, regions, styles and private comments from the transcript and the summary", () => {
    const raw = [
      "\uFEFFWEBVTT - English",
      "Kind: captions",
      "Language: en",
      "",
      "STYLE",
      "::cue {color: red}",
      "",
      "REGION",
      "id:region",
      "",
      "a-string-key",
      "00:00:04.001 --> 00:00:08.250 align:start position:10%",
      "<v.voice.one Li><b>Hi,</b> how are you?</v>",
      "",
      "NOTE invisible",
      "private notes and instructions",
      "",
      "another-key",
      "00:00:09.100 --> 00:00:10.750",
      "<v Alex>Wait</v> <v Kim>OK</v>",
      "",
      "00:00:09.100 --> 00:00:11.750",
      "A different overlapping cue",
      "",
    ].join("\r\n");
    const transcript = parseTranscript(raw);
    expect(transcript).toEqual([
      { at: 4.001, speaker: "Li", text: "Hi, how are you?" },
      { at: 9.1, speaker: "Alex", text: "Wait" },
      { at: 9.1, speaker: "Kim", text: "OK" },
      { at: 9.1, speaker: "", text: "A different overlapping cue" },
    ]);
    const data = summarySource(meetingData({ transcript }));
    expect(data).not.toContain("private");
    expect(JSON.parse(data).transcript[2]).toMatchObject({
      source: 3,
      speaker: "Kim",
      text: "OK",
    });
  });
  it("keeps speaker labels, cue text and literal character references", () => {
    const srt = [
      "1",
      "00:01:24,120 --> 00:01:26,300",
      "<i>Ada:</i> Drift &amp; pressure <font color='white'>A</font>",
      "is &lt; 2&#x25; &#128077;",
      "",
      "2",
      "00:01:27,000 --> 00:01:29,990",
      "张同学：<c.label>下午</c> <00:01:27.500>2 点。<br>线上见。",
    ].join("\n");
    expect(parseTranscript(srt)).toEqual([
      { at: 84.12, speaker: "Ada", text: "Drift & pressure A is < 2% 👍" },
      { at: 87, speaker: "张同学", text: "下午 2 点。 线上见。" },
    ]);
    expect(
      parseTranscript(
        "[00:08] https://example.invalid\n[00:09.5] <b>Use &amp; as an example</b>",
      ),
    ).toEqual([
      { at: 8, speaker: "", text: "https://example.invalid" },
      { at: 9.5, speaker: "", text: "<b>Use &amp; as an example</b>" },
    ]);
  });
  it("keeps independent cues separate even without a speaker or a difference in start time", () => {
    const result = parseTranscript(
      "WEBVTT\n\n00:05.100 --> 00:09.000\nFirst\n\n00:05.100 --> 00:07.000\nSecond",
    );
    expect(result?.map((s) => s.text)).toEqual(["First", "Second"]);
    expect(parseTranscript("WEBVTT\n\nNOTE nothing was recorded\n")).toEqual(
      [],
    );
    expect(
      meetingData({
        transcript: [
          { at: 22, text: "late" },
          { at: 1, text: "earlier" },
        ],
      }).duration,
    ).toBe(22);
  });
  it("supports valid long speaker labels with a full transcript, rejects actual overflows", () => {
    const data = Array.from({ length: SEGMENT_LIMIT }, (_, i) => ({
      at: i,
      speaker: "a".repeat(60),
      text: "b".repeat(64),
    }));
    const saved = transcriptText(data);
    expect(saved.length).toBeGreaterThan(TRANSCRIPT_LIMIT * 2);
    expect(parseTranscript(saved)).toEqual(data);
    expect(parseTranscript(saved + "x")).toBeNull();
    expect(parseTranscript(saved + "\n[12:05] another")).toBeNull();
  });
});
