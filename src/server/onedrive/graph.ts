import { readBodyBytes } from "@/lib/body-limit";
import {
  ensure,
  maxObject,
  objectPattern,
  SyncProblem,
  type Store,
} from "./vault";

const identity = "https://login.microsoftonline.com/common/oauth2/v2.0/";
const graph = "https://graph.microsoft.com/v1.0/me/drive";
const scope = "offline_access Files.ReadWrite.AppFolder";
export type GraphLogin = {
  client: string;
  refresh: string;
  access: string;
  expires: number;
  root?: string;
};
export type Challenge = {
  client: string;
  device: string;
  code: string;
  interval: number;
  next: number;
  end: number;
};
export class Backoff extends SyncProblem {
  constructor(public seconds: number) {
    super("limit");
  }
}
function checkThrottle(res: Response) {
  if (res.status === 429 || res.status === 503)
    throw new Backoff(
      Math.max(5, Number(res.headers.get("retry-after")) || 60),
    );
}
async function auth(
  path: "devicecode" | "token",
  params: Record<string, string>,
) {
  const res = await fetch(identity + path, {
    method: "POST",
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(18000),
    cache: "no-store",
    redirect: "error",
  });
  checkThrottle(res);
  return await res.json();
}
export async function deviceLogin(client: string): Promise<Challenge> {
  ensure(
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(client),
    "client",
  );
  const info = await auth("devicecode", { client_id: client, scope });
  ensure(info.device_code && info.user_code && info.expires_in, "client");
  const interval = Math.max(5, Number(info.interval) || 5) * 1000;
  return {
    client,
    device: info.device_code,
    code: info.user_code,
    interval,
    next: Date.now() + interval,
    end: Date.now() + info.expires_in * 1000,
  };
}
function tokens(
  client: string,
  data: { access_token?: string; refresh_token?: string; expires_in?: number },
  previous?: GraphLogin,
): GraphLogin {
  const refresh = data.refresh_token || previous?.refresh;
  ensure(refresh && data.access_token && data.expires_in, "auth");
  return {
    client,
    refresh,
    access: data.access_token,
    expires: Date.now() + data.expires_in * 1000,
    root: previous?.root,
  };
}
export async function pollLogin(info: Challenge) {
  const now = Date.now();
  ensure(now < info.end, "expired");
  if (now < info.next) return;
  info.next = now + info.interval;
  const data = await auth("token", {
    client_id: info.client,
    device_code: info.device,
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
  });
  if (data.error === "authorization_pending") return;
  if (data.error === "slow_down") {
    info.interval += 5000;
    info.next += 5000;
    return;
  }
  return tokens(info.client, data);
}
const item = (id: string) => "/items/" + encodeURIComponent(id);
export async function graphStore(
  login: GraphLogin,
  space: string,
  create: boolean,
  persist: () => Promise<void>,
): Promise<Store> {
  ensure(/^Jarvis-[a-f0-9]{32}$/.test(space));
  async function refresh() {
    const data = await auth("token", {
      client_id: login.client,
      refresh_token: login.refresh,
      grant_type: "refresh_token",
      scope,
    });
    Object.assign(login, tokens(login.client, data, login));
    await persist();
  }
  async function request(path: string, method = "GET", body?: Buffer | string) {
    const send = () =>
      fetch(graph + path, {
        headers: {
          Authorization: "Bearer " + login.access,
          ...(body
            ? {
                "content-type":
                  typeof body === "string"
                    ? "application/json"
                    : "application/octet-stream",
              }
            : {}),
        },
        method,
        body:
          typeof body === "string"
            ? body
            : body
              ? new Uint8Array(body)
              : undefined,
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(45000),
      });
    if (login.expires < Date.now() + 60000) await refresh();
    let res = await send();
    if (res.status === 401) {
      await res.body?.cancel();
      await refresh();
      res = await send();
    }
    checkThrottle(res);
    if (res.status === 401 || res.status === 403) throw new SyncProblem("auth");
    if (res.status === 507) throw new SyncProblem("quota");
    return res;
  }
  const root = await request("/special/approot");
  ensure(root.ok, "auth");
  const { id: rootId } = await root.json();
  ensure(rootId && (!login.root || rootId === login.root), "account");
  login.root = rootId;
  async function child(parent: string, name: string) {
    let response = await request(item(parent) + ":/" + name);
    if (response.status === 404 && create) {
      await response.body?.cancel();
      response = await request(
        item(parent) + "/children",
        "POST",
        JSON.stringify({
          name,
          folder: {},
          "@microsoft.graph.conflictBehavior": "fail",
        }),
      );
    }
    ensure(response.ok, response.status === 404 ? "missing" : "network");
    const row = await response.json();
    ensure(row.id && row.folder && row.name === name);
    return row.id as string;
  }
  const base = await child(rootId, space);
  const heads = await child(base, "heads"),
    objects = await child(base, "objects");
  function content(name: string) {
    ensure(objectPattern.test(name));
    return (
      item(name.startsWith("head-") ? heads : objects) +
      ":/" +
      name +
      ":/content"
    );
  }
  return {
    async heads() {
      const res = await request(
        item(heads) + "/children?$select=name&$top=200",
      );
      ensure(res.ok, "network");
      const data = await res.json();
      ensure(
        Array.isArray(data.value) && !data["@odata.nextLink"],
        "collision",
      );
      const list = data.value
        .map((v: { name: string }) => v.name)
        .filter((n: string) => n.startsWith("head-") && n.endsWith(".jv"));
      ensure(
        list.every((n: string) => objectPattern.test(n)),
        "collision",
      );
      return list as string[];
    },
    async get(name) {
      let res = await request(content(name));
      if (res.status === 302) {
        const url = new URL(res.headers.get("location") || "");
        ensure(
          url.protocol === "https:" &&
            !url.username &&
            !url.password &&
            !url.port &&
            /\.(?:1drv\.com|sharepoint\.com|storage\.live\.com|onedrive\.live\.com)$/i.test(
              url.hostname,
            ),
        );
        // Pre-authenticated OneDrive download. Never forward the Graph bearer.
        res = await fetch(url, {
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(45000),
        });
      }
      checkThrottle(res);
      ensure(res.ok, res.status === 404 ? "incomplete" : "network");
      return Buffer.from(await readBodyBytes(res, maxObject));
    },
    async revision(name) {
      const path = content(name).slice(0, -":/content".length);
      const res = await request(path + "?$select=eTag");
      if (res.status === 404) {
        await res.body?.cancel();
        return;
      }
      ensure(res.ok, "network");
      const { eTag } = await res.json();
      return typeof eTag === "string" ? eTag : undefined;
    },
    async put(name, body) {
      const res = await request(content(name), "PUT", body);
      ensure(res.ok, "network");
      if (name.startsWith("blob-")) {
        const { eTag } = await res.json();
        return typeof eTag === "string" ? eTag : undefined;
      }
      await res.body?.cancel();
    },
  };
}
