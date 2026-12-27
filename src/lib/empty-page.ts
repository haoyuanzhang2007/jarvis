/**
 * A page containing an image, mention, table or another non-text block is
 * not blank, even if its text projection happens to be empty.
 */
export function isEmptyPageDocument(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value !== "object" || value === null || !("type" in value) || value.type !== "doc") return false;
  if (!("content" in value)) return true;
  if (!Array.isArray(value.content) || value.content.length > 1) return false;
  if (!value.content.length) return true;
  const block = value.content[0];
  return block?.type === "paragraph" && (block.content === undefined ||
    (Array.isArray(block.content) && !block.content.length));
}
