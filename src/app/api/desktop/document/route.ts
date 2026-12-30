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

async function writeTarget(request: Request) {
  // Require an explicit origin for writes. localAccess checks it against
  // the exact loopback host and port, as well as the active local identity.
  if (!request.headers.get("origin")) return new Response(null, { status: 403 });
  const page = await target(request);
  if (page instanceof Response) return page;
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json")
    return new Response(null, { status: 415 });
  return page;
}

// A guarded rename needs the same short acknowledgement as a body edit.
// A full server action can still be streaming the layout when ⌘R navigates.
export async function PATCH(request: Request) {
  const page = await writeTarget(request);
  if (page instanceof Response) return page;
  let patch;
  try {
    const bytes = await readBodyBytes(request, 8192);
    patch = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    return bodyReadError(error);
  }
  if (!patch || typeof patch.title !== "string" || !patch.title.trim() || patch.title.length > 500 ||
      typeof patch.ifTitleMatches !== "string" || Object.keys(patch).length !== 2)
    return new Response(null, { status: 400 });
  const { title, ifTitleMatches } = patch;
  return localJson(await updatePageAction(page.id, { title, ifTitleMatches }, page.workspace));
}

export async function POST(request: Request) {
  const page = await writeTarget(request);
  if (page instanceof Response) return page;
  const base = request.headers.get("x-latent-base");
  if (!base || !/^[0-9a-f]{8}$/.test(base)) return new Response(null, { status: 400 });
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(await readBodyBytes(request, MAX_CONTENT_BODY_BYTES));
  } catch (error) {
    return bodyReadError(error);
  }
  return localJson(await updatePageAction(page.id, { content, ifContentMatches: base }, page.workspace));
}
