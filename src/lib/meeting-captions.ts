import type { Segment } from "./meeting-notes";

const timing =
  /^((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\s*-->\s*((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)(?:\s|$)/;
const stamp = /^\[?((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)(?:\]\s*|\s+|$)/;
const named = /^([^:：\n<>]{1,60})[:：](?!\/\/)\s*(.+)$/u;

function seconds(raw: string) {
  return raw
    .replace(",", ".")
    .split(":")
    .reduce((sum, part) => sum * 60 + Number(part), 0);
}

const entities: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  nbsp: "\u00a0",
  lrm: "\u200e",
  rlm: "\u200f",
  apos: "'",
  quot: '"',
};

// Decode after stripping cue markup. A spoken "&lt;b&gt;" is literal text.
function decode(value: string) {
  return value.replace(
    /&(#(?:x[\da-f]{1,6}|\d{1,7})|[a-z]{2,5});/gi,
    (raw, key: string) => {
      if (key[0] !== "#")
        return Object.hasOwn(entities, key) ? entities[key] : raw;
      const code =
        key[1].toLowerCase() === "x"
          ? Number.parseInt(key.slice(2), 16)
          : Number(key.slice(1));
      return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
        ? String.fromCodePoint(code)
        : raw;
    },
  );
}

function speech(line: string, at: number): Segment {
  const person = named.exec(line);
  return {
    at,
    speaker: person?.[1].trim() ?? "",
    text: (person?.[2] ?? line).trim(),
  };
}

/** A single timed cue may contain overlapping voice spans. A line break
 * inside one cue is not a new utterance. A new cue at the same time is. */
function* cue(lines: string[], at: number) {
  const source = lines
    .join("\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(
      /<\/?(?:b|i|u|c|ruby|rt|font|lang|strong|em)(?:[. \t][^>\n]{0,250})?>|<(?:\d{2}:)?\d{2}:\d{2}[.,]\d{3}>/gi,
      "",
    );
  const voices = /<v(?:\.[^.\s>]+)*[ \t]+([^>\n]+)>|<\/v>/gi;
  let previous: Segment | undefined;
  function* add(text: string) {
    const part = decode(text).trim();
    if (!part) return;
    const row =
      previous?.speaker && !previous.text
        ? { at, speaker: previous.speaker, text: part }
        : speech(part, at);
    if (previous?.text && !row.speaker) previous.text += " " + row.text;
    else {
      if (previous?.text) yield previous;
      previous = row;
    }
  }
  for (const raw of source.split("\n")) {
    let start = 0;
    voices.lastIndex = 0;
    const fragments = raw.matchAll(voices);
    for (const match of fragments) {
      yield* add(raw.slice(start, match.index));
      start = match.index! + match[0].length;
      if (match[1]) {
        if (previous?.text) yield previous;
        previous = { at, text: "", speaker: decode(match[1]).trim() };
      }
    }
    yield* add(raw.slice(start));
  }
  if (previous?.text) yield previous;
}

/** Recognize VTT/SRT only from a file header or a complete timing line.
 * Cue ids, metadata, style blocks and NOTE comments are never speech. */
export function* transcriptLines(value: string): Generator<Segment> {
  const lines = value
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replaceAll("\0", "")
    .split("\n");
  const timed =
    /^WEBVTT(?:\s|$)/.test(lines[0].trim()) ||
    lines.some((line) => timing.test(line.trim()));
  let at = 0;
  if (!timed) {
    for (let line of lines) {
      line = line.trim();
      const hit = stamp.exec(line);
      if (hit) {
        at = seconds(hit[1]);
        line = line.slice(hit[0].length).trim();
      }
      if (line) yield speech(line, at);
    }
    return;
  }
  let active: string[] | undefined,
    skip = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      if (active) yield* cue(active, at);
      active = undefined;
      skip = false;
      continue;
    }
    if (!active && /^(?:NOTE(?:\s|$)|STYLE$|REGION$)/.test(line)) skip = true;
    if (skip) continue;
    const start = timing.exec(line);
    if (start) {
      if (active) yield* cue(active, at);
      active = [];
      at = seconds(start[1]);
    } else if (
      active &&
      !(/^\d+$/.test(line) && timing.test(lines[i + 1]?.trim() ?? ""))
    ) {
      active.push(line);
    }
  }
  if (active) yield* cue(active, at);
}
