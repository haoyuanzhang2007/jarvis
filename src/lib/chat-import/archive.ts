import {
  ImportProblem,
  conversationFromText,
  MAX_CHARS,
  MAX_TURNS,
  validConversation,
  type Conversation,
  type ImportIssue,
} from "./transcript";
import { findThreads, messageRecord } from "./share-stream";

const MB = 1024 * 1024;
const ARCHIVE_BUDGET = 512 * MB;
const ITEM_BUDGET = 56 * MB;
const MAX_LIST = 60_000;
const namePattern = /(?:^|\/)conversations?(?:[-_]\d+)?\.json$/i;
const htmlName = /(?:^|\/)(?:chat|conversations?|index)\.html?$/i;
export type Summary = {
  id: number;
  title: string;
  time?: number;
  count: number;
  missing: number;
  large: boolean;
};
export type ImportRequest =
  { type: "read"; file: File } | { type: "pick"; id: number };
export type ImportReply =
  | { type: "result"; conversation: Conversation }
  | { type: "list"; entries: Summary[] }
  | { type: "error"; issue: ImportIssue }
  | { type: "progress"; done: number };

type ByteRange = { start: number; end: number; part: number };
type ConversationLocation = { name: string; index: number; range?: ByteRange };
type Add = (c: Conversation, range?: ByteRange) => void;

// Track UTF-8 bytes in a decoded string. Each surrogate contributes two
// bytes within its pair. A stable helper avoids changing the hot loop's
// call target every time the worker switches files or ZIP entries.
function extraBytes(unit: number) {
  return unit < 2048 || (unit >= 0xd800 && unit <= 0xdfff) ? 1 : 2;
}

/** Exports can be many GB including attachments. Split the top-level JSON
 * array while decoding it, keeping a single raw conversation at a time. */
export function jsonScanner(add: Add) {
  let quoted = false,
    escaped = false,
    depth = 0,
    items = false,
    opened = false,
    ended = false,
    waiting = false;
  let pending = "",
    oversized = false;
  let total = 0,
    from = 0;
  // A bare array of messages is one conversation. Standard exports are
  // arrays of complete conversations and stay streaming, one at a time.
  const messages: unknown[] = [];
  let messageLength = 0,
    seenThread = false;
  function collect(part: string) {
    if (oversized) return;
    if (pending.length + part.length > ITEM_BUDGET) {
      oversized = true;
      pending = "";
    } else pending += part;
  }
  return {
    write(chunk: string) {
      let start = depth ? 0 : -1;
      for (let i = 0; i < chunk.length; i++) {
        // Skip ordinary runs of text without allocating a one-character
        // string or testing JSON structure for every character of an answer.
        if (quoted && !escaped) {
          const first = i;
          for (; i < chunk.length; i++) {
            const code = chunk.charCodeAt(i);
            if (code === 34 || code === 92) break;
            if (code > 127) total += extraBytes(code);
          }
          total += i - first;
          if (i === chunk.length) break;
        }
        const ch = chunk[i],
          code = chunk.charCodeAt(i);
        total += code < 128 ? 1 : 1 + extraBytes(code);
        if (quoted) {
          if (escaped) escaped = false;
          else if (ch === "\\") escaped = true;
          else if (ch === '"') quoted = false;
          continue;
        }
        if (depth === 0) {
          if (/\s/.test(ch)) continue;
          if (ended) throw new ImportProblem("format");
          if (!opened && ch === "[") {
            opened = true;
            items = true;
            continue;
          }
          if (items && ch === "]") {
            if (from && !waiting) throw new ImportProblem("format");
            ended = true;
            continue;
          }
          if (items && waiting && ch === ",") {
            waiting = false;
            continue;
          }
          if (ch !== "{" || waiting) throw new ImportProblem("format");
          from = total - 1;
          start = i;
          opened = true;
          depth = 1;
        } else if (ch === '"') quoted = true;
        else if (ch === "{" || ch === "[") {
          if (++depth > 256) throw new ImportProblem("format");
        } else if (ch === "}" || ch === "]") {
          if (--depth === 0) {
            collect(chunk.slice(start, i + 1));
            start = -1;
            if (oversized) throw new ImportProblem("large");
            let item: unknown;
            try {
              item = JSON.parse(pending);
            } catch {
              throw new ImportProblem("format");
            }
            if (items && messageRecord(item)) {
              if (seenThread) throw new ImportProblem("format");
              messageLength += pending.length;
              if (messageLength > ITEM_BUDGET || messages.length >= MAX_LIST)
                throw new ImportProblem("large");
              messages.push(item);
            } else {
              if (messages.length) throw new ImportProblem("format");
              let part = 0;
              for (const result of findThreads(item)) {
                seenThread = true;
                add(result, { start: from, end: total, part: part++ });
              }
            }
            pending = "";
            waiting = items;
            ended = !items;
          }
        }
      }
      if (start >= 0) collect(chunk.slice(start));
    },
    finish() {
      if (!ended || depth || quoted) throw new ImportProblem("format");
      if (messages.length)
        for (const result of findThreads({ messages })) add(result);
    },
  };
}

