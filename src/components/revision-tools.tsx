"use client";

import {
  Check,
  ChevronDown,
  ChevronUp,
  MoreHorizontal,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import type { RevisionGrouping } from "@/lib/revision-navigation";

export function RevisionGroupPicker({
  value,
  change,
  zh,
  disabled,
}: {
  value: RevisionGrouping;
  change: (next: RevisionGrouping) => void;
  zh: boolean;
  disabled: boolean;
}) {
  const bookmarks = zh ? "书签" : "Bookmarks";
  const short =
    value === "bookmarks"
      ? bookmarks
      : value === 60
        ? zh
          ? "1 小时"
          : "1h"
        : value + (zh ? " 分钟" : "m");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="rev-group-picker focus-ring"
          disabled={disabled}
        >
          {value !== "bookmarks" && <span>{zh ? "分组间隔" : "Group by"}</span>}
          {short}
          <ChevronDown aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="rev-group-menu"
        align="start"
        sideOffset={4}
      >
        <DropdownMenuLabel>
          {zh ? "按以下方式分组" : "Group changes by"}
        </DropdownMenuLabel>
        {([1, 15, 60, "bookmarks"] as const).map((n) => (
          <DropdownMenuItem key={n} onSelect={() => change(n)}>
            {n === "bookmarks"
              ? bookmarks
              : n === 60
                ? zh
                  ? "1 小时"
                  : "1 hour"
                : zh
                  ? n + " 分钟"
                  : n === 1
                    ? "1 minute"
                    : "15 minutes"}
            {value === n && <Check className="ms-auto size-4" aria-hidden />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type Options = {
  zh: boolean;
  disabled: boolean;
  canCompare: boolean;
  compare: boolean;
  comparing: (value: boolean) => void;
  highlight: boolean;
  highlighting: (value: boolean) => void;
  diffOnly: boolean;
  only: (value: boolean) => void;
  markup: boolean;
  showMarkup: (value: boolean) => void;
  refresh: () => void;
  showTasks?: () => void;
  tasks: boolean;
  model?: string;
};
export function RevisionOptions({
  zh,
  disabled,
  canCompare,
  compare,
  comparing,
  highlight,
  highlighting,
  diffOnly,
  only,
  markup,
  showMarkup,
  refresh,
  showTasks,
  tasks,
  model,
}: Options) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="rev-icon focus-ring"
          aria-label={zh ? "版本选项" : "Version options"}
          disabled={disabled}
        >
          <MoreHorizontal aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="rev-more-menu">
        {!tasks && (
          <>
            {model && <DropdownMenuLabel>{model}</DropdownMenuLabel>}
            {canCompare && (
              <>
                <DropdownMenuCheckboxItem
                  checked={compare}
                  onCheckedChange={comparing}
                >
                  {zh ? "与当前版本比较" : "Compare with current"}
                </DropdownMenuCheckboxItem>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuCheckboxItem
              checked={highlight}
              onCheckedChange={highlighting}
            >
              {zh ? "高亮更改" : "Highlight changes"}
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem
              disabled={!highlight}
              checked={markup && highlight}
              onCheckedChange={showMarkup}
            >
              {zh ? "显示文字增删" : "Show text edits"}
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem
              disabled={!highlight}
              checked={diffOnly && highlight}
              onCheckedChange={only}
            >
              {zh ? "只看修改" : "Changes only"}
            </DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
          </>
        )}
        {showTasks && (
          <DropdownMenuItem onSelect={showTasks}>
            <Sparkles aria-hidden />
            {tasks
              ? zh
                ? "所有版本"
                : "All versions"
              : zh
                ? "AI 更改"
                : "AI edits"}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={refresh}>
          <RefreshCw aria-hidden />
          {zh ? "刷新版本历史" : "Refresh history"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function RevisionNavigator({
  zh,
  pos,
  total,
  move,
}: {
  zh: boolean;
  pos: number;
  total: number;
  move: (index: number) => void;
}) {
  if (!total) return null;
  return (
    <div
      className="rev-navigator"
      role="group"
      aria-label={zh ? "浏览更改" : "Browse changes"}
    >
      <span aria-live="polite" aria-atomic="true">
        {pos + 1} / {total}
        {zh ? " 处更改" : total === 1 ? " change" : " changes"}
      </span>
      <button
        className="rev-icon focus-ring"
        type="button"
        disabled={pos === 0}
        onClick={() => move(pos - 1)}
        aria-label={zh ? "上一处更改" : "Previous change"}
      >
        <ChevronUp aria-hidden />
      </button>
      <button
        className="rev-icon focus-ring"
        type="button"
        disabled={pos === total - 1}
        onClick={() => move(pos + 1)}
        aria-label={zh ? "下一处更改" : "Next change"}
      >
        <ChevronDown aria-hidden />
      </button>
    </div>
  );
}
