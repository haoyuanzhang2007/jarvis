"use client";
import { sendChatPrompt } from "@/components/topbar/chat-bridge";
import { Sparkles } from "lucide-react";
import { useRef, useState, type PointerEvent } from "react";
import dynamic from "next/dynamic";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Ellipsis,
  GripVertical,
  Hash,
  LayoutDashboard,
  Plus,
  Redo2,
  Trash2,
  Undo2,
} from "lucide-react";
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  isWidgetKind,
  maxAcross,
  maxWidgets,
  placeWidget,
  resizeRow,
  widgetCount,
  widgetKinds,
  type Dashboard,
  type Slot,
  type ViewCanvas,
  type Widget,
  type WidgetKind,
  type WidgetRow,
} from "@/lib/dashboard";
import { viewName, ViewIcon } from "./view-kinds";
import { DashboardWidget, widgetFields } from "./dashboard-widget";
import type { DBProperty, DBRow, DBView } from "./database-types";
import "./database-canvas.css";

const Custom = dynamic(() => import("./custom-database-view"), { ssr: false });

export type CanvasProps = {
  config: ViewCanvas;
  rows: DBRow[];
  views: readonly DBView[];
  properties: DBProperty[];
  locale: string;
  workspaceSlug: string;
  partial: boolean;
  computed: (row: DBRow, p: DBProperty) => string | undefined;
  open: (row: DBRow) => void;
  select: (id: string) => void;
  save?: (config: ViewCanvas) => void;
};

type Move = { kind: "move"; id: string; slot?: Slot };
type Resize = {
  kind: "resize";
  index: number;
  column?: number;
  origin: number;
  size: number;
  row?: WidgetRow;
};
type Gesture = Move | Resize;
type History = {
  past: WidgetRow[][];
  current: WidgetRow[];
  future: WidgetRow[][];
};
type Direction = "up" | "down" | "left" | "right";

function slotAt(
  root: HTMLElement,
  x: number,
  y: number,
  rows: WidgetRow[],
  id: string,
): Slot | undefined {
  const bounds = root.getBoundingClientRect();
  if (
    x < bounds.left - 6 ||
    x > bounds.right + 6 ||
    y < bounds.top - 24 ||
    y > bounds.bottom + 24
  )
    return;
  const targets = root.querySelectorAll<HTMLElement>("[data-dc-row]");
  for (let r = 0; r < targets.length; r++) {
    const rect = targets[r].getBoundingClientRect();
    if (y < rect.top + 20) return { row: r };
    if (y >= rect.bottom - 20) continue;
    const items = rows[r].items;
    if (items.length >= maxAcross && !items.some((w) => w.id === id)) return;
    const columns =
      targets[r].querySelectorAll<HTMLElement>("[data-dc-widget]");
    let column = 0;
    for (const card of columns) {
      const box = card.getBoundingClientRect();
      if (x < box.left + box.width / 2) break;
      column++;
    }
    return { row: r, column };
  }
  return { row: rows.length };
}
function label(kind: WidgetKind, locale: string) {
  return kind === "COUNT"
    ? locale.startsWith("zh")
      ? "数字"
      : "Number"
    : viewName(kind, locale);
}
function Icon({ type }: { type: WidgetKind }) {
  return type === "COUNT" ? <Hash size={16} /> : <ViewIcon type={type} />;
}
function neighbor(
  rows: WidgetRow[],
  r: number,
  c: number,
  d: Direction,
): Slot | undefined {
  if (d === "left") return c > 0 ? { row: r, column: c - 1 } : undefined;
  if (d === "right")
    return c + 1 < rows[r].items.length ? { row: r, column: c + 2 } : undefined;
  const above = d === "up";
  const other = r + (above ? -1 : 1);
  if (rows[r].items.length > 1) {
    if (rows[other]?.items.length < maxAcross)
      return { row: other, column: Math.min(c, rows[other].items.length) };
    return { row: r + (above ? 0 : 1) };
  }
  if (!rows[other]) return;
  if (rows[other].items.length < maxAcross)
    return { row: other, column: rows[other].items.length };
  return { row: r + (above ? -1 : 2) };
}

