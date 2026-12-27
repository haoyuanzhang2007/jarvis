import {layoutOf} from "@/lib/dashboard";
import type { DatabaseView, Property } from "@prisma/client";
import { normalizeViewConfig } from "@/lib/database-query";
import { mergeLayout, deserializeLayout } from "@/lib/column-layout";
import { createFormDraft } from "@/lib/form-builder";
import { changePreview, linesPreview } from "./preview";
import { asObject, str } from "./common";

const labels: Record<string, [string, string]> = {
  type: ["Layout", "布局"],
  widgets: ["Widgets", "组件"],
  code: ["Custom HTML", "自定义 HTML"],
  fieldsShown: ["Fields", "显示属性"],
  name: ["Name", "名称"],
  description: ["Description", "说明"],
  openPagesIn: ["Open pages in", "页面打开方式"],
  sorts: ["Sort", "排序"],
  filters: ["Filter", "筛选"],
  filterMode: ["Match", "匹配方式"],
  columns: ["Columns", "列"],
  groupByPropertyId: ["Group by", "分组依据"],
  laneBy: ["Sub-group", "子分组"],
  colorColumns: ["Color columns", "列着色"],
  hideEmptyGroups: ["Hide empty groups", "隐藏空组"],
  freezeFirstColumn: ["Freeze first column", "冻结首列"],
  rowHeight: ["Row height", "行高"],
  cardSize: ["Card size", "卡片大小"],
  previewPropertyId: ["Preview", "预览"],
  source: ["Card preview", "卡片预览"],
  fit: ["Fit image", "适应图片"],
  hideTitle: ["Hide title", "隐藏标题"],
  hideIcon: ["Hide icon", "隐藏图标"],
  wrap: ["Wrap", "自动换行"],
  density: ["Density", "密度"],
  propertyId: ["Date", "日期"],
  endPropertyId: ["End date", "结束日期"],
  scale: ["Time scale", "时间刻度"],
  calendar: ["Calendar", "日历"],
  showTable: ["Show table", "显示表格"],
  chartType: ["Chart type", "图表类型"],
  chartAggregate: ["Calculation", "计算"],
  axis: ["Group by", "分组依据"],
  value: ["Measure", "指标"],
  split: ["Breakdown", "细分依据"],
  period: ["Interval", "间隔"],
  height: ["Chart height", "图表高度"],
  palette: ["Palette", "配色"],
  sort: ["Order", "顺序"],
  omitZeros: ["Hide zeros", "隐藏零值"],
  omitEmpty: ["Hide empty", "隐藏空值"],
  cumulative: ["Cumulative", "累计"],
  legend: ["Legend", "图例"],
  grid: ["Grid", "网格"],
  names: ["Axis titles", "坐标轴标题"],
  labels: ["Data labels", "数据标签"],
  percent: ["Percentages", "百分比"],
  smooth: ["Smooth line", "平滑曲线"],
  gradient: ["Gradient", "渐变"],
  center: ["Center value", "中心值"],
  byValue: ["Color by value", "按数值着色"],
  title: ["Form title", "表单标题"],
  mapBy: ["Map by", "地图依据"],
  submitLabel: ["Submit button", "提交按钮"],
  buttonColor: ["Button color", "按钮颜色"],
  confirmationTitle: ["Confirmation title", "确认标题"],
  successMessage: ["Confirmation message", "确认信息"],
  accepting: ["Accept responses", "接受答卷"],
  allowAnother: ["Allow another response", "允许再次提交"],
  questions: ["Questions", "问题"],
};

/** Project only visible settings. Raw view JSON can also contain page ids,
 * credentials for integrations and property settings unrelated to this edit. */