export async function conversationReader(
  name: string,
  add: Add,
  spend: (size: number) => void,
  range?: ByteRange,
) {
  // Preserve the BOM for JSON: it occupies bytes in the original file.
  const decode = new TextDecoder("utf-8", {
    fatal: true,
    ignoreBOM: /\.json$/i.test(name),
  });
  let offset = 0;
  const json = /\.json$/i.test(name) ? jsonScanner(add) : null;
  const html = /\.html?$/i.test(name);
  let text = "";
  const feed = (value: string) => {
    if (json) json.write(value);
    else {
      text += value;
      if (text.length > (html ? 18_000_000 : MAX_CHARS))
        throw new ImportProblem("large");
    }
  };
  return new WritableStream<Uint8Array>({
    write(bytes) {
      spend(bytes.length);
      if (range) {
        // Verify the complete ZIP entry including the CRC, but only decode
        // the selected JSON object. Offsets refer to uncompressed data.
        const start = offset;
        offset += bytes.length;
        if (start >= range.end || offset <= range.start) return;
        bytes = bytes.subarray(
          Math.max(0, range.start - start),
          range.end - start,
        );
      }
      feed(decode.decode(bytes, { stream: true }));
    },
    async close() {
      feed(decode.decode());
      if (json) {
        json.finish();
        return;
      }
      if (html) {
        const { conversationsFromHTML } = await import("./html");
        for (const item of conversationsFromHTML(text)) add(item);
      } else add(conversationFromText(text));
    },
  });
}

async function openZip(file: File) {
  const { ZipReader, BlobReader } =
    await import("@zip.js/zip.js/lib/zip-core-native.js");
  class LimitedReader extends BlobReader {
    readUint8Array(index: number, length: number) {
      if (length > 32 * MB) throw new ImportProblem("large");
      return super.readUint8Array(index, length);
    }
  }
  return new ZipReader(new LimitedReader(file), {
    useWebWorkers: false,
    useCompressionStream: true,
    checkSignature: true,
    checkOverlappingEntry: true,
  });
}

/** Probe only the directory. Reading messages still requires the local
 * import flow and choosing a chat, not the Markdown archive importer. */
export async function containsConversations(file: File) {
  const zip = await openZip(file);
  try {
    let count = 0;
    for await (const item of zip.getEntriesGenerator()) {
      if (++count > 120_000) throw new ImportProblem("large");
      if (item.directory) continue;
      if (namePattern.test(item.filename) || /(?:^|\/)(?:chat|conversations?)\.html?$/i.test(item.filename)) return true;
    }
    return false;
  } finally {
    await zip.close().catch(() => {});
  }
}

