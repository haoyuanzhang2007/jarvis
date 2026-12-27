/** Never send a pasted URL (including share identifiers) to a resolver. */
export function xPostLink(value: unknown) {
  if (typeof value !== "string" || value.length > 2048) return null;
  const raw = value.trim();
  if (!raw || /[\s\\\u0000-\u001f]/u.test(raw)) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : "https://" + raw);
    if (
      url.username ||
      url.password ||
      url.port ||
      !/^(?:(?:www|mobile|m)\.)?(?:x|twitter)\.com$/i.test(url.hostname)
    )
      return null;
    const match =
      /^\/([a-z0-9_]{1,15}|i\/web)\/status(?:es)?\/([1-9]\d{0,19})(?:\/(?:photo|video)\/[1-4])?\/?$/i.exec(
        url.pathname,
      );
    if (!match) return null;
    const [, handle, id] = match;
    return { id, handle, url: "https://x.com/" + handle + "/status/" + id };
  } catch {
    return null;
  }
}

/** Shared attribution for saved page exports and the local agent reader. */
export function xPostAttribution(attrs?: Record<string, unknown>) {
  const link = xPostLink(attrs?.url);
  if (!link) return null;
  const author =
    typeof attrs?.author === "string"
      ? attrs.author.replace(/\s+/g, " ").trim()
      : "";
  const label = (author || link.handle) + " (@" + link.handle + ") · X";
  const stamp =
    typeof attrs?.publishedAt === "string"
      ? attrs.publishedAt.slice(0, 10)
      : "";
  return {
    url: link.url,
    label,
    date: /^\d{4}-\d\d-\d\d$/.test(stamp) ? " · " + stamp : "",
  };
}

export function xPostMarkdown(attrs?: Record<string, unknown>) {
  const source = xPostAttribution(attrs);
  if (!source) return "";
  const label = source.label.replace(/([\\[\]*_`<>])/g, "\\$1");
  return "[" + label + "](" + source.url + ")" + source.date;
}

export type XPostIssue =
  | "link"
  | "access"
  | "destination"
  | "unavailable"
  | "empty"
  | "picture"
  | "large"
  | "save";
export class XPostError extends Error {
  constructor(public readonly issue: XPostIssue) {
    super(issue);
  }
}
