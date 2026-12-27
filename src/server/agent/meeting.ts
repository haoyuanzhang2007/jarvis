import type { RichNode } from "@/lib/blocks";
import { clockTime, meetingData, type MeetingData } from "@/lib/meeting-notes";
import { blockKeys, childCount } from "./child-blocks";
import { check, fingerprint, str, type Args } from "./common";

type Meeting = { blockId: string; stableId: string; data: MeetingData };
type MeetingPage = { id: string; title: string; content: unknown };
const budget = 24000;
const stale =
  "This meeting changed. Read the latest version from the beginning.";
const badOffset = "Use the continuation returned by read_meeting.";

/** Enumerate the same ids the page editor uses, including meetings in a
 * toggle or a column. Stable editor ids are also accepted from the UI. */
function meetings(content: unknown) {
  const list: Meeting[] = [];
  const roots = (content as RichNode | null)?.content;
  check(Array.isArray(roots), "This page has no meeting notes.");
  const visit = (nodes: RichNode[], path: number[]) => {
    const key = blockKeys(roots, path);
    nodes.forEach((node, i) => {
      if (node.type === "meetingNotes")
        list.push({
          blockId: key(i),
          stableId: str(node.attrs?.id),
          data: meetingData(node.attrs),
        });
      else if (
        path.length < 32 &&
        childCount(node) &&
        Array.isArray(node.content)
      )
        visit(node.content, [...path, i]);
    });
  };
  visit(roots, []);
  return list;
}

function choose(list: Meeting[], id: unknown) {
  const selected =
    id === undefined
      ? list
      : list.filter(
          (m) => id === m.blockId || (!!m.stableId && id === m.stableId),
        );
  check(
    selected.length === 1,
    selected.length
      ? "More than one meeting. Use section=overview and choose a single block id."
      : "Meeting notes were moved or removed. Open the meeting and try again.",
  );
  return selected[0];
}

export function meetingRevision(content:unknown,blockId:string){
  const selected=choose(meetings(content),blockId);
  return selected.data.transcript.length ? fingerprint(selected.data.transcript) : null;
}

const describe = ({ blockId, data }: Meeting) => ({
  blockId,
  duration: clockTime(data.duration),
  segments: data.transcript.length,
  hasNotes: !!data.notes.trim(),
  hasSummary: !!data.summary.trim(),
});

/** Only the anchored id and availability travel in the prompt. Tools get
 * their data from an owner-scoped page read when the model asks for it. */
export function meetingFocus(page: MeetingPage, blockId: unknown) {
  check(
    typeof blockId === "string" && blockId.length > 0 && blockId.length <= 512,
    "Choose a meeting block.",
  );
  const selected = choose(meetings(page.content), blockId);
  return { pageId: page.id, ...describe(selected) };
}

function boundary(text: string, offset: number) {
  return offset > 0 &&
    /[\uDC00-\uDFFF]/.test(text.charAt(offset)) &&
    /[\uD800-\uDBFF]/.test(text.charAt(offset - 1))
    ? offset - 1
    : offset;
}

/** The wire cap is on JSON, not source characters. Never split a Unicode
 * pair or lose a long speaker turn containing quotes and control characters. */
function fit(text: string, start: number, room: number) {
  check(start <= text.length && boundary(text, start) === start, badOffset);
  let end = boundary(text, Math.min(start + room, text.length));
  while (JSON.stringify(text.slice(start, end)).length > room) {
    end = boundary(text, start + Math.floor((end - start) / 2));
    check(end > start, badOffset);
  }
  check(end > start || start === text.length, badOffset);
  return { text: text.slice(start, end), end };
}

