import type { FilterNode as QueryNode, FilterOperator, ViewConfig } from "./database-query";
import { isGroup, makeGroup, makeLeaf, type FilterGroup, type FilterNode } from "./filter-tree-ui";

function toRule(node:QueryNode, id:string):FilterNode {
  if ("propertyId" in node) return makeLeaf({id,propertyId:node.propertyId,op:node.operator,value:node.value});
  const children="and" in node?node.and:node.or;
  return makeGroup("and" in node?"and":"or",children.map((child,i)=>toRule(child,id+"."+i)),id);
}

/** Preserve applyView's precedence and grouping when editing a saved view
 * from either the toolbar or the settings sidebar. */
export function viewFilterRoot(view:ViewConfig): FilterGroup {
  if (view.filterBuilder) return view.filterBuilder;
  const nodes=view.filterTree ?? view.filters ?? [];
  return makeGroup(view.filterMode,nodes.map((node,i)=>toRule(node,"rule."+i)),"rules");
}

export function filterPatch(root:FilterGroup):Partial<ViewConfig> {
  const patch: Partial<ViewConfig> = {filterMode:root.op,filters:[],filterTree:undefined,filterBuilder:undefined};
  // Keep flat conditions readable by column menus and the agent. Once the last
  // nested group is removed the advanced tree must stop masking new filters.
  if (root.children.some(isGroup)) patch.filterBuilder=root;
  else patch.filters=root.children.flatMap(node=>isGroup(node)?[]:[{
    propertyId:node.propertyId, operator:node.op,
    ...(node.value!==undefined && {value:node.value}),
  }]);
  return patch;
}

export function defaultOperator(type:string):FilterOperator {
  if (type==="CHECKBOX") return "checked";
  return ["NUMBER","DATE","STATUS","SELECT"].includes(type) ? "is" : "contains";
}

export function needsFilterValue(operator:FilterOperator) {
  return !["is_empty","is_not_empty","checked","unchecked"].includes(operator);
}

export function moveEntry<T>(items:readonly T[],from:number,to:number) {
  if (from===to || from<0 || to<0 || from>=items.length || to>=items.length) return items.slice();
  const next=items.slice();
  const [value]=next.splice(from,1);
  next.splice(to,0,value);
  return next;
}

export const operatorNames:Record<FilterOperator,string>={
  is:"等于",is_not:"不等于",contains:"包含",does_not_contain:"不包含",starts_with:"开头为",
  ends_with:"结尾为",is_empty:"为空",is_not_empty:"不为空",gt:"大于",gte:"大于等于",
  lt:"小于",lte:"小于等于",before:"早于",after:"晚于",checked:"已勾选",unchecked:"未勾选",
};
