import { safeFetchGuarded, type HostResolver } from "@/lib/feed-guard";
import { parseLinkMeta, truncateMeta } from "@/lib/link-preview-meta";

const MAX_BYTES = 256 * 1024;

/** Keep a bounded prefix even when the rest of a large article exceeds the
 * budget. Many sites still publish their title and description in GBK. */
async function markup(response: Response) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  let tail = "";
  let inHead = true;
  try {
    while (size < MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value.subarray(0, MAX_BYTES - size);
      chunks.push(Buffer.from(chunk));
      size += chunk.length;
      // A rich head is sufficient. Avoid waiting for the rest of a long
      // article; only less complete sites need the article-body fallbacks.
      if (inHead) {
        const part = tail + chunks[chunks.length - 1].toString("latin1");
        if (/<\/head\s*>/i.test(part)) {
          inHead = false;
          const head = Buffer.concat(chunks, size).toString("latin1");
          if (
            /(?:og|twitter):image/i.test(head) &&
            /(?:og:title|twitter:title|<title)/i.test(head) &&
            /description/i.test(head)
          )
            break;
        }
        tail = part.slice(-16);
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const bytes = Buffer.concat(chunks, size);
  const charset = /charset\s*=\s*["']?([a-z0-9._-]+)/i;
  const encoding =
    charset.exec(response.headers.get("content-type") || "")?.[1] ??
    charset.exec(bytes.subarray(0, 1024).toString("latin1"))?.[1];
  try {
    return new TextDecoder(encoding).decode(bytes);
  } catch {
    return bytes.toString("utf8");
  }
}

export async function previewPage(url: string, signal: AbortSignal, resolve: HostResolver) {
  const parsed = new URL(url);
  if (parsed.username || parsed.password) return { ok: false, reason: "blocked" } as const;
  const result = await safeFetchGuarded(
    url,
    {
      signal,
      headers: {
        "user-agent": "JarvisBot/1.0 (+link-preview)",
        accept: "text/html,application/xhtml+xml",
        "accept-encoding": "identity",
      },
    },
    { resolve, allowDevLoopback: false },
  );
  if (!result.ok) return result;
  const { response, finalUrl } = result;
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (
    !response.ok ||
    !response.body ||
    (type && !["text/html", "application/xhtml+xml", "text/plain"].includes(type))
  ) {
    await response.body?.cancel();
    return { ok: false, reason: "failed" } as const;
  }
  const html = await markup(response);
  const meta = truncateMeta(parseLinkMeta(html, { baseUrl: finalUrl }), { max: 512 });
  return { ok: true, finalUrl, meta } as const;
}
