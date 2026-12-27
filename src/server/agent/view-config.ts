import { z } from "zod";
import type { Property } from "@prisma/client";
import {isCanvas, maxAcross, maxWidgets, maxCustomSource, newCanvas, readCanvas, widgetFieldSupported, widgetKinds, type DesktopViewType} from "@/lib/dashboard";
import { createFormDraft, storeFormSchema } from "@/lib/form-builder";
import { isChoiceQuestion, validateFormSchema, type FormField } from "@/lib/form-view";
import { orderedConditions } from "@/lib/form-questions";
import { primaryColumn } from "@/lib/database-primary";
import { FILTER_OPERATORS, normalizeViewConfig, type ViewConfig } from "@/lib/database-query";
import { deserializeLayout, mergeLayout, serializeLayout } from "@/lib/column-layout";
import { TAG_PALETTE } from "@/lib/design-tokens";
import { mapField } from "@/lib/map-view";
import { timelineScales } from "@/lib/calendar-schedule";
import {
  chartFields,
  chartFunctions,
  chartKinds,
  chartMeasures,
  chartPeriods,
  chartSizes,
  chartSorts,
} from "@/lib/chart-options";
import { asObject, check, str, type Args } from "./common";
import { optionId, propertyByName } from "./cells";

const ref = z.string().trim().min(1).max(100);
const flag = z.boolean().optional();
const filter = z.strictObject({
  propertyId: ref,
  operator: z.enum(FILTER_OPERATORS),
  value: z.union([z.string().max(1000), z.number()]).optional(),
});
const question = z.strictObject({
  propertyId: ref,
  label: z.string().trim().min(1).max(200).optional(),
  required: flag,
  help: z.string().max(500).optional(),
  longAnswer: flag,
  dropdown: flag,
  maxSelections: z.int().positive().max(1000).nullable().optional(),
  showIf: z.strictObject({ propertyId: ref, optionId: ref }).nullable().optional(),
});
const formSettings = z.strictObject({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(500).optional(),
  submitLabel: z.string().max(40).optional(),
  confirmationTitle: z.string().max(200).optional(),
  successMessage: z.string().max(200).optional(),
  buttonColor: z.enum(TAG_PALETTE).optional(),
  allowAnother: flag,
  accepting: flag,
  fields: z
    .array(z.union([question, ref]))
    .min(1)
    .max(150)
    .optional(),
});
const schedule = z.strictObject({
  propertyId: ref.optional(),
  endPropertyId: ref.nullable().optional(),
  calendar: z.enum(["month", "week"]).optional(),
  scale: z.enum(timelineScales).optional(),
  hideIcon: flag,
  showTable: flag,
  wrap: flag,
});
const chart = z.strictObject({
  axis: ref.optional(),
  value: ref.nullable().optional(),
  split: ref.nullable().optional(),
  period: z.enum(chartPeriods).optional(),
  height: z.enum(chartSizes).optional(),
  palette: z.enum(["auto", "colorful", ...TAG_PALETTE]).optional(),
  sort: z.enum(chartSorts).optional(),
  omitZeros: flag,
  omitEmpty: flag,
  cumulative: flag,
  legend: flag,
  grid: flag,
  names: flag,
  labels: flag,
  percent: flag,
  smooth: flag,
  gradient: flag,
  center: flag,
  byValue: flag,
});
const canvas = z.discriminatedUnion("kind", [
  z.strictObject({
    kind:z.literal("FEED"), byline:z.boolean().optional(), icon:z.boolean().optional(),
    wrap:z.boolean().optional(), limit:z.union([z.literal(10),z.literal(25),z.literal(50),z.literal(100)]).optional(),
  }),
  z.strictObject({
    kind:z.literal("DASHBOARD"),
    rows:z.array(z.strictObject({
      height:z.number().int().min(148).max(840).optional(),
      items:z.array(z.strictObject({
        id:z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).optional(),
        kind:z.enum(widgetKinds),
        viewId:ref.optional(), propertyId:ref.optional(),
        title:z.string().max(100).optional(), search:z.string().max(200).optional(),
        width:z.number().min(1).max(10000).optional(),
      })).min(1).max(maxAcross),
    })).max(maxWidgets),
  }),
  z.strictObject({
    kind:z.literal("CUSTOM"), html:z.string().max(maxCustomSource).optional(), fields:z.array(ref).max(24).optional(),
  }),
]);
const settings = z.strictObject({
  canvas:canvas.optional(),
  description: z.string().max(500).optional(),
  openPagesIn: z.enum(["side", "center", "page"]).optional(),
  sorts: z
    .array(z.strictObject({ propertyId: ref, direction: z.enum(["asc", "desc"]) }))
    .max(30)
    .optional(),
  filters: z.array(filter).max(50).optional(),
  filterMode: z.enum(["and", "or"]).optional(),
  visiblePropertyIds: z.array(ref).max(200).optional(),
  columnOrder: z.array(ref).max(200).optional(),
  widths: z.record(ref, z.number().int().min(80).max(800)).optional(),
  groupByPropertyId: ref.nullable().optional(),
  laneBy: ref.nullable().optional(),
  colorColumns: flag,
  hideEmptyGroups: flag,
  freezeFirstColumn: flag,
  rowHeight: z.enum(["short", "medium", "tall"]).optional(),
  cardSize: z.enum(["small", "medium", "large"]).optional(),
  previewPropertyId: ref.nullable().optional(),
  gallery: z
    .strictObject({
      source: z.enum(["cover", "auto", "content", "none"]).optional(),
      fit: flag,
      hideTitle: flag,
      hideIcon: flag,
      wrap: flag,
    })
    .optional(),
  list: z
    .strictObject({ hideIcon: flag, wrap: flag, density: z.enum(["compact", "comfortable"]).optional() })
    .optional(),
  schedule: schedule.optional(),
  datePropertyId: ref.optional(),
  placePropertyId: ref.optional(),
  chart: chart.optional(),
  chartType: z.enum(chartKinds).optional(),
  chartAggregate: ref.optional(),
  form: formSettings.optional(),
});

