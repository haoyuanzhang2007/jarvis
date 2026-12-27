import { isIPv4 } from "node:net";
import { readBodyBytes } from "@/lib/body-limit";
import { defaultHostResolver, isBlockedFeedHost, type HostResolver } from "@/lib/feed-guard";

/** Some desktop proxies issue synthetic addresses for every public name.
 * Never connect to those addresses. Resolve only the public hostname again
 * over HTTPS. The caller runs the complete answer through the usual IP gate
 * and pins the connection, including on every redirected page and picture. */
async function publicAddresses(host: string, signal: AbortSignal): Promise<string[]> {
  const endpoint = new URL("https://dns.alidns.com/resolve");
  endpoint.searchParams.set("name", host);
  endpoint.searchParams.set("type", "A");
  const response = await fetch(endpoint, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    headers: { accept: "application/dns-json" },
  });
  if (!response.ok) {
    await response.body?.cancel();
    return [];
  }
  const data = JSON.parse(new TextDecoder().decode(await readBodyBytes(response, 32_768)));
  if (data?.Status !== 0 || data.TC || !Array.isArray(data.Answer)) return [];
  const result: string[] = [];
  for (const entry of data.Answer) {
    if (entry?.type !== 1) continue;
    if (typeof entry.data !== "string" || !isIPv4(entry.data)) return [];
    result.push(entry.data);
  }
  return result;
}

const synthetic = (address: string) => isIPv4(address) && /^198\.(?:18|19)\./.test(address);

function publicName(host: string) {
  return (
    !isBlockedFeedHost(host) &&
    host.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]+)$/i.test(host) &&
    !/\.(?:test|example|invalid|home|lan|localdomain|onion|arpa|corp|private|alt)$/i.test(host)
  );
}

/** Scope DNS reuse to a single preview. Never retry a private, mixed, empty
 * or failed DNS answer with an external resolver. */
export function previewResolver(signal: AbortSignal, desktop = false): HostResolver {
  const lookups = new Map<string, Promise<string[]>>();
  const lookup = async (host: string) => {
    const addresses = await defaultHostResolver(host);
    if (
      desktop &&
      process.env.LATENT_BOOKMARK_DNS_FALLBACK !== "0" &&
      addresses.length &&
      addresses.every(synthetic) &&
      publicName(host)
    ) {
      return publicAddresses(host, signal);
    }
    return addresses;
  };
  return async (host) => {
    signal.throwIfAborted();
    const existing = lookups.get(host);
    if (existing) return existing;
    // dns.lookup has no AbortSignal support.
    let abort: () => void;
    const stopped = new Promise<never>((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
    });
    const pending = Promise.race([lookup(host), stopped]).finally(() =>
      signal.removeEventListener("abort", abort),
    );
    lookups.set(host, pending);
    return pending;
  };
}
