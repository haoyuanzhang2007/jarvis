import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getWorkspaceAccess, canEditContent } from "@/lib/permissions";
import { rateLimit } from "@/lib/api-guard";
import {
  bodyReadError,
  readJsonBody,
  readFormDataBody,
} from "@/lib/body-limit";
import { DOCUMENT_FORM_LIMIT } from "@/lib/document-import";
import { MAX_DOCUMENT_BYTES } from "@/lib/agent-files";
import {
  MAX_TABLE_BYTES,
  tableImportSchema,
  tableProblem,
} from "@/lib/import-tables";
import { buildCreatePlan } from "@/lib/csv-mapping";
import { matrixToCsv } from "@/lib/serialize";
import { extractAttachment } from "@/server/agent/reader";
import { ToolError } from "@/server/agent/common";
import { canFileIn } from "@/server/page-destination";
import { importFields } from "@/server/actions/import-fields";
import { importCsvAction } from "@/server/actions/database";
import { importCsvDatabaseAction } from "@/server/actions/import";
import { recordImport } from "@/server/import-history";

export const runtime = "nodejs";

function send(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: { "cache-control": "private, no-store" },
  });
}

const denied = () =>
  send({ error: "You do not have permission to import here." }, 403);
const invalid = () =>
  send({ error: "Review the table headers and values before importing." }, 400);

export async function POST(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  const type = request.headers.get("content-type")?.split(";")[0];
  if (
    (site && site !== "same-origin") ||
    request.headers.get("x-latent-import") !== "tables" ||
    (type !== "application/json" && type !== "multipart/form-data")
  )
    return denied();
  const user = await getCurrentUser();
  if (!user) return send({ error: "Sign in to import tables." }, 401);
  const limited = rateLimit(request, "import-tables", 24, 60_000, {
    userId: user.id,
  });
  if (limited) return limited;
  if (type === "multipart/form-data") {
    let form;
    try {
      form = await readFormDataBody(request, DOCUMENT_FORM_LIMIT);
    } catch (error) {
      return bodyReadError(error, "Choose a workbook.");
    }
    const workspaceId = form.get("workspaceId");
    const file = form.get("file");
    if (
      typeof workspaceId !== "string" ||
      workspaceId.length > 120 ||
      !(file instanceof File) ||
      !/\.xlsx$/i.test(file.name) ||
      file.size > MAX_DOCUMENT_BYTES ||
      form.getAll("file").length !== 1
    )
      return invalid();
    const access = await getWorkspaceAccess(user.id, workspaceId);
    if (!access || !canEditContent(access.role)) return denied();
    try {
      const data = await extractAttachment(
        file.name,
        Buffer.from(await file.arrayBuffer()),
        request.signal,
      );
      const first = data.tables?.[0];
      if (!first) return invalid();
      const problem = tableProblem(first.rows);
      if (problem) return send({ error: problem }, 400);
      return send({ matrix: first.rows, uncached: data.uncached ?? 0 });
    } catch (error) {
      return send(
        {
          error:
            error instanceof ToolError
              ? error.message
              : "That workbook could not be read.",
        },
        400,
      );
    }
  }

  let body;
  try {
    body = await readJsonBody<unknown>(request, MAX_TABLE_BYTES);
  } catch (error) {
    return bodyReadError(error);
  }
  const input = tableImportSchema.safeParse(body);
  if (!input.success) return invalid();
  const value = input.data;
  const { workspaceId, source, rows } = value;
  const access = await getWorkspaceAccess(user.id, workspaceId);
  if (!access || !canEditContent(access.role)) return denied();
  const actor = { workspaceId, userId: user.id, role: access.role };
  const headers = value.columns.map((c) => c.name);
  const csv = matrixToCsv(headers, rows);
  if (value.action === "create") {
    if (value.parentId && !(await canFileIn(actor, value.parentId, "PAGE")))
      return denied();
    const properties = buildCreatePlan(
      value.columns.map((c, i) => ({
        header: c.name,
        suggestedType: i === 0 ? "text" : c.type,
        confidence: 1,
      })),
    );
    const result = await importCsvDatabaseAction({
      workspaceId,
      parentId: value.parentId,
      source,
      title: value.title,
      properties,
      csv,
    });
    return send(result, "error" in result ? 400 : 200);
  }
  const { databaseId, columns } = value;
  const current = await importFields(workspaceId, databaseId);
  if (!current.length) return denied();
  const primary = current.find((f) => f.primary);
  if (
    (primary && !columns.some((c) => c.id === primary.id)) ||
    columns.some(
      (c) =>
        !current.some(
          (f) => f.id === c.id && f.name === c.name && f.type === c.type,
        ) ||
        current.filter(
          (f) => f.name.trim().toLowerCase() === c.name.toLowerCase(),
        ).length !== 1,
    )
  )
    return send(
      { error: "The database changed. Review the field mapping." },
      409,
    );
  const result = await importCsvAction(databaseId, csv);
  if ("error" in result) return send(result, 400);
  await recordImport(
    workspaceId,
    user.id,
    databaseId,
    source,
    result.counts.imported,
  );
  return send({ id: databaseId, counts: result.counts });
}
