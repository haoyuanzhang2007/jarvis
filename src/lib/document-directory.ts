import type { JSONContent } from "@tiptap/core";

// Stored by jarvis_index_document. Slots follow the first contiguous part.
// A tuple is an address and a signed line width hint, never saved content.
// A null address means the entire document has no IDs. Use the ordinal
// within the authorized revision, keeping raw parts for conflict detection.
export type Directory = {
  revision: string;
  count: number;
  slots: ([string | null, number] | JSONContent)[];
};
export type Part = { part: number; body: JSONContent[] };
export const PAGE_SIZE = 128;
export const MAX_PARTS = 4;
