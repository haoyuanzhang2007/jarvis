import type { Segment } from "./meeting-notes";

const punctuation = /^[.?!,;:…、，。？！：；]+$/;

// Only apply to speech recognition events. Pasted notes, captions, exact
// quotations and the participant's subsequent corrections are left alone.
export function cleanSpeechText(value: string) {
  return value
    .replaceAll("\0", "")
    .trim()
    .replace(/[ \t\u3000]+(?=[。，、？！：；…）》」』】])/g, "");
}

/** SpeechTranscriber sometimes finalizes a trailing punctuation mark on its
 * own. Keep the word's timestamp and citation number. Inputs from two audio
 * channels can be interleaved and may finalize in a different order. */
export function appendFinalSpeech(words: Segment[], part: Segment) {
  const text = cleanSpeechText(part.text);
  if (!text) return words;
  if (!punctuation.test(text))
    return [...words, { ...part, text }];
  let nearest = -1;
  for (let i = words.length - 1; i >= 0; i--) {
    const candidate = words[i];
    if (candidate.speaker !== part.speaker || candidate.at > part.at) continue;
    if (nearest < 0 || candidate.at > words[nearest].at) nearest = i;
    if (candidate.at === part.at) break;
  }
  if (nearest < 0 || words[nearest].text.endsWith(text)) return words;
  const copy = words.slice();
  copy[nearest] = { ...words[nearest], text: words[nearest].text + text };
  return copy;
}

type Sample = { at: number; end?: number; text: string };
function sameUtterance(a: Sample, b?: Sample) {
  if (!b || !Number.isFinite(a.end) || !Number.isFinite(b.end)) return false;
  // A short reply or a repetition after the remote speaker is a separate turn.
  if (a.end! - a.at < 1.5 || b.end! - b.at < 1.5 ||
      Math.abs(a.at - b.at) > 0.3 || Math.abs(a.end! - b.end!) > 0.3) return false;
  const key = (sample: Sample) => sample.text.replace(/[.?!,;:…、，。？！：；]+$/, "").trim();
  const text = key(a);
  return text === key(b) && (text.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 8;
}

/** Keep timing and recognition state in the current recording only. A Mac
 * playing through its speakers can also pick up its own sound on the mic.
 * Pair only matching, overlapping finals across the two different inputs. */
export class SpeechChannels {
  private drafts = new Map<string, Sample>();
  private last = new Map<string, Sample & { index: number; paired: boolean }>();

  clearPreview() {
    this.drafts.clear();
  }

  preview(channel: string, sample: Sample) {
    const text = cleanSpeechText(sample.text);
    if (text) this.drafts.set(channel, { ...sample, text });
    else this.drafts.delete(channel);
    return this.partial;
  }

  get partial() {
    const visible: string[] = [];
    for (const [channel, draft] of this.drafts) {
      if (channel === "mic" && (sameUtterance(draft, this.drafts.get("system")) ||
          sameUtterance(draft, this.last.get("system")))) continue;
      if (channel === "system" && sameUtterance(draft, this.last.get("mic"))) continue;
      visible.push(draft.text);
    }
    return visible.join("\n");
  }

  finalize(words: Segment[], channel: string, part: Segment, end?: number) {
    this.drafts.delete(channel);
    if (channel !== "mic" && channel !== "system") return appendFinalSpeech(words, part);
    const { at, speaker } = part;
    const text = cleanSpeechText(part.text);
    if (!text) return words;
    if (punctuation.test(text)) {
      // A detached punctuation mark from a suppressed echo must not land
      // on the previous, unrelated microphone utterance.
      if (channel === "mic" && this.last.get(channel)?.paired) return words;
      return appendFinalSpeech(words, part);
    }
    const other = this.last.get(channel === "mic" ? "system" : "mic");
    const sample = { at, end, text };
    if (other && !other.paired && sameUtterance(sample, other)) {
      other.paired = true;
      this.last.set(channel, { ...sample, index: other.index, paired: true });
      if (channel === "mic") return words;
      const copy = words.slice();
      copy[other.index] = { at, speaker, text };
      return copy;
    }
    this.last.set(channel, { ...sample, index: words.length, paired: false });
    return [...words, { at, speaker, text }];
  }
}
