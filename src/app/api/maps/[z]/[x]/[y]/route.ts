import { getCurrentUser } from "@/lib/auth";
import { rateLimit } from "@/lib/api-guard";
import { localMode, localRequest } from "@/lib/local-mode";
import { streetData, streetIndex } from "@/server/street-map";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Only the desktop's explicit Street map switch loads visible tiles. No
 * asset URL, referrer, workspace metadata, cookie or API token is relayed. */
export async function GET(request: Request, { params }: {params: Promise<{z:string; x:string; y:string}>}) {
  const fail = (status:number) => new Response(null,{status, headers: {"Cache-Control":"no-store"}});
  if (!localMode() || !localRequest(request.headers) || request.headers.get("x-latent-map") !== "streets")
    return fail(403);
  const {z,x,y}=await params;
  if (!streetIndex(z,x,y)) return fail(400);
  const user = await getCurrentUser();
  if (!user) return fail(401);
  const limited = rateLimit(request, "map-streets", 360, 60_000, { userId:user.id });
  if (limited) return limited;
  try {
    const tile = await streetData(z,x,y,request.signal);
    if (!tile) return fail(400);
    return new Response(new Uint8Array(tile), {headers: {
      "Content-Type": "application/vnd.mapbox-vector-tile",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=86400",
      "Cross-Origin-Resource-Policy": "same-origin",
      Vary: "x-latent-map",
    }});
  } catch { return fail(502); }
}
