import { shareURL } from "./transcript";

/** Match the same public links as the import dialog, including clipboard
 * text copied without a scheme. Never resolve a private /c/ URL. */
export function chatShareLink(raw: unknown) {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  return shareURL(/^https:/i.test(raw) ? raw : "https://" + raw);
}

// Private links go only to the isolated desktop reader, never to the public reader.
export function privateChatLink(raw: unknown) {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  const match =
    /^https:\/\/chatgpt\.com\/((?:g\/g-[a-z0-9_-]+\/)?c\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\/?(?:[?#][^\s]*)?$/i.exec(
      raw.trim(),
    );
  return match ? "https://chatgpt.com/" + match[1] : null;
}
export function conversationLink(raw: unknown) {
  return chatShareLink(raw) ?? privateChatLink(raw);
}

export function chatAttribution(attrs?: Record<string, unknown>) {
  const url = conversationLink(attrs?.url);
  if (!url) return null;
  const title =
    typeof attrs?.title === "string"
      ? attrs.title.replace(/\s+/g, " ").trim().slice(0, 190)
      : "";
  return {
    url,
    label: title && title !== "ChatGPT" ? title + " · ChatGPT" : "ChatGPT",
  };
}

export function chatMarkdown(attrs?: Record<string, unknown>) {
  const source = chatAttribution(attrs);
  if (!source) return "";
  return (
    "[" +
    source.label.replace(/([\\[\]*_`<>])/g, "\\$1") +
    "](" +
    source.url +
    ")"
  );
}
