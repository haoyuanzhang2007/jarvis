# Live transcription and meeting notes on Mac

[简体中文](LOCAL_TRANSCRIPTION.zh-CN.md) · [Documentation](README.md)

Jarvis uses Apple SpeechAnalyzer and SpeechTranscriber with system language resources. Audio buffers stay on your Mac and text is saved with the page. Only AI tasks use your signed-in Codex account. They send the necessary text to the model and count toward your quota. [Apple’s WWDC25 speech recognition walkthrough](https://developer.apple.com/videos/play/wwdc2025/277/)

## Record a meeting

Search Settings for “meeting” to set the language, summary format and automatic summarization. The meeting model shortcut opens the corresponding task in AI settings. Changing defaults leaves saved meetings intact. Turn off automatic summaries for transcription alone.

1. Type `/meeting` or press ⌘⇧Y in the desktop editor. Choose a language in the block settings. Native recognition needs a supported Mac running macOS 26 or later, an available language and a desktop build compiled with the corresponding SDK. The first session may download language resources. In web previews and on older systems you can still take notes, paste text or import TXT, Markdown, VTT and SRT files.
2. Inform participants and get consent before transcribing. Choose the microphone alone or include system audio in the native dialog. Grant the corresponding permissions on first use. You can also select a local recording up to four hours long. No cloud transcription key is required.
3. Take notes, pause and resume during recording. Interim text appears as a preview. Final text is saved in the block. Microphone and Mac audio have separate labels. Click to rename them manually. Jarvis cannot distinguish individual speakers on one channel. Closing the page stops capture. To keep the last sentence, click Stop and wait for transcription and saving to finish before leaving.
4. With automatic summaries enabled, Jarvis submits the meeting notes and transcript after at least one minute of live recording or a completed audio import, provided there is recognized text. Otherwise generate a summary manually. Choose general, stand-up, project, sales or interview instructions and add meeting-specific requests. If the source changes during generation, stale results cannot overwrite newer content.
5. Click a numbered reference to jump to the utterance. Ask AI to check progress, separate decisions from proposals, draft a recap or answer a question. These tasks are read-only during recording. Afterwards, creating follow-up tasks launches a write-enabled assistant that inserts a checklist below the meeting. Undo it from the sidebar change receipt. Selected sources, assistant mode and page locks determine access.

## Text and context

- The `meetingNotes` block in `Page.content` stores notes, summaries, source order, timestamps, speaker labels, language and duration. Start another block as you approach 32,000 note characters, 160,000 transcript characters, 2,500 utterances or 24,000 summary characters. Existing recordings stay where you selected them.
- WebVTT and SRT imports preserve start times and overlaps. The importer handles voice tags, common character references and multiline cues. Valid WebVTT headers, styles, regions and comments stay out of summaries. Plain text passes through unchanged. See the [W3C WebVTT specification](https://www.w3.org/TR/webvtt1/).
- Standalone summaries use `/api/ai/meeting` with just this meeting’s text and format instructions. Jarvis checks edit permission first without reading other blocks. Long transcripts get an index of frequent names and retain original utterance numbers. The meeting task in AI settings selects the model.
- Sidebar requests, comments and meeting shortcuts use the workspace agent. With workspace search enabled, even a request about a specific meeting can draw on other notes, attachments and tables.
- `read_meeting` lists meetings on a page, reads notes, summaries or transcripts by block and searches by speaker or keyword. Results preserve numbers and timestamps. Continuation checks the version. By default `read_page` shows blocks and surrounding content. Use `mode=article` for full text including transcripts. Edits use page version checks and undoable writes.
- Meeting shortcuts pass only a block reference. The server resolves it within the current account and workspace. The activity log shows pages read and operation names. Answers may quote requested excerpts. For local-only use, disable automatic summaries and avoid AI requests about the meeting.
- Compare the [Notion Notetaker update](https://www.notion.com/releases/2026-12-01) and [meeting notes guide](https://www.notion.com/help/how-to-use-notion-notetaker). Jarvis supports AI collaboration inside the workspace. Meeting bots, enterprise meeting integrations and team distribution are outside its scope.

## Same-machine comparison

Tested on 2026-12-24 on an Apple M1 Pro with 16 GB RAM and macOS 27.2. The comparison used whisper.cpp v1.9.6 with Metal, 4 threads, beam size 5 and [large-v3-turbo Q8_0, 874 MB](https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-large-v3-turbo-q8_0.bin). Jarvis ships only the Apple recognition path.

| Public sample and error metric | Duration | Apple | Whisper | Paired difference in percentage points (95% interval) | Apple / Whisper batch time |
|---|---:|---:|---:|---:|---:|
| FLEURS Mandarin, 60 clips, character | 633.16 s | 9.02% | 8.58% | −0.44 [−1.43, 0.60] | 14.63 / 82.62 s |
| FLEURS US English, 60 clips, word | 572.46 s | 7.67% | 4.41% | −3.27 [−4.60, −1.98] | 20.69 / 68.65 s |
| ASCEND Chinese/English, 373 clips, mixed | 1554.92 s | 19.08% | 17.65% | −1.43 [−3.08, 0.18] | 64.23 / 396.14 s |

[FLEURS](https://huggingface.co/datasets/google/fleurs) revision `70bb2e84b976b7e960aa89f1c648e09c59f894dd` (CC BY 4.0) and [ASCEND](https://huggingface.co/datasets/CAiRE/ASCEND) revision `737e9800ae31be9932ba8464c80366559bd28424` (CC BY-SA 4.0). Only aggregate metrics are reported. Scoring normalized case, character width, traditional and simplified forms and punctuation. Units were Mandarin characters, English words or, for mixed speech, Chinese characters, English words and digit sequences. Differences are Whisper minus Apple with 5,000 paired resamples of matching clips. The mixed sample has only two speakers, so intervals reflect variation among these clips alone. English word recall was 35.34% for Apple and 67.78% for Whisper. Check technical terms, names and numbers against the original lecture.

**Streaming latency**. The test replayed 20 mixed clips of 3–8 seconds with 1.6-second gaps, feeding the app’s recognition pipeline every 50 ms at normal speed. In the first roughly 120 seconds, P50/P95 latency was 1.19 / 1.35 s to first interim text and 0.85 / 1.01 s from sentence end to final text. The probe and local system recognizer together averaged about 4.64% of one CPU core and peaked at about 110 MiB RSS. This excludes the rest of the UI, screen audio capture, GPU and Neural Engine activity.

After a fix for blank results, a 119.96-second replay of the same recordings produced 463 interim and 20 final results. P50/P95 was 1.23 / 1.36 s to first interim text and 0.86 / 1.02 s to final text after sentence end.

## Microphone and system audio

On 2026-12-26 a Mac test process with existing permissions ran the app’s capture and Apple recognition code. The built-in microphone and ScreenCaptureKit recorded two locally synthesized Mandarin sentences played over speakers, with a pause of about 1.95 s before resuming and stopping. In about 9.91 s of active capture the channels produced 7 and 8 interim results respectively and 3 final results each. Both captured the substance of both sentences. Apple substituted the homophone “计要” for “纪要” (meeting minutes). No Codex summary ran.

Speaker playback can reach the microphone too. Jarvis keeps the system copy when both channels in one recording start and end within 300 ms of each other, each segment lasts at least 1.5 s and both texts match after removing trailing punctuation with at least 8 letters or digits (including Chinese characters). Same-channel repeats, short replies and later repetitions stay separate. This rule excludes manual notes, imported subtitles and corrections.

Separate WebKit and Chromium tests replayed known dual-channel events in the meeting UI. Two duplicate pairs merged and one short local reply remained, giving three saved entries. Corrections and notes survived reopening. Run `npm run desktop:benchmark -- --meetings --webkit` to repeat the persistence test or omit `--webkit` for Chromium. This test uses no recording devices.

Hardware capture and page persistence were tested separately. Production permissions were left intact. First authorization, permission revocation during capture, overlapping speakers and distant background noise remain untested.
