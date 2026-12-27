import type { BlockDoc, RichNode } from "@/lib/blocks";
import {
  bindLiveChart,
  liveFields,
  readLiveChart,
} from "@/lib/visuals/live-chart";
import { liveViewSelect, planLiveView } from "@/server/queries/live-chart-view";
import { parseVisual } from "@/lib/visuals/spec";
import { check, str } from "./common";
import type { Journal } from "./journal";
import { documentOf } from "./documents";

function chartNodes(document: unknown) {
  const nodes: RichNode[] = [];
  const visit = (node: RichNode) => {
    if (node.type === "interactiveVisual" && node.attrs?.kind === "database")
      nodes.push(node);
    if (Array.isArray(node.content)) node.content.forEach(visit);
  };
  if (document) visit(document as RichNode);
  return nodes;
}

/** Only validate added or changed references. A deleted source may break the
 * old chart, but must not block unrelated edits to the surrounding report. */
export async function bindDatabaseCharts(
  j: Journal,
  doc: BlockDoc,
  previous?: unknown,
) {
  const nodes = chartNodes(doc);
  if (!nodes.length) return doc;
  const signature = (node: RichNode) =>
    JSON.stringify([node.attrs?.source, node.attrs?.state]);
  const unchanged = new Map(
    chartNodes(previous).map((node) => [str(node.attrs?.id), signature(node)]),
  );
  const updates = nodes
    .filter((node) => unchanged.get(str(node.attrs?.id)) !== signature(node))
    .map((node) => {
      const spec = parseVisual(node.attrs);
      const config = spec && readLiveChart(spec.source, spec.state);
      check(
        config &&
          (!j.run.limit || j.run.limit.databases.has(config.databaseId)),
        "Choose a database in the selected sources.",
      );
      return { node, config };
    });
  if (!updates.length) return doc;
  const viewIds = updates.flatMap(({ config }) =>
    config.viewId ? [config.viewId] : [],
  );
  const databases = await j.tx.page.findMany({
    where: {
      workspaceId: j.run.workspaceId,
      type: "DATABASE",
      deletedAt: null,
      id: { in: updates.map((item) => item.config.databaseId) },
    },
    select: {
      id: true,
      views: viewIds.length
        ? { where: { id: { in: viewIds } }, select: liveViewSelect }
        : false,
      properties: {
        where: { type: { in: [...liveFields] } },
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: { id: true, name: true, type: true },
      },
    },
  });
  for (const { node, config } of updates) {
    const database = databases.find((db) => db.id === config.databaseId);
    check(
      database,
      "Database not found. Use get_database_schema with a database in this workspace.",
    );
    if (config.viewId) {
      const view = database.views?.find((view) => view.id === config.viewId);
      check(
        view && planLiveView(view, database.properties),
        "The saved view or one of its filters is unavailable. Check get_database_schema. Never replace this filtered chart with an unfiltered chart.",
      );
    }
    const binding = bindLiveChart(config, database.properties);
    check(
      binding,
      "Check the linked chart fields with get_database_schema. Use a NUMBER measure and exact property IDs.",
    );
    node.attrs = {
      ...node.attrs,
      source: JSON.stringify(binding),
      state: null,
    };
  }
  return documentOf(doc.content);
}