function DashboardView({
  config,
  save,
  ...data
}: CanvasProps & { config: Dashboard }) {
  const { locale, views, properties, partial, select } = data;
  const zh = locale.startsWith("zh");
  const container = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<History>();
  const [gesture, setGesture] = useState<Gesture>();
  const editing = save && draft;
  const rows = editing ? editing.current : config.rows;
  const count = widgetCount(rows);
  const sources = views.filter((v) => isWidgetKind(v.type));
  const drop = gesture?.kind === "move" ? gesture.slot : undefined;

  function commit(next: WidgetRow[]) {
    setDraft((old) =>
      old && old.current !== next
        ? {
            past: [...old.past.slice(-39), old.current],
            current: next,
            future: [],
          }
        : old,
    );
  }
  function add(kind: WidgetKind, viewId?: string) {
    const last = rows[rows.length - 1];
    const slot =
      last && last.items.length < maxAcross
        ? { row: rows.length - 1, column: last.items.length }
        : { row: rows.length };
    commit(
      placeWidget(
        rows,
        { id: crypto.randomUUID(), width: 100, kind, viewId },
        slot,
      ),
    );
  }
  function patch(id: string, change: Partial<Widget> | null) {
    commit(
      rows
        .map((row) => ({
          ...row,
          items: row.items.flatMap((w) =>
            w.id === id ? (change ? [{ ...w, ...change }] : []) : [w],
          ),
        }))
        .filter((r) => r.items.length),
    );
  }
  function replaceRow(i: number, row: WidgetRow) {
    commit(rows.map((v, j) => (i === j ? row : v)));
  }
  function resize(handle: Resize, event: PointerEvent) {
    const row = rows[handle.index];
    if (handle.column === undefined)
      return {
        ...row,
        height: Math.min(
          840,
          Math.max(148, Math.round(row.height + event.clientY - handle.origin)),
        ),
      };
    return resizeRow(
      row,
      handle.column,
      (event.clientX - handle.origin) / handle.size,
    );
  }
  function handlers(action: Move | Omit<Resize, "size" | "origin">) {
    return {
      onPointerDown(event: PointerEvent<HTMLButtonElement>) {
        if (!event.isPrimary || event.button !== 0 || !container.current)
          return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        const size = container.current.getBoundingClientRect().width;
        if (action.kind === "move") setGesture(action);
        else
          setGesture({
            ...action,
            size,
            origin: action.column === undefined ? event.clientY : event.clientX,
          });
      },
      onPointerMove(event: PointerEvent<HTMLButtonElement>) {
        if (
          !gesture ||
          !container.current ||
          !event.currentTarget.hasPointerCapture(event.pointerId)
        )
          return;
        if (gesture.kind === "resize")
          setGesture({ ...gesture, row: resize(gesture, event) });
        else {
          const slot = slotAt(
            container.current,
            event.clientX,
            event.clientY,
            rows,
            gesture.id,
          );
          if (
            gesture.slot?.row !== slot?.row ||
            gesture.slot?.column !== slot?.column
          )
            setGesture({ ...gesture, slot });
        }
      },
      onPointerUp(event: PointerEvent<HTMLButtonElement>) {
        if (
          !gesture ||
          !container.current ||
          !event.currentTarget.hasPointerCapture(event.pointerId)
        )
          return;
        if (gesture.kind === "resize") {
          if (gesture.row) replaceRow(gesture.index, resize(gesture, event));
        } else if (gesture.slot) {
          const slot = slotAt(
            container.current,
            event.clientX,
            event.clientY,
            rows,
            gesture.id,
          );
          if (slot) commit(placeWidget(rows, gesture.id, slot));
        }
        setGesture(undefined);
      },
      onLostPointerCapture: () => setGesture(undefined),
      onPointerCancel: () => setGesture(undefined),
    };
  }
  const adjust = zh ? "调整列宽" : "Resize column",
    height = zh ? "调整行高" : "Resize row";
  const full = count >= maxWidgets;
  return (
    <section className="db-canvas" data-edit={!!editing || undefined}>
      <div className="dc-tools">
        <span role="status">
          {partial ? (zh ? "仅统计已加载记录" : "Loaded records only") : null}
          {editing ? ` ${count} / ${maxWidgets}` : null}
        </span>
        {save && !editing && (
          <button
            type="button"
            className="dc-action"
            onClick={() =>
              sendChatPrompt(
                zh
                  ? "请根据当前数据库的实际字段和视图，直接调整这个仪表盘。我的需求是"
                  : "Update this dashboard using the existing database properties and views. I want ",
              )
            }
          >
            <Sparkles size={15} />
            {zh ? "用 AI 编辑" : "Edit with AI"}
          </button>
        )}
        {save &&
          (editing ? (
            <>
              <button
                type="button"
                className="dc-action"
                disabled={!editing.past.length}
                aria-label={zh ? "撤销" : "Undo"}
                onClick={() =>
                  setDraft({
                    current: editing.past.at(-1)!,
                    past: editing.past.slice(0, -1),
                    future: [rows, ...editing.future],
                  })
                }
              >
                <Undo2 size={15} />
              </button>
              <button
                type="button"
                className="dc-action"
                disabled={!editing.future.length}
                aria-label={zh ? "重做" : "Redo"}
                onClick={() =>
                  setDraft({
                    current: editing.future[0],
                    past: [...editing.past, rows],
                    future: editing.future.slice(1),
                  })
                }
              >
                <Redo2 size={15} />
              </button>
              <Popover>
                <PopoverTrigger asChild>
                  <button type="button" className="dc-action" disabled={full}>
                    <Plus size={15} />
                    {zh ? "添加组件" : "Add widget"}
                    <ChevronDown size={13} />
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  align="end"
                  className="dc-menu"
                  onOpenAutoFocus={(event) => event.preventDefault()}
                >
                  <strong>{zh ? "新建组件" : "New widget"}</strong>
                  <div className="dc-kinds">
                    {widgetKinds.map((kind) => (
                      <PopoverClose asChild key={kind}>
                        <button
                          type="button"
                          className="dc-action"
                          onClick={() => add(kind)}
                        >
                          <Icon type={kind} />
                          {label(kind, locale)}
                        </button>
                      </PopoverClose>
                    ))}
                  </div>
                  {!!sources.length && (
                    <strong>{zh ? "现有视图" : "Existing views"}</strong>
                  )}
                  {sources.map((v) => (
                    <PopoverClose asChild key={v.id}>
                      <button
                        type="button"
                        className="dc-action"
                        onClick={() => {
                          if (isWidgetKind(v.type)) add(v.type, v.id);
                        }}
                      >
                        <ViewIcon type={v.type} />
                        {v.name}
                      </button>
                    </PopoverClose>
                  ))}
                </PopoverContent>
              </Popover>
              <button
                type="button"
                className="dc-action"
                onClick={() => setDraft(undefined)}
              >
                {zh ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                className="dc-action primary"
                onClick={() => {
                  save({ kind: "DASHBOARD", rows });
                  setDraft(undefined);
                }}
              >
                <Check size={16} />
                {zh ? "完成" : "Done"}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="dc-action"
              onClick={() => setDraft({ past: [], current: rows, future: [] })}
            >
              <LayoutDashboard size={15} />
              {zh ? "编辑布局" : "Edit layout"}
            </button>
          ))}
      </div>
      <div className="dc-scroller">
        <div
          ref={container}
          className="dc-body"
          style={{
            minWidth: Math.max(0, ...rows.map((r) => r.items.length)) * 190,
          }}
        >
          {rows.map((saved, r) => {
            const row =
              gesture?.kind === "resize" && gesture.index === r && gesture.row
                ? gesture.row
                : saved;
            const boundary = drop?.column === undefined ? drop?.row : undefined;
            return (
              <div
                key={r}
                data-dc-row={r}
                className="dc-row"
                data-slot={
                  boundary === r
                    ? "top"
                    : boundary === rows.length && r === rows.length - 1
                      ? "bottom"
                      : undefined
                }
                style={{
                  height: row.height,
                  gridTemplateColumns: row.items
                    .map((w) => `minmax(0,${w.width}fr)`)
                    .join(" "),
                }}
              >
                {saved.items.map((widget, c) => {
                  const source = widget.viewId
                    ? views.find((v) => v.id === widget.viewId)
                    : undefined;
                  const name =
                    widget.title || source?.name || label(widget.kind, locale);
                  const col = drop?.row === r ? drop.column : undefined;
                  const fields = widgetFields(widget, properties);
                  const copySlot =
                    row.items.length < maxAcross
                      ? { row: r, column: c + 1 }
                      : { row: r + 1 };
                  return (
                    <article
                      key={widget.id}
                      className="dc-tile"
                      data-dc-widget={widget.id}
                      data-kind={widget.kind}
                      data-moving={
                        (gesture?.kind === "move" &&
                          gesture.id === widget.id) ||
                        undefined
                      }
                      data-slot={
                        col === c
                          ? "left"
                          : col === row.items.length &&
                              c === row.items.length - 1
                            ? "right"
                            : undefined
                      }
                    >
                      <header>
                        {editing && (
                          <button
                            type="button"
                            className="dc-action dc-grip"
                            aria-label={zh ? "移动组件" : "Move widget"}
                            {...handlers({ kind: "move", id: widget.id })}
                            onKeyDown={(event) => {
                              const dir = (
                                {
                                  ArrowUp: "up",
                                  ArrowDown: "down",
                                  ArrowLeft: "left",
                                  ArrowRight: "right",
                                } as const
                              )[
                                event.key as
                                  | "ArrowUp"
                                  | "ArrowDown"
                                  | "ArrowLeft"
                                  | "ArrowRight"
                              ];
                              if (!dir) return;
                              event.preventDefault();
                              const slot = neighbor(rows, r, c, dir);
                              if (slot)
                                commit(placeWidget(rows, widget.id, slot));
                            }}
                          >
                            <GripVertical size={16} />
                          </button>
                        )}
                        <Icon type={widget.kind} />
                        <strong title={name}>{name}</strong>
                        {source && !editing && (
                          <button
                            type="button"
                            className="dc-action"
                            aria-label={zh ? "打开源视图" : "Open source view"}
                            onClick={() => select(source.id)}
                          >
                            <ArrowUpRight size={16} />
                          </button>
                        )}
                        {editing && (
                          <Popover>
                            <PopoverTrigger asChild>
                              <button
                                type="button"
                                className="dc-action dc-widget-menu"
                                aria-label={zh ? "组件设置" : "Widget settings"}
                              >
                                <Ellipsis size={16} />
                              </button>
                            </PopoverTrigger>
                            <PopoverContent
                              align="end"
                              className="dc-menu"
                              onKeyDown={(event) => event.stopPropagation()}
                            >
                              <label>
                                {zh ? "组件名称" : "Widget name"}
                                <input
                                  maxLength={100}
                                  value={widget.title ?? ""}
                                  placeholder={
                                    source?.name || label(widget.kind, locale)
                                  }
                                  onChange={(event) =>
                                    patch(widget.id, {
                                      title: event.target.value,
                                    })
                                  }
                                />
                              </label>
                              <label>
                                {zh ? "筛选记录" : "Filter records"}
                                <input
                                  maxLength={200}
                                  value={widget.search ?? ""}
                                  placeholder={zh ? "搜索…" : "Search…"}
                                  onChange={(event) =>
                                    patch(widget.id, {
                                      search: event.target.value,
                                    })
                                  }
                                />
                              </label>
                              {!!fields.length && (
                                <label>
                                  {widget.kind === "COUNT"
                                    ? zh
                                      ? "计算"
                                      : "Calculate"
                                    : zh
                                      ? "属性"
                                      : "Property"}
                                  <select
                                    value={widget.propertyId ?? ""}
                                    onChange={(event) =>
                                      patch(widget.id, {
                                        propertyId:
                                          event.target.value || undefined,
                                      })
                                    }
                                  >
                                    <option value="">
                                      {widget.kind === "COUNT"
                                        ? zh
                                          ? "计数"
                                          : "Count"
                                        : zh
                                          ? "自动"
                                          : "Auto"}
                                    </option>
                                    {fields.map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.name}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              )}
                              <div className="dc-order">
                                {(
                                  [
                                    ["left", ArrowLeft],
                                    ["right", ArrowRight],
                                    ["up", ArrowUp],
                                    ["down", ArrowDown],
                                  ] as const
                                ).map(([d, Arrow], i) => {
                                  const slot = neighbor(rows, r, c, d);
                                  return (
                                    <PopoverClose key={d} asChild>
                                      <button
                                        type="button"
                                        className="dc-action"
                                        aria-label={
                                          zh
                                            ? ["左移", "右移", "上移", "下移"][
                                                i
                                              ]
                                            : "Move " + d
                                        }
                                        disabled={!slot}
                                        onClick={() => {
                                          if (slot)
                                            commit(
                                              placeWidget(
                                                rows,
                                                widget.id,
                                                slot,
                                              ),
                                            );
                                        }}
                                      >
                                        <Arrow size={16} />
                                      </button>
                                    </PopoverClose>
                                  );
                                })}
                              </div>
                              <PopoverClose asChild>
                                <button
                                  type="button"
                                  className="dc-action"
                                  disabled={full}
                                  onClick={() =>
                                    commit(
                                      placeWidget(
                                        rows,
                                        { ...widget, id: crypto.randomUUID() },
                                        copySlot,
                                      ),
                                    )
                                  }
                                >
                                  <Copy size={15} />
                                  {zh ? "复制组件" : "Duplicate widget"}
                                </button>
                              </PopoverClose>
                              <PopoverClose asChild>
                                <button
                                  type="button"
                                  className="dc-action"
                                  onClick={() => patch(widget.id, null)}
                                >
                                  <Trash2 size={15} />
                                  {zh ? "移除组件" : "Remove widget"}
                                </button>
                              </PopoverClose>
                            </PopoverContent>
                          </Popover>
                        )}
                      </header>
                      <div className="dc-content">
                        <DashboardWidget
                          {...data}
                          widget={widget}
                          source={source}
                        />
                      </div>
                      {editing && c + 1 < row.items.length && (
                        <button
                          type="button"
                          aria-label={adjust}
                          className="dc-divider"
                          {...handlers({ kind: "resize", index: r, column: c })}
                          onKeyDown={(event) => {
                            if (
                              ["ArrowLeft", "ArrowRight"].includes(event.key)
                            ) {
                              event.preventDefault();
                              replaceRow(
                                r,
                                resizeRow(
                                  row,
                                  c,
                                  event.key === "ArrowLeft" ? -0.04 : 0.04,
                                ),
                              );
                            }
                          }}
                        />
                      )}
                    </article>
                  );
                })}
                {editing && (
                  <button
                    type="button"
                    className="dc-bottom"
                    aria-label={height}
                    {...handlers({ kind: "resize", index: r })}
                    onKeyDown={(event) => {
                      if (["ArrowUp", "ArrowDown"].includes(event.key)) {
                        event.preventDefault();
                        replaceRow(r, {
                          ...row,
                          height: Math.min(
                            840,
                            Math.max(
                              148,
                              row.height + (event.key === "ArrowUp" ? -16 : 16),
                            ),
                          ),
                        });
                      }
                    }}
                  />
                )}
              </div>
            );
          })}
          {!rows.length && (
            <p className="dc-empty">{zh ? "暂无组件" : "No widgets"}</p>
          )}
        </div>
      </div>
    </section>
  );
}

export default function DatabaseCanvas(props: CanvasProps) {
  // Feed has its own small renderer and does not need the dashboard editor.
  if (props.config.kind === "FEED") return null;
  return props.config.kind === "CUSTOM" ? (
    <Custom {...props} config={props.config} />
  ) : (
    <DashboardView {...props} config={props.config} />
  );
}
