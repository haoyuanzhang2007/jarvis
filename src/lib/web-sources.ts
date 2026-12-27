import { isPrivateHost } from "./embeds";

/** Only the public attribution is kept with a conversation. Never persist a
 * search payload, a generated query or provider markup as a source. */
export type WebSource = { url: string; title: string };
export const MAX_WEB_SOURCES = 18;

export function sourceText(value: string, length: number) {
  return value.replace(/[\p{Cc}\u200b-\u200f\u202a-\u202e\u2066-\u2069\s]+/gu, " ").trim().slice(0, length);
}

export function webSource(value: unknown): WebSource | null {
  if (!value || typeof value !== "object") return null;
  const { url, title } = value as Record<string, unknown>;
  if (typeof url !== "string" || typeof title !== "string" ||
      url.length > 2048 || !/^https?:\/\//i.test(url) || /[\p{Cc}\s\\<>]/u.test(url)) return null;
  try {
    const link = new URL(url);
    const text = sourceText(title, 180);
    if (!text || link.username || link.password || link.port ||
        isPrivateHost(link.hostname) || !link.hostname.includes(".") ||
        /^[\d.]+$/.test(link.hostname)) return null;
    for (const key of [...link.searchParams.keys()]) {
      if (/^(utm_\w+|gclid|fbclid|msclkid)$/i.test(key)) link.searchParams.delete(key);
      if (/^(token|access_token|api_key|password|signature|x-amz-signature)$/i.test(key)) return null;
    }
    return { url: link.href, title: text };
  } catch {
    return null;
  }
}

export function webSources(value: unknown): WebSource[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: WebSource[] = [];
  for (const item of value.slice(0, MAX_WEB_SOURCES * 2)) {
    const source = webSource(item);
    if (!source || seen.has(source.url)) continue;
    seen.add(source.url);
    result.push(source);
    if (result.length === MAX_WEB_SOURCES) break;
  }
  return result;
}
