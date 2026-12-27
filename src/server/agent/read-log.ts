import type { AgentRead } from "@/lib/agent-changes";
import { asObject, str, type AgentRun, type Args } from "./common";

/** Log only successful lookups. Titles come from scoped results, filenames
 * from the picker. Never persist arguments, archive entries, paths, tool
 * payloads, access handles or document bodies in this display projection. */
export function recordRead(
  run: AgentRun,
  name: string,
  args: Args,
  result: unknown,
) {
  const value = asObject(result);
  const entry: AgentRead = { name: name === "get_page" ? "read_page" : name };
  const page = (id: unknown, title: unknown) => {
    const key = str(id);
    if (/^[\w-]{1,128}$/.test(key)) {
      entry.pageId = key;
      entry.title = str(title).slice(0, 500);
    }
  };
  switch (name) {
    case "get_page_links":
    case "get_backlinks":
    case "read_meeting":
    case "read_discussion":
    case "read_discussion_attachment":
    case "read_page_attachment":
    case "read_skill":
      page(value.pageId, value.title);
      break;
    case "get_page":
    case "read_page":
      page(value.id, value.title);
      break;
    case "get_database_schema": {
      const database = asObject(value.database);
      page(database.id, database.title);
      break;
    }
    case "query_database_rows":
    case "query_database_view":
      page(value.databaseId, value.title);
      if (entry.pageId && /^[\w-]{1,128}$/.test(str(value.viewId)))
        entry.viewId = str(value.viewId);
      break;
    case "inspect_image":
    case "read_local_file":
    case "read_file_cells": {
      const file = run.files[Number(args.fileId) - 1];
      if (file) entry.title = file.name;
      break;
    }
  }
  const reads = (run.reads ??= []);
  if (reads.length >= 64) return entry;
  const duplicate = reads.some(
    (item) =>
      item.name === entry.name &&
      item.pageId === entry.pageId &&
      item.viewId === entry.viewId &&
      (item.pageId || item.title === entry.title),
  );
  if (!duplicate) reads.push(entry);
  return entry;
}
