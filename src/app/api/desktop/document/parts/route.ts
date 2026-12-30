import { MAX_PARTS } from "@/lib/document-directory";
import { localAccess, localJson } from "@/server/local-access";
import { localDocumentParts } from "@/server/queries/local-document";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await localAccess(request, "local-document-part", 1200);
  if (access instanceof Response) return access;
  const id = request.headers.get("x-latent-page");
  const params = new URL(request.url).searchParams;
  const revision = params.get("revision");
  const start = Number(params.get("start"));
  const count = Number(params.get("count"));
  if (
    !id ||
    !/^[\w-]{1,150}$/.test(id) ||
    !revision ||
    !/^\d{1,19}$/.test(revision) ||
    !Number.isSafeInteger(start) ||
    start < 1 ||
    start > 16_777_215 ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > MAX_PARTS
  )
    return new Response(null, { status: 400 });
  const parts = await localDocumentParts(
    access.workspace,
    id,
    access.user.id,
    revision,
    start,
    count,
  );
  if (parts.length !== count) return new Response(null, { status: 404 });
  return localJson({ revision, parts });
}
