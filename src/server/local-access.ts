import { rateLimit } from "@/lib/api-guard";
import { getCurrentUser } from "@/lib/auth";
import { localMode, localRequest } from "@/lib/local-mode";

// Validate the transport and actor for a desktop request. The
// caller still checks access to the requested resource with its normal policy.
export async function localAccess(request: Request, scope: string, limit = 60) {
  const headers = request.headers;
  const site = headers.get("sec-fetch-site");
  const workspace = headers.get("x-latent-workspace");
  if (
    !localMode() || !localRequest(headers) || (site && site !== "same-origin") ||
    !workspace || !/^[\w-]{1,150}$/.test(workspace)
  ) return new Response(null, { status: 403 });

  const user = await getCurrentUser();
  if (!user) return new Response(null, { status: 401 });
  const limited = rateLimit(request, scope, limit, 60_000, { userId: user.id });
  return limited ?? { workspace, user };
}

export function localJson(value: unknown) {
  return Response.json(value, {
    headers: {
      "Cache-Control": "private, no-store",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
