import type {
  Filter,
  FilterNode,
  Sort,
  ViewConfig,
} from "@/lib/database-query";
import { isLeaf, makeLeaf, type FilterLeaf } from "@/lib/filter-tree-ui";
import { AGGREGATION_FUNCTIONS, type AggregationFn } from "@/lib/aggregations";

export function columnSort(
  config: ViewConfig,
  propertyId: string,
  direction?: Sort["direction"],
) {
  const sorts = config.sorts ?? [];
  if (!direction)
    return { sorts: sorts.filter((item) => item.propertyId !== propertyId) };
  const next = { propertyId, direction };
  if (sorts.some((item) => item.propertyId === propertyId)) {
    return {
      sorts: sorts.map((item) =>
        item.propertyId === propertyId ? next : item,
      ),
    };
  }
  return { sorts: [...sorts, next] };
}

// Edit only the first direct rule on this column. Never discard a nested group,
// its conjunction, another rule on the same column or its stable builder id.
const isRule = (item: FilterNode): item is Filter => "propertyId" in item;
function matches(propertyId: string) {
  return (item: FilterNode) => isRule(item) && item.propertyId === propertyId;
}
function matchesBuilder(propertyId: string) {
  return (
    item: NonNullable<ViewConfig["filterBuilder"]>["children"][number],
  ): item is FilterLeaf => isLeaf(item) && item.propertyId === propertyId;
}

export function headerFilter(
  config: ViewConfig,
  propertyId: string,
): Filter | undefined {
  if (config.filterBuilder) {
    const rule = config.filterBuilder.children.find(matchesBuilder(propertyId));
    return rule && { propertyId, operator: rule.op, value: rule.value };
  }
  const rule = (config.filterTree ?? config.filters)?.find(matches(propertyId));
  return rule && isRule(rule) ? rule : undefined;
}

function replaced<T>(items: T[], index: number, rule?: T) {
  const copy = items.slice();
  if (index < 0) {
    if (rule) copy.push(rule);
  } else copy.splice(index, 1, ...(rule ? [rule] : []));
  return copy;
}
export function setHeaderFilter(
  config: ViewConfig,
  propertyId: string,
  filter?: Omit<Filter, "propertyId">,
): Partial<ViewConfig> {
  const next = filter && { propertyId, ...filter };
  if (config.filterBuilder) {
    const builder = config.filterBuilder;
    const index = builder.children.findIndex(matchesBuilder(propertyId));
    const rule =
      filter &&
      makeLeaf({
        id: builder.children[index]?.id,
        propertyId,
        op: filter.operator,
        value: filter.value,
      });
    const children = replaced(builder.children, index, rule);
    return { filterBuilder: { ...builder, children } };
  }
  if (config.filterTree) {
    const tree = config.filterTree;
    const filterTree = replaced(
      tree,
      tree.findIndex(matches(propertyId)),
      next,
    );
    // The reader drops an empty tree. Do not resurrect an older shadowed
    // flat filter when the user has just removed the last active condition.
    return filterTree.length
      ? { filterTree }
      : { filterTree: undefined, filters: [] };
  }
  const flat = config.filters ?? [];
  return { filters: replaced(flat, flat.findIndex(matches(propertyId)), next) };
}

export function wrapColumn(config: ViewConfig, propertyId: string) {
  const wrapped = new Set(config.wrapColumnIds ?? []);
  if (!wrapped.delete(propertyId)) wrapped.add(propertyId);
  return { wrapColumnIds: wrapped.size ? Array.from(wrapped) : undefined };
}

const zhAggregations: Record<AggregationFn, string> = {
  count: "总数",
  countValues: "非空计数",
  countEmpty: "空值计数",
  sum: "求和",
  average: "平均值",
  min: "最小值",
  max: "最大值",
  median: "中位数",
  range: "范围",
  percentEmpty: "空值百分比",
  percentChecked: "已勾选百分比",
};
export function calculationLabel(locale: string, fn: AggregationFn) {
  return locale.startsWith("zh")
    ? zhAggregations[fn]
    : (AGGREGATION_FUNCTIONS.find((item) => item.id === fn)?.label ?? fn);
}
