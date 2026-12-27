import { check, fingerprint, type Args } from "./common";

// Apply the same projection before chunking as for ordinary MCP responses.
// A JSON string returned inside a continuation would otherwise bypass it.
export function resultJson(value: unknown) {
  return JSON.stringify(value, (key, data) =>
    /^(?:email|password|passwordHash|token|secret|apiKey|apiKeyEncrypted|webhookUrl)$/i.test(
      key,
    )
      ? undefined
      : data,
  );
}

/** Keep a complete record and the next call together. A single long record
 * can span calls. Its version binds subsequent fragments to the same bytes. */
export function resultWindow<T>(
  records: readonly T[],
  args: Args,
  total: number,
) {
  const offset = Number(args.offset ?? 0);
  const char = Number(args.charOffset ?? 0);
  const base = { ...args };
  delete base.charOffset;
  delete base.partVersion;
  check(resultJson(base).length <= 6000, "Use a shorter filter.");
  check(
    Number.isInteger(offset) &&
      offset >= 0 &&
      Number.isInteger(char) &&
      char >= 0,
  );
  check(!char || records.length, "Record changed. Read again from the start.");
  const items: T[] = [];
  let room = 20_000;
  let index = offset;
  let part:
    | { json: string; complete: boolean; offset: number; charOffset: number }
    | undefined;
  let fragment: { charOffset: number; partVersion: string } | undefined;
  for (const item of records) {
    const json = resultJson(item);
    const size = json.length + 1;
    if (size > room || char) {
      if (items.length) break;
      const version = fingerprint(json).slice(0, 24);
      check(
        char < json.length && (!char || args.partVersion === version),
        "Record changed. Reread it from charOffset zero.",
      );
      // JSON encoded as a string can take twice as many characters.
      let end = Math.min(json.length, char + 9600);
      if (end < json.length && /[\uD800-\uDBFF]/.test(json[end - 1])) end--;
      part = {
        json: json.slice(char, end),
        complete: end === json.length,
        offset,
        charOffset: char,
      };
      if (part.complete) index++;
      else fragment = { charOffset: end, partVersion: version };
      break;
    }
    items.push(item);
    room -= size;
    index++;
  }
  const nextOffset = index < total ? index : null;
  return {
    items,
    pagination: {
      nextOffset,
      ...(part
        ? {
            part,
            note: "Concatenate part.json until part.complete is true for this record, then parse the JSON.",
          }
        : {}),
      ...(nextOffset === null
        ? {}
        : { continueWith: { ...base, offset: nextOffset, ...fragment } }),
    },
  };
}