export function viewPreview(
  before: DatabaseView | undefined,
  after: DatabaseView,
  properties: Property[],
  locale = "en",
) {
  const zh = locale.startsWith("zh");
  const prop = new Map(properties.map((p) => [p.id, p]));
  const fieldName = (id: unknown) => prop.get(str(id))?.name ?? "";
  const text = (value: unknown) =>
    typeof value === "boolean"
      ? value
        ? zh
          ? "开"
          : "On"
        : zh
          ? "关"
          : "Off"
      : value == null
        ? ""
        : String(value);
  const describe = (view: DatabaseView) => {
    const cfg = normalizeViewConfig(view.config);
    const kind=layoutOf(view);
    const result: Record<string, string> = {
      name: view.name,
      type: kind.charAt(0) + kind.slice(1).toLowerCase(),
    };
    if (cfg.canvas?.kind==="DASHBOARD") result.widgets=cfg.canvas.rows.map(row=>
      row.items.map(widget=>(widget.title||widget.kind)+(widget.search?" ("+widget.search+")":"")).join(" · ")).join(" / ");
    if (cfg.canvas?.kind==="CUSTOM") {
      result.fieldsShown=cfg.canvas.fields.map(fieldName).join(", ");
      result.code=cfg.canvas.html|| (zh?"默认示例":"Default");
    }
    const simple = (data: object, keys: string[] = Object.keys(data)) => {
      for (const key of keys) {
        const raw = asObject(data)[key];
        if (raw == null || typeof raw === "object" || !Object.hasOwn(labels, key)) continue;
        result[key] =
          [
            "groupByPropertyId",
            "laneBy",
            "previewPropertyId",
            "propertyId",
            "endPropertyId",
            "axis",
            "split",
            "value",
          ].includes(key) && raw !== "all"
            ? fieldName(raw)
            : text(raw);
      }
    };
    simple(cfg, [
      "description",
      "openPagesIn",
      "filterMode",
      "groupByPropertyId",
      "laneBy",
      "colorColumns",
      "hideEmptyGroups",
      "freezeFirstColumn",
      "rowHeight",
      "cardSize",
      "previewPropertyId",
    ]);
    result.sorts =
      cfg.sorts?.map((s) => fieldName(s.propertyId) + (s.direction === "asc" ? " ↑" : " ↓")).join(", ") ?? "";
    result.filters =
      cfg.filters
        ?.map((f) =>
          [fieldName(f.propertyId), f.operator.replaceAll("_", " "), text(f.value)].filter(Boolean).join(" "),
        )
        .join(", ") ?? "";
    const layout = mergeLayout(
      deserializeLayout(cfg.columnLayout),
      properties.map((p) => p.id),
    );
    result.columns = (
      view.type !== "TABLE" && cfg.visiblePropertyIds
        ? cfg.visiblePropertyIds
        : layout.order.filter((id) => !layout.hidden[id])
    )
      .map((id) => fieldName(id) + (layout.widths[id] ? " (" + layout.widths[id] + "px)" : ""))
      .join(", ");
    if (view.type === "MAP") result.mapBy = fieldName(cfg.placePropertyId);
    if (view.type === "FORM") {
      const form = createFormDraft(properties, cfg.form, {
        id: view.id,
        databaseId: view.databasePageId,
        title: view.name,
      });
      simple({ submitLabel: zh ? "提交" : "Submit", buttonColor: "blue", accepting: true, allowAnother: false });
      simple(form, [
        "title",
        "description",
        "submitLabel",
        "buttonColor",
        "confirmationTitle",
        "successMessage",
        "accepting",
        "allowAnother",
      ]);
      result.questions = form.fields
        .filter((f) => !f.hidden)
        .map((f) => {
          const trigger = f.showIf;
          const rawOptions = asObject(prop.get(trigger?.propertyId ?? "")?.config).options;
          const option =
            trigger && Array.isArray(rawOptions) && rawOptions.map(asObject).find((o) => o.id === trigger.optionId);
          const condition = option && trigger ? fieldName(trigger.propertyId) + " = " + str(option.name) : "";
          const details = [
            f.longAnswer && (zh ? "长文本" : "Long answer"),
            f.dropdown && (zh ? "下拉菜单" : "Dropdown"),
            f.maxSelections,
            condition,
            f.help,
          ].filter(Boolean);
          return f.label + (f.required ? "*" : "") + (details.length ? " (" + details.join(" · ") + ")" : "");
        })
        .join(" / ");
    }
    if (view.type === "CHART") {
      simple(cfg, ["chartType", "chartAggregate"]);
      simple(cfg.chart ?? {});
    }
    if (view.type === "BOARD" || view.type === "GALLERY") simple(cfg.gallery ?? {});
    if (view.type === "CALENDAR" || view.type === "TIMELINE") simple(cfg.schedule ?? {});
    if (view.type === "LIST") simple(cfg.list ?? {});
    return result;
  };
  const left = before ? describe(before) : {};
  const right = describe(after);
  const changed = [...new Set([...Object.keys(left), ...Object.keys(right)])].filter(
    (k) => (left[k] || "") !== (right[k] || ""),
  );
  const line = (side: Record<string, string>) =>
    changed
      .filter((k) => side[k])
      .map((k) => labels[k][zh ? 1 : 0] + " · " + side[k])
      .join("\n");
  const a = line(left),
    b = line(right);
  if (changed.length > 1) return linesPreview(a, b);
  return changePreview(a, b);
}
