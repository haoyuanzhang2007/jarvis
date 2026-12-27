import type { McpTool } from "@/lib/mcp-server";
import { check, str, type AgentRun, type Args } from "./common";

const byPage = new Set([
  "read_page",
  "suggest_edits",
  "get_page_links",
  "read_meeting",
  "get_page",
  "get_comments",
  "list_page_versions",
  "edit_page",
  "format_blocks",
  "read_page_attachment",
  "insert_attachment",
  "format_media",
  "block_manage",
  "append_blocks",
  "update_page",
  "edit_selection",
]);
const byDatabase = new Set([
  "query_database_rows",
  "get_database_schema",
  "database_manage",
]);
const byFile = new Set([
  "list_local_files",
  "inspect_image",
  "read_local_file",
  "edit_local_file",
  "create_download",
  "read_file_cells",
  "edit_file_cells",
  "edit_office_file",
]);
const rowActions = ["create_row", "batch_values"];

/** Full-workspace runs have no additional limit. In context-only runs,
 * expose exactly the tools whose targets can be bounded to supplied ids. */
export function limitTools(run: AgentRun, definitions: McpTool[]) {
  const limit = run.limit;
  if (!limit) return definitions;
  return definitions
    .filter(({ name }) => {
      if(name==="visual_guide")return limit.pages.size>0||limit.databases.size>0;
      if (byFile.has(name)) return true;
      if (byPage.has(name)) return limit.pages.size > 0;
      if (name === "query_database_view")
        return !!run.view && limit.databases.has(run.view.databaseId);
      return (
        (byDatabase.has(name) ||
          name === "update_property_value" ||
          name === "search_places") &&
        limit.databases.size > 0
      );
    })
    .map((tool) => {
      if (tool.name !== "database_manage") return tool;
      const { properties } = tool.inputSchema;
      return {
        ...tool,
        description:
          "Add a row or edit cells in a database in context. Use databaseId and column names or ids. Read rows before editing.",
        inputSchema: {
          ...tool.inputSchema,
          properties: {
            ...properties,
            action: { ...properties.action, enum: rowActions },
          },
        },
      };
    });
}

const outside =
  "This item is outside the selected sources. Add it to the chat to continue.";
export function requireSource(run: AgentRun, name: string, args: Args) {
  if (name === "search_web") {
    check(run.web && !run.selectionOnly && !run.execution && !run.discussion, outside);
    return;
  }
  const limit = run.limit;
  if (!limit || byFile.has(name) || name === "search_places"||name==="visual_guide") return;
  if (name === "read_conversation") {
    check(run.conversation && !run.discussion && !run.selectionOnly, outside);
    return;
  }
  if(name==="read_skill"){
    check(run.skills?.get(str(args.pageId))?.explicit,outside);
    return;
  }
  if (byPage.has(name)) {
    const page =
      name === "edit_selection" ? run.selection?.pageId : str(args.pageId);
    check(page && limit.pages.has(page), outside);
    return;
  }
  if (name === "query_database_view") {
    check(
      run.view &&
        limit.databases.has(run.view.databaseId) &&
        (!args.viewId || run.view.viewId === args.viewId),
      outside,
    );
    return;
  }
  if (byDatabase.has(name)) {
    check(limit.databases.has(str(args.databaseId)), outside);
    if (name === "database_manage")
      check(rowActions.includes(str(args.action)), outside);
    return;
  }
  // setCell checks the row's current parent inside the writing transaction.
  if (name === "update_property_value") return;
  check(false, outside);
}

export function requireResource(run: AgentRun, params: Record<string, string>) {
  if (!run.limit) return;
  check(
    params.databaseId
      ? run.limit.databases.has(params.databaseId)
      : run.limit.pages.has(params.pageId),
    outside,
  );
}