export function readMeeting(page: MeetingPage, args: Args) {
  const list = meetings(page.content);
  const section = str(
    args.section,
    args.blockId === undefined ? "overview" : "transcript",
  );
  const offset = Number(args.offset ?? 0);
  const charOffset = Number(args.charOffset ?? 0);
  const query = str(args.query).trim();
  check(
    Number.isSafeInteger(offset) &&
      offset >= 0 &&
      Number.isSafeInteger(charOffset) &&
      charOffset >= 0,
    badOffset,
  );
  check(
    query.length <= 300 && (section === "transcript" || !query),
    "Use query only when reading a transcript.",
  );
  const context = { pageId: page.id, title: page.title.slice(0, 500), section };
  const needsVersion = !!offset || !!charOffset || args.version !== undefined;
  if (section === "overview") {
    check(offset <= list.length && !charOffset, badOffset);
    const version = fingerprint(list).slice(0, 24);
    check(!needsVersion || args.version === version, stale);
    const items = [];
    let room = budget;
    for (let i = offset; i < list.length && items.length < 100; i++) {
      const item = list[i],
        { data } = item;
      const snippet = (
        data.notes.trim() ||
        data.summary.trim() ||
        data.transcript[0]?.text ||
        ""
      ).slice(0, 140);
      const info = { ...describe(item), snippet };
      const size = JSON.stringify(info).length + 1;
      if (size > room) break;
      items.push(info);
      room -= size;
    }
    const end = offset + items.length;
    check(
      end > offset || offset === list.length,
      "This meeting has an invalid block identifier.",
    );
    const nextOffset = end < list.length ? end : null;
    return {
      ...context,
      version,
      total: list.length,
      items,
      nextOffset,
      ...(nextOffset === null
        ? {}
        : {
            continueWith: {
              pageId: page.id,
              section,
              offset: nextOffset,
              version,
            },
          }),
    };
  }
  const item = choose(list, args.blockId);
  const { data, blockId } = item;
  const version = fingerprint([page.id, blockId, data]).slice(0, 24);
  check(!needsVersion || args.version === version, stale);
  const info = { ...context, ...describe(item), version };
  const continuation = (index: number | null, at = 0) =>
    index === null
      ? { nextOffset: null }
      : {
          nextOffset: index,
          continueWith: {
            pageId: page.id,
            blockId,
            section,
            version,
            offset: index,
            ...(at ? { charOffset: at } : {}),
            ...(query ? { query } : {}),
          },
        };
  if (section === "notes" || section === "summary") {
    check(offset === 0, badOffset);
    const value = data[section];
    const part = fit(value, charOffset, budget);
    return {
      ...info,
      text: part.text,
      ...continuation(part.end < value.length ? 0 : null, part.end),
    };
  }
  check(
    section === "transcript",
    "Choose overview, transcript, summary or notes.",
  );
  const { transcript } = data;
  check(
    offset <= transcript.length && (!charOffset || offset < transcript.length),
    badOffset,
  );
  const entries = [];
  const needle = query.toLowerCase();
  let room = budget;
  for (let i = offset; i < transcript.length; i++) {
    const segment = transcript[i],
      start = i === offset ? charOffset : 0;
    if (
      needle &&
      !(segment.speaker + " " + segment.text).toLowerCase().includes(needle)
    ) {
      check(!start, badOffset);
      continue;
    }
    if (room < 1024 || entries.length >= 180)
      return { ...info, entries, ...continuation(i) };
    const meta = {
      source: i + 1,
      time: clockTime(segment.at),
      seconds: segment.at,
      speaker: segment.speaker,
      ...(start ? { charOffset: start } : {}),
    };
    // Avoid splitting a normal turn when it will fit in the next result.
    if (
      entries.length &&
      JSON.stringify({ ...meta, text: segment.text }).length >= room
    )
      return { ...info, entries, ...continuation(i) };
    const part = fit(
      segment.text,
      start,
      room - JSON.stringify(meta).length - 22,
    );
    const entry = { ...meta, text: part.text };
    entries.push(entry);
    room -= JSON.stringify(entry).length + 1;
    if (part.end < segment.text.length)
      return { ...info, entries, ...continuation(i, part.end) };
  }
  return { ...info, entries, ...continuation(null) };
}
