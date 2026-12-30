/** Only explicit web links are portable. No HTTP request is made here. */
export function webLink(raw: unknown) {
  if (
    typeof raw !== "string" ||
    raw.length > 4096 ||
    !/^https?:\/\//i.test(raw) ||
    /[\u0000-\u001f\u007f]/.test(raw)
  )
    return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password) return null;
    for (const key of [...url.searchParams.keys()]) {
      if (/^utm_/i.test(key)) url.searchParams.delete(key);
    }
    return url.toString().replaceAll("(", "%28").replaceAll(")", "%29");
  } catch {
    return null;
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function label(raw: unknown) {
  if (typeof raw !== "string") return "";
  return raw
    .slice(0, 300)
    .replace(
      /[\u0000-\u001f\u007f\uE000-\uF8FF\u202A-\u202E\u2066-\u2069]/g,
      " ",
    )
    .replace(/\s+/g, " ")
    .replace(/\[/g, "［")
    .replace(/\]/g, "］")
    .replace(/[`*_~$<>\\]/g, "")
    .trim();
}

const webTypes = new Set([
  "grouped_webpages",
  "webpage",
  "webpage_extended",
  "citation",
  "web_citation",
  "url_citation",
]);
const suppressed = (ref: Record<string, unknown>) =>
  ref.is_hidden === true ||
  ref.is_visually_hidden_from_conversation === true ||
  ref.is_reasoning === true;

/** Reattach only web citations explicitly matched to a marker in the final
 * answer. Ignore snippets, search history, source lists, file links, URLs
 * elsewhere in metadata and private-use transfer tokens without a match. */
export function withReferences(
  text: string,
  references: unknown,
  budget: { left: number },
) {
  if (!text.includes("\uE200") && !text.includes("\uE203")) return text;
  const citations = new Map<string, Map<string, string>>();
  if (Array.isArray(references)) {
    for (const raw of references.slice(0, 4096)) {
      const ref = record(raw),
        key = ref.matched_text;
      if (
        typeof key !== "string" ||
        !/^\uE200cite\uE202[^\uE201\n]{1,2048}\uE201$/.test(key) ||
        typeof ref.type !== "string" ||
        !webTypes.has(ref.type) ||
        suppressed(ref)
      )
        continue;
      const links = citations.get(key) ?? new Map<string, string>();
      const items = Array.isArray(ref.items) ? ref.items : [ref];
      for (const entry of items.slice(0, 32)) {
        if (links.size === 12) break;
        const item = record(entry);
        if (suppressed(item)) continue;
        const url = webLink(item.url);
        if (!url || links.has(url)) continue;
        const title = label(item.title) || new URL(url).hostname;
        links.set(url, "[" + title + "](" + url + ")");
      }
      if (links.size) citations.set(key, links);
    }
  }
  return text
    .replace(
      /\uE200(cite|filecite|entity|navlist|image_group|video|i|widget|chart|product|turn)([^\uE201\n]{0,2048})\uE201/g,
      (marker, kind: string, raw: string) => {
        if (kind === "entity" && raw.startsWith("\uE202[")) {
          // A visible entity chip contains a JSON array of type, name and
          // optional disambiguation. Only its visible name belongs in prose.
          try {
            const value: unknown = JSON.parse(raw.slice(1));
            if (Array.isArray(value)) return label(value[1]);
          } catch {
            /* opaque or broken markup */
          }
        }
        const links = citations.get(marker);
        if (!links) return "";
        const added = [...links.values()].join(" ");
        if (added.length > budget.left) return "";
        budget.left -= added.length;
        return added;
      },
    )
    .replace(/\uE203(?:turn|file)\w{1,95}\uE204/g, "");
}