type Context = { id: string; name: string; databaseId: string; type: DesktopViewType; properties: Property[] };

function formConfig(ctx: Context, original: unknown, input: z.infer<typeof formSettings>) {
  const form = createFormDraft(ctx.properties, original, {
    id: ctx.id,
    databaseId: ctx.databaseId,
    title: ctx.name,
  });
  const { fields, ...patch } = input;
  if (fields) {
    const result: FormField[] = [];
    const used = new Set<string>();
    for (const entry of fields) {
      const item = typeof entry === "string" ? { propertyId: entry } : entry;
      const { propertyId, maxSelections, showIf, ...updates } = item;
      const p = propertyByName(ctx.properties, propertyId);
      const existing = form.fields.find((f) => f.propertyId === p.id);
      check(
        existing && !used.has(p.id),
        "Use each editable question once. Create missing properties with add_property first.",
      );
      used.add(p.id);
      const next: FormField = { ...existing, ...updates, propertyId: p.id, hidden: false };
      if (updates.label !== undefined) next.syncName = updates.label === p.name;
      if (next.longAnswer) check(p.type === "TEXT", "Long answers require a Text question.");
      if (next.dropdown) check(isChoiceQuestion(p.type), "Dropdowns require a multiple choice question.");
      if (maxSelections != null)
        check(["MULTI_SELECT", "PEOPLE"].includes(p.type), "Choose a multi-select or people question.");
      if (maxSelections !== undefined) next.maxSelections = maxSelections ?? undefined;
      if (showIf === null) delete next.showIf;
      else if (showIf) {
        const parent = propertyByName(ctx.properties, showIf.propertyId);
        check(isChoiceQuestion(parent.type), "A condition must reference a multiple choice question.");
        next.showIf = { propertyId: parent.id, optionId: optionId(parent, showIf.optionId) };
      }
      result.push(next);
    }
    check(
      orderedConditions(result),
      "A follow-up must come after its trigger. Set showIf to null to remove a condition.",
    );
    form.fields = [
      ...result,
      ...form.fields.filter((f) => !used.has(f.propertyId)).map((f) => ({ ...f, hidden: true, required: false })),
    ];
  }
  // Persist only display and binding choices. Live type and property config are
  // resolved by the form renderer and both submit actions on every request.
  const stored = storeFormSchema({ ...form, ...patch, id: ctx.id, databaseId: ctx.databaseId });
  check(validateFormSchema(stored, { properties: ctx.properties }).ok, "Choose at least one answerable property.");
  return stored;
}

/** Convert friendly names to scoped ids and validate before the database write.
 * Never report a change the desktop renderer would discard. */
