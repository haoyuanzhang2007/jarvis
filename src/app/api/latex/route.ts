import { supportsDesktopServices } from "@/lib/desktop-host";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit } from "@/lib/api-guard";
import { bodyReadError, readJsonBody } from "@/lib/body-limit";
import {
  checkTexSource,
  MAX_TEX_SOURCE,
  type TexIssue,
} from "@/lib/full-latex";
import { localMode, localRequest } from "@/lib/local-mode";
import { compileLatex, TexError } from "@/server/latex-compiler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
};
function error(issue: TexIssue, status: number) {
  return Response.json(issue, { status, headers });
}

/** Only typeset the supplied string. There is deliberately no path, attachment,
 * URL, compiler, command line, package download or source lookup parameter. */
export async function POST(request: Request) {
  const { headers: h } = request;
  const site = h.get("sec-fetch-site");
  const operation = h.get("x-latent-latex");
  const save = operation === "save-pdf" || operation === "save-source";
  if (
    !localMode() ||
    !localRequest(h) ||
    (site && site !== "same-origin") ||
    (!save && operation !== "compile") ||
    h.get("content-type")?.split(";")[0] !== "application/json"
  )
    return error({ issue: "denied" }, 403);
  const user = await getCurrentUser();
  if (!user) return error({ issue: "denied" }, 401);
  const limited = rateLimit(request, "local-tex", 100, 60_000, {
    userId: user.id,
  });
  if (limited) return limited;
  let input: unknown;
  try {
    input = await readJsonBody(request, MAX_TEX_SOURCE * 4 + 1024);
  } catch (e) {
    return bodyReadError(e);
  }
  if (
    !input ||
    typeof input !== "object" ||
    !("source" in input) ||
    typeof input.source !== "string" ||
    !("kind" in input) ||
    (input.kind !== "inline" && input.kind !== "block") ||
    Object.keys(input).length !== 2
  )
    return error({ issue: "invalid" }, 400);
  try {
    if (save) {
      if (!h.get("origin") || !supportsDesktopServices())
        return error({ issue: "denied" }, 403);
      const slug = h.get("x-latent-workspace");
      if (!slug || !/^[\w-]{1,128}$/.test(slug))
        return error({ issue: "invalid" }, 400);
      const limit = rateLimit(request, "local-tex-save", 15, 60_000, {
        userId: user.id,
      });
      if (limit) return limit;
      const { prisma } = await import("@/lib/db");
      const workspace = await prisma.workspace.findFirst({
        where: {
          slug,
          ownerId: user.id,
          members: { some: { userId: user.id, role: "OWNER" } },
        },
        select: { slug: true },
      });
      if (!workspace) return error({ issue: "denied" }, 403);
      const problem = checkTexSource(input.source);
      if (problem) return error({ issue: problem }, 422);
      const { stageDesktopDownload } = await import("@/server/local-download");
      const file =
        operation === "save-source"
          ? { name: "LaTeX.tex", bytes: Buffer.from(input.source, "utf8") }
          : {
              name: "LaTeX.pdf",
              bytes: await compileLatex(
                user.id,
                input.source,
                input.kind,
                request.signal,
              ),
            };
      return Response.json(await stageDesktopDownload(file, workspace.slug), {
        headers,
      });
    }
    const pdf = await compileLatex(
      user.id,
      input.source,
      input.kind,
      request.signal,
    );
    return new Response(new Uint8Array(pdf), {
      headers: {
        ...headers,
        "Content-Type": "application/pdf",
        "Content-Length": String(pdf.length),
        "Content-Disposition": 'attachment; filename="latex.pdf"',
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (e) {
    if (request.signal.aborted)
      return new Response(null, { status: 499, headers });
    if (!(e instanceof TexError)) return error({ issue: "unavailable" }, 503);
    const { problem } = e;
    return error(
      problem,
      problem.issue === "busy"
        ? 429
        : problem.issue === "unavailable"
          ? 503
          : 422,
    );
  }
}
