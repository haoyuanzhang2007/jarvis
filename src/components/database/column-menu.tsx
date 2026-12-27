"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ArrowLeftToLine, ArrowRightToLine, Smile, Sparkles,
  ChevronRight,
  Columns2,
  EyeOff,
  Group,
  ListFilter,
  MoveHorizontal,
  Sigma,
  WrapText,
} from "lucide-react";
import {
  DropdownMenuItem as Item,
  DropdownMenuSeparator as Separator,
  DropdownMenuSub as Sub,
  DropdownMenuSubContent as SubContent,
  DropdownMenuSubTrigger as SubTrigger,
} from "@/components/ui/dropdown-menu";
import { t } from "@/lib/i18n";
import {
  operatorsFor,
  type FilterOperator,
  type ViewConfig,
} from "@/lib/database-query";
import { footerFunctionsForType } from "@/lib/footer-calculations";
import type { DBProperty } from "./database-types";
import {
  calculationLabel,
  columnSort,
  headerFilter,
  setHeaderFilter,
  wrapColumn,
} from "./column-actions";

type Props = {
  config: ViewConfig;
  locale: string;
  property: DBProperty;
  patch: (change: Partial<ViewConfig>) => void;
  close: () => void;
};
const opLabels: Record<FilterOperator, string> = {
  contains: "包含",
  does_not_contain: "不包含",
  is: "是",
  is_not: "不是",
  starts_with: "开头是",
  ends_with: "结尾是",
  is_empty: "为空",
  is_not_empty: "不为空",
  checked: "已勾选",
  unchecked: "未勾选",
  gt: "大于",
  gte: "大于或等于",
  lt: "小于",
  lte: "小于或等于",
  before: "早于",
  after: "晚于",
};

