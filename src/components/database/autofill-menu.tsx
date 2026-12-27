"use client";

import { hasAutofill } from "@/lib/property-autofill";
import {
  Check,
  Sparkles,
  CheckSquare,
  ChevronRight,
  Columns2,
  SquareDashed,
  Play,
} from "lucide-react";
import {
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { autofillOptions, type AutofillPlan } from "@/lib/autofill-batch";
import type { DBRow, DBProperty } from "./database-types";

export function AutofillMenu({
  rows,
  property,
  selected,
  busy,
  locale,
  primaryId,
  configure,
  run,
}: {
  rows: DBRow[];
  property: DBProperty;
  selected: ReadonlySet<string>;
  busy?: boolean;
  locale: string;
  primaryId?: string;
  configure?: () => void;
  run: (plan: AutofillPlan) => void;
}) {
  const zh = locale.startsWith("zh");
  const setup = configure && (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={busy}>
        <Sparkles size={16} aria-hidden />
        {zh ? "AI 自动填充" : "AI autofill"}
        <ChevronRight aria-hidden />
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="db-column-menu min-w-52">
        <DropdownMenuItem onSelect={configure}>
          <Sparkles size={16} aria-hidden />
          {zh ? "基础" : "Basic"}
          {hasAutofill(property) && <Check size={15} aria-hidden />}
        </DropdownMenuItem>
        <div className="text-xs text-muted px-2.5 pt-1 pb-1.5 leading-4 max-w-52">
          {zh
            ? "从当前页面提取摘要、翻译内容或选择标签。"
            : "Summarize, translate or tag using this page."}
        </div>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
  if (!hasAutofill(property)) return setup;
  const options = autofillOptions(rows, selected, property, primaryId);
  const actions = [
    {
      icon: CheckSquare,
      label: zh ? "选中的页面" : "Selected pages",
      plan: options.selected,
    },
    {
      icon: SquareDashed,
      label: zh ? "仅空白单元格" : "Empty cells only",
      plan: options.empty,
    },
    {
      icon: Columns2,
      label: zh ? "视图中可见的页面" : "Visible pages",
      plan: options.view,
    },
  ];
  if (!options.view.config.prompt) return setup ?? null;
  return (
    <>
      {setup}
      <DropdownMenuSub>
        <DropdownMenuSubTrigger disabled={busy || !options.view.cells.length}>
          <Play size={16} aria-hidden />
          {busy
            ? zh
              ? "正在自动填充…"
              : "Filling…"
            : zh
              ? "运行 AI 自动填充"
              : "Run AI autofill"}
          <ChevronRight aria-hidden className="ms-auto" />
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="db-column-menu min-w-52">
          {actions.map(({ icon: Icon, label, plan }) => (
            <DropdownMenuItem
              key={label}
              disabled={!plan.cells.length}
              onSelect={() => run(plan)}
            >
              <Icon size={16} aria-hidden />
              {label}
              <span className="ml-auto pl-3 text-xs text-muted tabular-nums">
                {plan.cells.length}
              </span>
            </DropdownMenuItem>
          ))}
          <div className="text-xs text-muted px-2.5 pt-1.5 pb-1 leading-4 max-w-56">
            {zh
              ? "每页调用一次模型。已填写的值可撤销。"
              : "One model call per page. You can undo the results."}
          </div>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  );
}