export async function readConversations(
  file: File,
  add: (item: Conversation, location: ConversationLocation) => void,
  only?: ConversationLocation,
) {
  const collect = (name: string): Add => {
    let position = 0;
    return (item, range) => {
      const index = position++;
      if (!only || index === (only.range?.part ?? only.index))
        add(item, { name, index, range });
    };
  };
  let bytes = 0;
  const spend = (count: number) => {
    bytes += count;
    if (bytes > ARCHIVE_BUDGET) throw new ImportProblem("large");
  };
  if (!/\.zip$/i.test(file.name)) {
    if (!/\.(?:json|html?|txt|md)$/i.test(file.name))
      throw new ImportProblem("unsupported");
    if (file.size > ARCHIVE_BUDGET) throw new ImportProblem("large");
    const data = only?.range
      ? file.slice(only.range.start, only.range.end)
      : file;
    await data
      .stream()
      .pipeTo(await conversationReader(file.name, collect(file.name), spend));
    return;
  }
  const zip = await openZip(file);
  try {
    const entries = [],
      names = new Set<string>();
    let count = 0;
    for await (const item of zip.getEntriesGenerator()) {
      if (++count > 120_000) throw new ImportProblem("large");
      const name = item.filename;
      if (item.directory || (!namePattern.test(name) && !htmlName.test(name)))
        continue;
      if (
        /(?:^|\/)(?:\.\.?|__MACOSX)(?:\/|$)|\\|\0/.test(name) ||
        name.startsWith("/")
      )
        continue;
      if (item.encrypted || names.has(name)) throw new ImportProblem("archive");
      names.add(name);
      entries.push(item);
    }
    const json = entries.filter((e) => namePattern.test(e.filename));
    const chosen = json.length
      ? json
      : entries.filter((e) => htmlName.test(e.filename));
    if (!chosen.length) throw new ImportProblem("archive");
    if (
      chosen.length > 1024 ||
      chosen.reduce((sum, item) => sum + item.uncompressedSize, 0) >
        ARCHIVE_BUDGET
    )
      throw new ImportProblem("large");
    for (const item of chosen) {
      if (only && item.filename !== only.name) continue;
      // No extraction to a path. Ignore the rest of the account archive.
      const before = bytes;
      await item.getData(
        await conversationReader(item.filename, collect(item.filename), spend, only?.range),
      );
      if (bytes - before !== item.uncompressedSize)
        throw new ImportProblem("archive");
    }
  } catch (error) {
    if (error instanceof ImportProblem) throw error;
    throw new ImportProblem("archive");
  } finally {
    await zip.close().catch(() => {});
  }
}

/** Session lives only for the open dialog. The worker reports summaries,
 * retaining at most 24 Mi characters of selected text for instant reads. */
export function createImportSession(send: (reply: ImportReply) => void) {
  // An in-progress or failed scan must not expose unverified entries,
  // including data inflated before the ZIP signature check completes.
  let ready:
    | {
        file: File;
        cache: Map<number, Conversation>;
        locations: ConversationLocation[];
        list: Summary[];
      }
    | undefined;
  let revision = 0;
  return async (input: ImportRequest) => {
    if (input.type === "pick" && !ready) {
      send({ type: "error", issue: "empty" });
      return;
    }
    const current = ++revision;
    try {
      if (input.type === "pick") {
        if (!ready || !Number.isSafeInteger(input.id) || !ready.list[input.id])
          throw new ImportProblem("empty");
        if (ready.list[input.id].large) throw new ImportProblem("large");
        const hit = ready.cache.get(input.id);
        if (hit) {
          send({ type: "result", conversation: validConversation(hit) });
          return;
        }
        let selected: Conversation | undefined;
        await readConversations(
          ready.file,
          (item) => {
            selected = item;
          },
          ready.locations[input.id],
        );
        if (current !== revision) return;
        if (!selected) throw new ImportProblem("empty");
        send({ type: "result", conversation: validConversation(selected) });
        return;
      }
      ready = undefined;
      const file = input.file;
      const cache = new Map<number, Conversation>();
      const locations: ConversationLocation[] = [];
      const list: Summary[] = [];
      let room = 24 * MB;
      await readConversations(file, (item, location) => {
        if (current !== revision) return;
        const length = item.turns.reduce((n, t) => n + t.body.length, 0);
        const entry = {
          id: list.length,
          title: item.title,
          time: item.timestamp,
          count: item.turns.length,
          missing: item.missing,
          large: item.turns.length > MAX_TURNS || length > MAX_CHARS,
        };
        if (list.length >= MAX_LIST) throw new ImportProblem("large");
        if (!entry.large && length <= room) {
          cache.set(entry.id, item);
          room -= length;
        }
        locations.push(location);
        list.push(entry);
        if (list.length % 100 === 0)
          send({ type: "progress", done: list.length });
      });
      if (current !== revision) return;
      if (!list.length) throw new ImportProblem("empty");
      ready = { file, cache, locations, list };
      if (list.length === 1 && cache.has(0))
        send({ type: "result", conversation: validConversation(cache.get(0)) });
      else send({ type: "list", entries: list });
    } catch (error) {
      if (current === revision)
        send({
          type: "error",
          issue: error instanceof ImportProblem ? error.issue : "format",
        });
    }
  };
}
