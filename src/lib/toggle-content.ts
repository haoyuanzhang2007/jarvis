/** Both stored formats are valid. Never infer that the first paragraph of
 * an older toggle is a title, even if its summary is empty. */
export function toggleContent<T extends { type?: string }>(node: {
  attrs?: Record<string, unknown>;
  content?: T[];
}) {
  const children = node.content ?? [];
  const first = children[0];
  const title =
    node.attrs?.titleFirst === true &&
    (first?.type === "paragraph" || first?.type === "heading")
      ? first
      : undefined;
  return {
    title,
    summary: typeof node.attrs?.summary === "string" ? node.attrs.summary : "",
    body: title ? children.slice(1) : children,
  };
}
