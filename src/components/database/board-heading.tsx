"use client";

import type { CSSProperties, PointerEvent } from "react";
import { ChevronLeft, ChevronRight, Ellipsis, EyeOff, Plus } from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Z } from "@/lib/design-tokens";
import { cn } from "@/lib/utils";
import type { BoardColumn } from "./board-groups";
import { optionInk, optionSurface } from "./database-types";
import type { WipStatus } from "@/lib/kanban-wip";

const wipStyle: Record<WipStatus, string> = {
  ok: "bg-surface-2 text-muted", at: "bg-warning-soft text-warning", over: "bg-danger-soft text-danger",
};

export function ColumnLabel({ column }: { column: BoardColumn }) {
  return (
    <span className="db-board-label" style={{ backgroundColor: optionSurface(column.color), color: optionInk(column.color) }}>
      <span aria-hidden />
      <span className="truncate font-medium" data-testid={`board-column-${column.key}`}>{column.label}</span>
    </span>
  );
}

export function columnColor(column: BoardColumn, enabled: boolean) {
  return { "--column-tint": enabled ? optionSurface(column.color) : "transparent" } as CSSProperties;
}

export function BoardHeading({
  zh, column, wip, order, add, disableAdd, hide, drag, move,
}: {
  zh: boolean;
  column: BoardColumn;
  wip?: { status: WipStatus; limit?: number; count: number };
  order: string[];
  add?: () => void;
  disableAdd?: boolean;
  hide?: () => void;
  drag: (event: PointerEvent<HTMLElement>) => void;
  move?: (target: string) => void;
}) {
  const index = order.indexOf(column.key);
  const label = column.label;
  const canMove = !!move && index >= 0 && order.length > 1;
  return (
    <div className="db-board-head" style={{ zIndex: Z.sticky }}>
      {canMove ? (
        <button type="button" className="db-board-reorder focus-ring"
          aria-label={`${zh ? "移动分组" : "Move group"} ${label}`}
          title={zh ? "拖动排序 · ⌥←→" : "Drag to reorder · ⌥←→"}
          onPointerDown={drag}
          onKeyDown={event => {
            if (!event.altKey || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
            event.preventDefault();
            event.stopPropagation();
            const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
            const to = order[index + ((event.key === "ArrowLeft") !== rtl ? -1 : 1)];
            if (to) move(to);
          }}>
          <ColumnLabel column={column} />
        </button>
      ) : <ColumnLabel column={column} />}
      <span data-testid={`board-count-${column.key}`} className="text-sm tabular-nums text-muted">{column.rows.length}</span>
      {wip?.limit !== undefined && (
        <span data-testid={`board-wip-${column.key}`} data-wip-status={wip.status}
          title={`${wip.count}/${wip.limit}`}
          className={cn("rounded-sm px-1 py-0.5 text-xs font-medium tabular-nums", wipStyle[wip.status])}>
          {wip.count}/{wip.limit}
        </span>
      )}
      <span className="ms-auto" />
      {hide && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label={`${zh ? "分组选项" : "Group options"} ${label}`}
              className="db-tool focus-ring"><Ellipsis /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canMove && <>
              <DropdownMenuItem disabled={!index} onSelect={() => move(order[index - 1])}>
                <ChevronLeft />{zh ? "向左移动" : "Move left"}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={index === order.length - 1} onSelect={() => move(order[index + 1])}>
                <ChevronRight />{zh ? "向右移动" : "Move right"}
              </DropdownMenuItem>
            </>}
            <DropdownMenuItem onSelect={hide}><EyeOff />{zh ? "隐藏分组" : "Hide group"}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {add && <button type="button" disabled={disableAdd} className="db-tool focus-ring"
        aria-label={`${zh ? "添加卡片" : "Add card"} · ${label}`} onClick={add}><Plus /></button>}
    </div>
  );
}