export function configureView(ctx: Context, existing: unknown, raw: unknown): ViewConfig {
  const parsed = settings.safeParse(raw === undefined ? {} : raw);
  check(
    parsed.success,
    parsed.success
      ? ""
      : "Unsupported view option: " +
          parsed.error.issues
            .map((issue) => issue.path.join(".") + " " + issue.message)
            .join("; ")
            .slice(0, 350),
  );
  const input = parsed.data;
  const { type, properties } = ctx;
  const field = (name: string) => propertyByName(properties, name);
  const ids = (names: string[]) => {
    const list = names.map((name) => field(name).id);
    check(new Set(list).size === list.length, "List a property only once.");
    return list;
  };
  const before = normalizeViewConfig(existing);
  const out: Args = { ...before, ...input };
  const layout=input.canvas;
  check(!layout || layout.kind===type,"Choose a matching viewType for the canvas.");
  if (!isCanvas(type)) delete out.canvas;
  else {
    const base=before.canvas?.kind===type ? before.canvas : newCanvas(type);
    if (!layout) out.canvas=base;
    else if (layout.kind==="FEED") out.canvas=readCanvas({...base,...layout});
    else if (layout.kind==="CUSTOM" && base.kind==="CUSTOM") {
      const fields=layout.fields ? ids(layout.fields) : base.fields;
      check(!fields.includes(primaryColumn(properties)?.id ?? ""), "Titles are already available. Choose only additional properties.");
      out.canvas=readCanvas({kind:type,html:layout.html ?? base.html,fields});
    } else if (layout.kind==="DASHBOARD") {
      const rows=layout.rows.map((row,r)=>({...row,items:row.items.map((widget,c)=>{
        const p=widget.propertyId ? field(widget.propertyId) : undefined;
        if (p) {
          check(widgetFieldSupported(widget.kind,p.type)&&p.id!==primaryColumn(properties)?.id,"Choose a compatible widget field.");
        }
        return {...widget,id:widget.id??("cell_"+r+"_"+c),propertyId:p?.id};
      })}));
      out.canvas=readCanvas({kind:type,rows});
    }
    check(out.canvas,"Invalid canvas. Use unique widget ids, up to 12 widgets and up to 4 per row.");
  }
  if (input.filters) {
    delete out.filterTree;
    delete out.filterBuilder;
    out.filters = input.filters.map((filter) => {
      const property = field(filter.propertyId);
      const unary = ["checked", "unchecked", "is_empty", "is_not_empty"].includes(filter.operator);
      check(unary || filter.value !== undefined, "A filter needs a value.");
      let value = filter.value == null ? undefined : String(filter.value);
      if (value && isChoiceQuestion(property.type) && ["is", "is_not"].includes(filter.operator)) {
        const options = asObject(property.config).options;
        const resolved = Array.isArray(options) && options.map(asObject).find((o) => o.id === value);
        if (resolved) value = str(resolved.name);
      }
      return { propertyId: property.id, operator: filter.operator, ...(unary ? {} : { value }) };
    });
  }
  if (input.sorts) {
    const ordered = ids(input.sorts.map((s) => s.propertyId));
    out.sorts = input.sorts.map((s, i) => ({ ...s, propertyId: ordered[i] }));
  }
  if (input.visiblePropertyIds || input.columnOrder || input.widths) {
    const all = properties.map((p) => p.id);
    const layout = mergeLayout(deserializeLayout(before.columnLayout), all);
    if (input.columnOrder) {
      const first = ids(input.columnOrder);
      layout.order = [...first, ...layout.order.filter((id) => !first.includes(id))];
    }
    if (input.visiblePropertyIds) {
      const visible = new Set(ids(input.visiblePropertyIds));
      const primary = primaryColumn(properties)?.id;
      layout.hidden = Object.fromEntries(
        all.filter((id) => id !== primary && !visible.has(id)).map((id) => [id, true]),
      );
      out.visiblePropertyIds = layout.order.filter((id) => id !== primary && visible.has(id));
    }
    for (const [key, width] of Object.entries(input.widths ?? {})) layout.widths[field(key).id] = width;
    out.columnLayout = serializeLayout(layout);
  }
  if (input.groupByPropertyId) {
    const group = field(input.groupByPropertyId);
    if (type === "BOARD") check(isChoiceQuestion(group.type), "A board groups by Status, Select or Multi-select.");
    out.groupByPropertyId = group.id;
  }
  if (type === "BOARD" && !out.groupByPropertyId)
    out.groupByPropertyId = properties.find((p) => isChoiceQuestion(p.type))?.id;
  if (input.groupByPropertyId !== undefined && before.groupByPropertyId !== out.groupByPropertyId) {
    delete out.groupOrder;
    delete out.visibleGroups;
    delete out.wipLimits;
  }
  if (input.laneBy) {
    const p = field(input.laneBy);
    check(
      type === "BOARD" && isChoiceQuestion(p.type) && p.id !== out.groupByPropertyId,
      "Choose a different choice field for a subgroup.",
    );
    out.laneBy = p.id;
  }
  if (input.gallery || input.cardSize || input.previewPropertyId) {
    check(type === "GALLERY" || type === "BOARD", "Use card settings for a board or gallery.");
    out.gallery = { ...before.gallery, ...input.gallery };
    if (input.previewPropertyId) {
      const p = field(input.previewPropertyId);
      check(["FILES", "URL"].includes(p.type), "Choose a file or URL property.");
      out.previewPropertyId = p.id;
    } else if (input.gallery?.source) delete out.previewPropertyId;
  }
  if (input.list) {
    check(type === "LIST", "Use list settings for a list view.");
    out.list = { ...before.list, ...input.list };
  }
  if (input.placePropertyId || type === "MAP") {
    check(type === "MAP", "Choose a map view.");
    const place = input.placePropertyId ? field(input.placePropertyId) : mapField(properties, before.placePropertyId);
    check(place && place.type === "PLACE", "Choose a Place property.");
    out.placePropertyId = place.id;
  }
  if (input.schedule || input.datePropertyId || type === "CALENDAR" || type === "TIMELINE") {
    check(type === "CALENDAR" || type === "TIMELINE", "Choose a calendar or timeline view.");
    const data = { ...before.schedule, ...input.schedule };
    const start =
      input.schedule?.propertyId ??
      input.datePropertyId ??
      data.propertyId ??
      properties.find((p) => p.type === "DATE")?.id;
    check(start && field(start).type === "DATE", "Choose a Date column or create one first.");
    data.propertyId = field(start).id;
    if (data.endPropertyId) {
      const end = field(data.endPropertyId);
      check(
        type === "TIMELINE" && end.type === "DATE" && end.id !== data.propertyId,
        "The end date needs a different timeline Date column.",
      );
      data.endPropertyId = end.id;
    }
    out.schedule = data;
  }

  if (input.chart || input.chartType || input.chartAggregate) {
    check(type === "CHART", "Choose a chart view.");
    const next = { ...before.chart, ...input.chart };
    for (const key of ["axis", "value", "split"] as const) {
      const target = next[key];
      if (!target || (key === "axis" && target === "all")) continue;
      const p = field(target);
      check((key === "value" ? chartMeasures : chartFields).includes(p.type), "Unsupported chart property.");
      next[key] = p.id;
    }
    const kind = input.chartType ?? before.chartType;
    if (["donut", "pie", "number"].includes(kind ?? "")) {
      check(!input.chart?.split, "This chart does not support a second axis.");
      delete next.split;
    }
    check(!next.split || next.split !== next.axis, "Choose a different property for the second axis.");
    if (input.chartAggregate === "count") delete next.value;
    if (input.chartAggregate && input.chartAggregate !== "count") {
      check(
        next.value && chartFunctions(field(next.value).type).some((fn) => fn.id === input.chartAggregate),
        "Choose a compatible aggregate and chart.value property, or use count.",
      );
    } else if (input.chart?.value !== undefined && !input.chartAggregate) {
      out.chartAggregate = next.value ? (field(next.value).type === "NUMBER" ? "sum" : "countValues") : "count";
    }
    if (
      next.axis !== before.chart?.axis ||
      next.split !== before.chart?.split ||
      next.period !== before.chart?.period
    )
      delete next.hidden;
    out.chart = next;
  }
  if (input.form || type === "FORM") {
    check(type === "FORM", "Choose a form view.");
    if (input.filters || input.sorts) check(false, "A form collects answers. Apply filters and sorts to a table.");
    out.form = formConfig(ctx, before.form, input.form ?? {});
  }
  return normalizeViewConfig(out);
}
