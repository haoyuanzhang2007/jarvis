import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { canEditContent, getWorkspaceAccess } from "@/lib/permissions";
import { rateLimit } from "@/lib/api-guard";
import { bodyReadError, readFormDataBody } from "@/lib/body-limit";
import {
  DOCUMENT_FORM_LIMIT,
  documentFormat,
  documentProblem,
} from "@/lib/document-import";
import { localMode } from "@/lib/local-mode";
import { canFileIn } from "@/server/page-destination";
import { ToolError } from "@/server/agent/common";
import {
  importDocxAction,
  importMarkdownAction,
  importZipAction,
} from "@/server/actions/import";
import {
  importHtmlAction,
  importPdfAction,
} from "@/server/actions/import-formats";
import { importPdfTextAction } from "@/server/actions/import-pdf";
import {
  boundedWordDocument,
  decodeText,
  saveDocument,
} from "@/server/import-documents";

export const runtime = "nodejs";

function json(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: { "cache-control": "private, no-store" },
  });
}
const fail = (error: string, status = 400) => json({ error }, status);

export async function POST(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (
    (site && site !== "same-origin") ||
    request.headers.get("x-latent-import") !== "documents" ||
    request.headers.get("content-type")?.split(";")[0] !== "multipart/form-data"
  )
    return fail("This request is not allowed.", 403);
  const user = await getCurrentUser();
  if (!user) return fail("Sign in to import documents.", 401);
  const limited = rateLimit(request, "import-documents", 60, 60_000, {
    userId: user.id,
  });
  if (limited) return limited;
  let form;
  try {
    form = await readFormDataBody(request, DOCUMENT_FORM_LIMIT);
  } catch (error) {
    return bodyReadError(error, "Choose a document to import.");
  }
  const workspaceId = form.get("workspaceId");
  const file = form.get("file");
  const name = form.get("title");
  const title = typeof name === "string" ? name.trim().slice(0, 200) : "";
  if (
    typeof workspaceId !== "string" ||
    !workspaceId ||
    workspaceId.length > 120 ||
    !(file instanceof File) ||
    form.getAll("file").length !== 1
  )
    return fail("Choose one document and a workspace.");
  const access = await getWorkspaceAccess(user.id, workspaceId);
  if (!access || !canEditContent(access.role))
    return fail("You do not have permission to import.", 403);
  const actor = { workspaceId, userId: user.id, role: access.role };
  const parentId = form.get("parentId");
  if (
    parentId !== null &&
    (typeof parentId !== "string" ||
      !(await canFileIn(actor, parentId, "PAGE")))
  )
    return fail("Choose a page you can edit in this workspace.", 403);
  const problem = documentProblem(file);
  const kind = documentFormat(file.name);
  if (problem || !kind) return fail(problem ?? "Choose a supported document.");
  const filename = title
    ? title + file.name.slice(file.name.lastIndexOf("."))
    : file.name;
  try {
    request.signal.throwIfAborted();
    if (kind === "docx" || kind === "zip") {
      // Forward only fields validated above.
      const payload = new FormData();
      payload.set("workspaceId", workspaceId);
      if (parentId) payload.set("parentId", parentId);
      payload.set(
        "file",
        kind === "docx" ? await boundedWordDocument(file) : file,
        filename,
      );
      const result = await (
        kind === "docx" ? importDocxAction : importZipAction
      )(payload);
      return json(result, "error" in result ? 400 : 200);
    }
    if (
      kind === "markdown" ||
      kind === "html" ||
      (kind === "text" && form.get("textLayer") === "pdf")
    ) {
      const text = decodeText(new Uint8Array(await file.arrayBuffer()));
      const result =
        kind === "markdown"
          ? await importMarkdownAction({
              workspaceId,
              parentId,
              filename,
              markdown: text,
            })
          : kind === "html"
            ? await importHtmlAction({
                workspaceId,
                parentId,
                filename,
                html: text,
                title,
              })
            : await importPdfTextAction({
                workspaceId,
                parentId,
                filename,
                text,
              });
      return json(result, "error" in result ? 400 : 200);
    }
    if (kind === "pdf" && !localMode()) {
      const result = await importPdfAction({
        parentId,
        workspaceId,
        filename,
        data: Buffer.from(await file.arrayBuffer()).toString("base64"),
      });
      return json(result, "error" in result ? 400 : 200);
    }
    const saved = await saveDocument(
      actor,
      file,
      kind,
      user.locale?.startsWith("zh") ?? false,
      request.signal,
      title,
      parentId,
    );
    revalidatePath("/w", "layout");
    return json(saved);
  } catch (error) {
    if (error instanceof ToolError) return fail(error.message);
    return fail(
      "The document could not be imported. Check its format and try again.",
      422,
    );
  }
}