function QuickFilter({ locale, config, property, patch, close }: Props) {
  const zh = locale.startsWith("zh");
  const { id, type } = property;
  const options = property.config?.options ?? [];
  const existing = headerFilter(config, id);
  const operators = operatorsFor(type);
  const [operator, setOperator] = useState<FilterOperator>(
    existing?.operator ??
      (options.length && type !== "MULTI_SELECT" ? "is" : operators[0].value),
  );
  const [value, setValue] = useState(existing?.value ?? "");
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    // Radix restores the sub-trigger during pointer selection. Move focus
    // once after that restore, never while a user edits the operator.
    const frame = requestAnimationFrame(() => {
      const root = form.current;
      if (!root || root.contains(document.activeElement)) return;
      const control =
        root.querySelector("input") ?? root.querySelector("select");
      control?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const simple = ["checked", "unchecked", "is_empty", "is_not_empty"].includes(
    operator,
  );
  const apply = (next: string) => {
    if (!simple && !next.trim()) return;
    patch(
      setHeaderFilter(
        config,
        id,
        simple ? { operator } : { operator, value: next.trim() },
      ),
    );
    close();
  };
  return (
    <form
      ref={form}
      className="db-quick-filter"
      onSubmit={(event) => {
        event.preventDefault();
        apply(value);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") event.stopPropagation();
        if (
          event.key === "Enter" &&
          (event.nativeEvent.isComposing || event.keyCode === 229)
        )
          event.preventDefault();
      }}
    >
      <label>
        <span className="truncate" title={property.name}>
          {property.name}
        </span>
        <select
          aria-label={zh ? "筛选条件" : "Condition"}
          className="focus-ring"
          value={operator}
          onChange={(event) =>
            setOperator(event.target.value as FilterOperator)
          }
        >
          {operators.map((op) => (
            <option key={op.value} value={op.value}>
              {zh ? opLabels[op.value] : op.label}
            </option>
          ))}
        </select>
      </label>
      {!simple && (
        <input
          autoFocus
          className="focus-ring"
          aria-label={zh ? "筛选值" : "Filter value"}
          placeholder={zh ? "输入值…" : "Type a value…"}
          type={
            type === "DATE" && (operator === "before" || operator === "after")
              ? "date"
              : type === "NUMBER" &&
                  ["gt", "gte", "lt", "lte"].includes(operator)
                ? "number"
                : "text"
          }
          step="any"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          maxLength={2000}
        />
      )}
      {!simple && options.length > 0 && (
        <div className="db-filter-choices">
          {options
            .filter((o) => o.name.toLowerCase().includes(value.toLowerCase()))
            .map((o) => (
              <button
                className="focus-ring"
                key={o.id}
                type="button"
                onClick={() => apply(o.name)}
              >
                <span className="truncate">{o.name}</span>
                {value === o.name && <Check size={14} aria-hidden />}
              </button>
            ))}
        </div>
      )}
      <div className="db-filter-footer">
        {existing && (
          <button
            type="button"
            className="focus-ring"
            onClick={() => {
              patch(setHeaderFilter(config, id));
              close();
            }}
          >
            {t(locale, "removeFilter")}
          </button>
        )}
        <button
          type="submit"
          className="focus-ring"
          disabled={!simple && !value.trim()}
        >
          {t(locale, "apply")}
        </button>
      </div>
    </form>
  );
}

/** These entries change just the active view. Schema actions stay in PropertyHeader. */
export function ColumnMenu(
  props: Props & { hide?: () => void; fit?: () => void; first: boolean; primary: boolean; insert?: (side:"left"|"right",autofill?:boolean) => void },
) {
  const { config, locale, patch, property, fit, first, hide, primary, insert } = props;
  const { id, type } = property;
  const zh = locale.startsWith("zh");
  const sorted = config.sorts?.find((sort) => sort.propertyId === id);
  const grouped = config.groupByPropertyId === id;
  const footer = config.footer ?? [];
  const active = footer.find((entry) => entry.propertyId === id)?.fn;
  const other = footer.filter((entry) => entry.propertyId !== id);
  const frozen = !!config.freezeFirstColumn;
  const wrapped = config.wrapColumnIds?.includes(id);
  const check = <Check className="ms-auto" size={15} aria-hidden />;
  return (
    <>
      {primary && <>
        <Item onSelect={event => { event.preventDefault(); patch({ hidePageIcon: !config.hidePageIcon }); }}>
          <Smile/>{zh ? "显示页面图标" : "Show page icon"}
          <span className="db-column-switch" role="switch" aria-checked={!config.hidePageIcon} aria-label={zh ? "页面图标" : "Page icon"}/>
        </Item>
        {insert && <Item onSelect={() => insert("right",true)}>
          <Sparkles/>{zh ? "AI 自动填充" : "AI Autofill"}<ChevronRight className="ms-auto"/>
        </Item>}
      </>}
      <Separator />
      {config.quickFilter !== false && (
        <Sub>
          <SubTrigger>
            <ListFilter aria-hidden />
            {t(locale, "dbFilter")}
            {headerFilter(config, id) && <span className="db-active-dot" />}
            <ChevronRight aria-hidden className="ms-auto" />
          </SubTrigger>
          <SubContent className="db-column-filter">
            <QuickFilter {...props} />
          </SubContent>
        </Sub>
      )}
      <Sub>
        <SubTrigger><ArrowUpDown/>{zh ? "排序" : "Sort"}{sorted && <span className="db-active-dot" />}<ChevronRight/></SubTrigger>
        <SubContent className="db-column-menu">
      <Item onSelect={() => patch(columnSort(config, id, "asc"))}>
        <ArrowUp aria-hidden />
        {zh ? "升序排列" : "Sort ascending"}
        {sorted?.direction === "asc" && check}
      </Item>
      <Item onSelect={() => patch(columnSort(config, id, "desc"))}>
        <ArrowDown aria-hidden />
        {zh ? "降序排列" : "Sort descending"}
        {sorted?.direction === "desc" && check}
      </Item>
      {sorted && (
        <Item onSelect={() => patch(columnSort(config, id))}>
          <ArrowUpDown aria-hidden />
          {zh ? "移除排序" : "Remove sort"}
        </Item>
      )}
        </SubContent>
      </Sub>
      {(grouped || ["TEXT","STATUS","SELECT","MULTI_SELECT","NUMBER","CHECKBOX","DATE","URL","EMAIL","PHONE"].includes(type)) && (
        <Item
          onSelect={() => patch({ groupByPropertyId: grouped ? null : id })}
        >
          <Group aria-hidden />
          {grouped
            ? zh
              ? "取消分组"
              : "Remove grouping"
            : zh
              ? "分组"
              : "Group"}
        </Item>
      )}
      <Sub>
        <SubTrigger>
          <Sigma aria-hidden />
          {zh ? "计算" : "Calculate"}
          <ChevronRight aria-hidden className="ms-auto" />
        </SubTrigger>
        <SubContent className="db-column-menu">
          <Item onSelect={() => patch({ footer: other })}>
            {zh ? "无" : "None"}
            {!active && check}
          </Item>
          {footerFunctionsForType(type).map((fn) => (
            <Item
              key={fn}
              onSelect={() =>
                patch({ footer: [...other, { propertyId: id, fn }] })
              }
            >
              {calculationLabel(locale, fn)}
              {fn === active && check}
            </Item>
          ))}
        </SubContent>
      </Sub>
      <Separator />
      {first && (
        <Item onSelect={() => patch({ freezeFirstColumn: !frozen })}>
          <Columns2 aria-hidden />
          {frozen
            ? zh
              ? "取消冻结"
              : "Unfreeze"
            : zh
              ? "冻结列"
              : "Freeze"}
        </Item>
      )}
      {hide && (
        <Item onSelect={hide}>
          <EyeOff aria-hidden />
          {zh ? "在视图中隐藏" : "Hide in view"}
        </Item>
      )}
      {fit && !primary && (
        <Item onSelect={fit}>
          <MoveHorizontal aria-hidden />
          {zh ? "适应内容宽度" : "Fit to contents"}
        </Item>
      )}
      {[
        "TEXT",
        "PHONE",
        "EMAIL",
        "URL",
        "AI_AUTOFILL",
        "DATE",
        "FORMULA",
        "ROLLUP",
        "SELECT",
        "MULTI_SELECT",
        "STATUS",
        "PEOPLE",
        "FILES",
      ].includes(type) && (
        <Item onSelect={() => patch(wrapColumn(config, id))}>
          <WrapText aria-hidden />
          {wrapped ? (zh ? "取消换行" : "Unwrap content") : (zh ? "自动换行" : "Wrap content")}
        </Item>
      )}
      {insert && <>
        <Separator/>
        <Item onSelect={() => insert("left")}><ArrowLeftToLine/>{zh ? "在左侧插入" : "Insert left"}</Item>
        <Item onSelect={() => insert("right")}><ArrowRightToLine/>{zh ? "在右侧插入" : "Insert right"}</Item>
      </>}
    </>
  );
}
