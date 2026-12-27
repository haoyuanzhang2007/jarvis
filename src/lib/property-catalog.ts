import type { PropertyType } from "@prisma/client";

/** Order is shared by the schema picker and its keyboard navigation. */
const catalog = {
  TEXT: ["Text", "文本", "description notes string 描述 备注"],
  NUMBER: ["Number", "数字", "amount price currency percent 金额 数值"],
  SELECT: ["Select", "单选", "choice dropdown 选项"],
  MULTI_SELECT: ["Multi-select", "多选", "multi tags labels 标签"],
  STATUS: ["Status", "状态", "task progress 进度 任务"],
  DATE: ["Date", "日期", "time deadline calendar 时间 截止 日历"],
  PEOPLE: ["People", "人员", "person owner assignee user 成员 负责人"],
  FILES: ["Files", "文件和媒体", "attachments media image 附件 图片"],
  CHECKBOX: ["Checkbox", "复选框", "check done boolean task 勾选 完成"],
  URL: ["URL", "网址", "link web 链接"],
  EMAIL: ["Email", "电子邮件", "mail 邮箱"],
  PHONE: ["Phone", "电话", "mobile 手机号码"],
  PLACE: ["Place", "地点", "map location address 位置 地图 地址"],
  FORMULA: ["Formula", "公式", "calculation expression 计算"],
  RELATION: ["Relation", "关联", "database link reference 数据库 引用"],
  ROLLUP: ["Rollup", "汇总", "aggregate lookup 统计"],
  BUTTON: ["Button", "按钮", "action automation 自动化"],
  AI_AUTOFILL: ["AI autofill", "AI 自动填充", "ai generate summarize summary 摘要 总结"],
  CREATED_TIME: ["Created time", "创建时间", "created at date"],
  CREATED_BY: ["Created by", "创建者", "creator author 作者"],
  LAST_EDITED_TIME: ["Last edited time", "上次编辑时间", "updated at modified date 修改时间"],
  LAST_EDITED_BY: ["Last edited by", "上次编辑者", "editor updated by 修改者"],
  UNIQUE_ID: ["Unique ID", "唯一 ID", "identifier serial number 自动编号"],
} satisfies Record<PropertyType, [string, string, string]>;

export const PROPERTY_TYPES = Object.keys(catalog) as PropertyType[];
export const PROPERTY_TYPE_LABELS: Record<string, string> = Object.fromEntries(
  PROPERTY_TYPES.map(type => [type, catalog[type][0]]),
);
export function propertyTypeLabel(type: string, locale = "en") {
  if (!Object.hasOwn(catalog, type)) return type;
  return catalog[type as PropertyType][locale.startsWith("zh") ? 1 : 0];
}

export function filterPropertyTypes(query: string) {
  const terms = query.toLowerCase().split(/[\s_-]+/u).filter(Boolean);
  return PROPERTY_TYPES.filter(type => {
    const text = (type + " " + catalog[type].join(" ")).toLowerCase();
    return terms.every(term => text.includes(term));
  });
}

/** Preserve a typed name. A type chosen without one gets an unused label. */
export function newPropertyName(draft: string, type: PropertyType, names: string[], locale: string) {
  if (draft.trim()) return draft.trim().slice(0, 80);
  const label = propertyTypeLabel(type, locale);
  const taken = new Set(names.map(s => s.trim().toLowerCase()));
  let next = label;
  for (let suffix = 1; taken.has(next.toLowerCase()); suffix++) next = label + " " + suffix;
  return next;
}

/** Shared by new databases and status columns added after creation. */
export function statusOptions() {
  return [
    { id: "todo", name: "To-do", color: "gray" },
    { id: "doing", name: "In progress", color: "blue" },
    { id: "done", name: "Done", color: "green" },
  ];
}
