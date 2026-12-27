import { bodyReadError, MAX_CONTENT_BODY_BYTES, readBodyBytes } from "@/lib/body-limit";
import { localAccess, localJson } from "@/server/local-access";
import { getPageContentAction, updatePageAction } from "@/server/actions/pages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// A route transition can discard a queued router action. A document save
// must finish even if the user has already switched tabs. Both transports
// use the same page authorization, validation, history and conflict guard.
async function target(request: Request) {
  const access = await localAccess(request, "local-document-" + request.method, 300);
  if (access instanceof Response) return access;
  const id = request.headers.get("x-latent-page");
  if (!id || !/^[\w-]{1,150}$/.test(id)) return new Response(null, { status: 400 });
  return { id, workspace: access.workspace };
}

export async function GET(request: Request) {
  const page = await target(request);
  if (page instanceof Response) return page;
  const result = await getPageContentAction(page.id, false, page.workspace);
  if ("error" in result) return new Response(null, { status: 404 });
  return localJson({ content: result.content, editable: result.editable });
}

export async function POST(request: Request) {
  // Require an explicit origin for writes. localAccess checks it against
  // the exact loopback host and port, as well as the active local identity.
  if (!request.headers.get("origin")) return new Response(null, { status: 403 });
  const page = await target(request);
  if (page instanceof Response) return page;
  const base = request.headers.get("x-latent-base");
  if (!base || !/^[0-9a-f]{8}$/.test(base)) return new Response(null, { status: 400 });
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json")
    return new Response(null, { status: 415 });
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(await readBodyBytes(request, MAX_CONTENT_BODY_BYTES));
  } catch (error) {
    return bodyReadError(error);
  }
  return localJson(await updatePageAction(page.id, { content, ifContentMatches: base }, page.workspace));
}
