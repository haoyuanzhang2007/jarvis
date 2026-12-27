import type { ActivityMeasure } from "@/lib/agent-changes";
import type { ChatReference } from "@/lib/chat-context";
import { asObject, type AgentRun, type Args } from "./common";

/** Use only previously authorised titles and the picker's display names. */
export function knownTarget(
  run: AgentRun,
  refs: ChatReference[],
  contextPages: Pick<ChatReference, "id" | "title">[],
  name: string,
  args: Args,
): string | undefined {
  if (
    [
      "inspect_image",
      "read_local_file",
      "read_file_cells",
      "edit_file_cells",
      "edit_local_file",
      "edit_office_file",
    ].includes(name)
  ) {
    return run.files[Number(args.fileId) - 1]?.name;
  }
  const id = args.pageId ?? args.databaseId;
  if (typeof id !== "string") return;
  return (
    refs.find((ref) => ref.id === id)?.title ??
    contextPages.find((page) => page.id === id)?.title
  );
}

/** Count the returned batch, without projecting arguments or result text. */
export function activityMeasure(
  name: string,
  result: unknown,
): ActivityMeasure | undefined {
  const data = asObject(result);
  function batch(
    unit: ActivityMeasure["unit"],
    array: unknown,
    total?: unknown,
  ): ActivityMeasure | undefined {
    if (!Array.isArray(array)) return;
    const count = array.length;
    return typeof total === "number" &&
      Number.isSafeInteger(total) &&
      total > count
      ? { unit, count, total }
      : { unit, count };
  }
  switch (name) {
    case "search_web":
      return batch("sources", data.untrustedWebSnippets);
    case "read_page":
      return batch("blocks", data.blocks, data.totalBlocks);
    case "search_pages":
    case "get_page_tree":
    case "get_page_links":
    case "get_backlinks":
      return batch("pages", data.pages, data.total);
    case "list_databases":
      return batch("databases", data.databases);
    case "get_database_schema":
      return batch("properties", data.properties);
    case "query_database_view":
    case "query_database_rows":
      return batch("rows", data.rows, data.total);
    case "list_local_files":
      return batch("files", data.files);
    case "read_conversation":
      return batch("messages", data.messages);
    case "read_local_file":
      if (typeof data.text === "string")
        return { unit: "characters", count: Array.from(data.text).length };
  }
}
