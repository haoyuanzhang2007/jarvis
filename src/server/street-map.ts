import { readBodyBytes } from "@/lib/body-limit";

const root = "https://tiles.openfreemap.org/planet";
const headers = { "User-Agent": "Jarvis-Desktop/1.4 (interactive map)" };
let location: { expires: number; prefix: Promise<string> } | undefined;

/** Never accept a host or URL from the page, a pin, a model, or the manifest. */
export function streetIndex(z: string, x: string, y: string) {
  if (![z, x, y].every((s) => /^(0|[1-9]\d{0,4})$/.test(s))) return;
  const zoom = Number(z);
  if (zoom < 6 || zoom > 14 || Number(x) >= 2 ** zoom || Number(y) >= 2 ** zoom)
    return;
  return [z, x, y].join("/");
}

async function discover() {
  const response = await fetch(root, {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(8_000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Map service unavailable");
  const data = JSON.parse(
    new TextDecoder().decode(await readBodyBytes(response, 256 * 1024)),
  );
  const path = data?.tiles?.[0];
  const version =
    typeof path === "string" &&
    /^https:\/\/tiles\.openfreemap\.org\/planet\/([a-zA-Z0-9_-]{1,64})\/\{z\}\/\{x\}\/\{y\}\.pbf$/.exec(
      path,
    );
  if (!version) throw new Error("Unsupported tile version");
  return root + "/" + version[1] + "/";
}

export async function streetData(
  z: string,
  x: string,
  y: string,
  signal: AbortSignal,
) {
  const tile = streetIndex(z, x, y);
  if (!tile) return;
  if (!location || location.expires <= Date.now()) {
    const prefix = discover();
    location = { prefix, expires: Date.now() + 6 * 60 * 60 * 1000 };
    void prefix.catch(() => {
      if (location?.prefix === prefix) location = undefined;
    });
  }
  const path = await location.prefix;
  const response = await fetch(path + tile + ".pbf", {
    headers,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  });
  if (!response.ok) {
    if (response.status === 404) location = undefined;
    throw new Error("Street detail unavailable");
  }
  if (response.status === 204) return new Uint8Array();
  if (
    !/^application\/(vnd\.mapbox-vector-tile|x-protobuf|octet-stream)(;|$)/i.test(
      response.headers.get("content-type") ?? "",
    )
  )
    throw new Error("Unexpected street map format");
  return readBodyBytes(response, 2 * 1024 * 1024);
}
