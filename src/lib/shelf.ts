export const batchSize = 24;
export type Mode = "revisit" | "recent" | "star" | "shuffle";
export type ShelfRow = {
  id: string;
  title: string;
  created: string;
  version: string;
  excerpt: string;
  source: string;
  author: string;
  url: string;
  topics: string;
  note: string;
  star: boolean;
  image: string | null;
  capture: string;
  videoPending?: boolean;
};
export type ShelfResult = {
  root: string | null;
  rows: ShelfRow[];
  more: boolean;
  groups?: { name: string; count: number }[];
};
export function topicsOf(text: string) {
  return [
    ...new Set(
      text
        .split(/[,，、\n]/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
}
export function webLink(value: string) {
  try {
    const u = new URL(value);
    return /^https?:$/.test(u.protocol) && !u.username && !u.password
      ? u.href
      : "";
  } catch {
    return "";
  }
}

export const shelfModels = ["gpt-6.2-sol", "gpt-6.3-astra"] as const;
export type ShelfModel = (typeof shelfModels)[number];
export type ShelfAnswer = {
  answer: string;
  sources: { id: string; title: string; excerpt: string }[];
  total: number;
};

// Same length as a native page comment.
export const reasonLimit = 4000;
export const reasonId = (pageId: string) => "shelf-reason-" + pageId;

export type ShelfDiscussion = {
  title: string;
  initial: string;
  editable: boolean;
};
export function shelfField(config: unknown) {
  return (config as { jarvisShelf?: unknown } | null)?.jarvisShelf;
}
export function shelfDiscussion(
  properties: { id: string; config?: unknown }[],
  read: (id: string) => unknown,
  title: string,
  editable: boolean,
): ShelfDiscussion | undefined {
  if (!properties.some((p) => shelfField(p.config) === "title")) return;
  const note = properties.find((p) => shelfField(p.config) === "note");
  if (!note) return;
  const value = read(note.id) as { text?: unknown } | null;
  return {
    title,
    initial: typeof value?.text === "string" ? value.text : "",
    editable,
  };
}
