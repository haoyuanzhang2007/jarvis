"use client";
import { useId, useMemo, useState } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Database,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { ChartSurface } from "@/components/database/chart-view";
import { shapes } from "@/components/database/chart-shapes";
import {
  useRecentVisits,
  useWorkspacePages,
} from "@/components/workspace-pages";
import { Switch } from "@/components/ui/switch";
import { chartPeriods, chartSorts } from "@/lib/chart-options";
import {
  bindLiveChart,
  canSplit,
  liveAggregates,
  liveState,
  readLiveChart,
  type LiveChart,
  type LiveField,
} from "@/lib/visuals/live-chart";
import type { VisualState } from "@/lib/visuals/spec";
import { useLiveChart } from "./use-live-chart";

type Labels = (en: string, cn: string) => string;
type Options = { id: string; name: string }[];

export function Picker({
  t,
  bind,
  cancel,
}: {
  t: Labels;
  bind: (id: string) => void;
  cancel?: () => void;
}) {
  const pages = useWorkspacePages();
  const { visits } = useRecentVisits();
  const [query, setQuery] = useState("");
  const [active, highlight] = useState(0);
  const [visible, setVisible] = useState(20);
  const list = useId();
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const recent = new Map(visits.map(({ pageId }, i) => [pageId, i]));
    return [...pages.values()]
      .filter(
        (p) =>
          p.type === "DATABASE" &&
          (!q ||
            p.title.toLowerCase().includes(q) ||
            pages
              .get(p.parentId ?? "")
              ?.title.toLowerCase()
              .includes(q)),
      )
      .sort(
        (a, b) =>
          (recent.get(a.id) ?? Infinity) - (recent.get(b.id) ?? Infinity) ||
          a.title.localeCompare(b.title),
      );
  }, [pages, visits, query]);
  const current = Math.min(active, matches.length - 1);
  return (
    <div className="live-chart-picker">
      <div className="live-chart-search">
        <Search size={15} />
        <input
          type="text"
          role="combobox"
          aria-controls={list}
          aria-expanded
          aria-label={t("Search databases", "搜索数据库")}
          aria-activedescendant={
            current >= 0 ? list + "-" + current : undefined
          }
          placeholder={t("Search databases…", "搜索数据库…")}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            highlight(0);
            setVisible(20);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape" && cancel) {
              event.preventDefault();
              event.stopPropagation();
              cancel();
              return;
            }
            if (current < 0) return;
            if (event.key === "Enter") {
              event.preventDefault();
              bind(matches[current].id);
              return;
            }
            if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
            event.preventDefault();
            const next =
              (current +
                (event.key === "ArrowDown" ? 1 : -1) +
                matches.length) %
              matches.length;
            highlight(next);
            setVisible((n) => Math.max(n, next + 1));
            requestAnimationFrame(() =>
              document
                .getElementById(list + "-" + next)
                ?.scrollIntoView({ block: "nearest" }),
            );
          }}
        />
        {cancel && (
          <button
            type="button"
            className="visual-tool focus-ring"
            aria-label={t("Cancel", "取消")}
            onClick={cancel}
          >
            <X />
          </button>
        )}
      </div>
      <div
        className="live-chart-choices scrollbar-thin"
        id={list}
        role="listbox"
        aria-label={t("Databases", "数据库")}
      >
        {matches.slice(0, visible).map((p, i) => (
          <button
            type="button"
            role="option"
            aria-selected={i === current}
            id={list + "-" + i}
            className="focus-ring"
            key={p.id}
            onPointerMove={() => highlight(i)}
            onClick={() => bind(p.id)}
          >
            <Database size={15} />
            <span>{p.title || t("Untitled", "无标题")}</span>
            <small>{pages.get(p.parentId ?? "")?.title}</small>
          </button>
        ))}
        {!matches.length && (
          <div className="visual-empty">
            {query
              ? t("No matching databases", "未找到匹配的数据库")
              : t(
                  "Create a database in this workspace first.",
                  "请先在此工作区创建数据库。",
                )}
          </div>
        )}
      </div>
      {matches.length > visible && (
        <button
          type="button"
          className="live-chart-link focus-ring"
          onClick={() => setVisible((n) => n + 20)}
        >
          {t("Show more", "显示更多")}
        </button>
      )}
    </div>
  );
}

function Field({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: string;
  options: Options;
  change: (value: string) => void;
}) {
  return (
    <label className="live-chart-field">
      <span>{label}</span>
      <span>
        <select
          aria-label={label}
          className="focus-ring"
          value={value}
          onChange={(event) => change(event.target.value)}
        >
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.name}
            </option>
          ))}
        </select>
        <ChevronDown size={13} />
      </span>
    </label>
  );
}

function Settings({
  config,
  fields,
  onChange,
  t,
}: {
  config: LiveChart;
  fields: LiveField[];
  onChange: (next: LiveChart) => void;
  t: Labels;
}) {
  const zh = t("en", "zh") === "zh";
  const numeric = fields.filter((field) => field.type === "NUMBER");
  const single = config.chart === "number";
  const date = fields.some(
    (field) =>
      field.type === "DATE" &&
      (field.id === config.axis ||
        (canSplit(config.chart) && field.id === config.split)),
  );
  const choices = (values: readonly string[], en: string[], cn: string[]) =>
    values.map((id, i) => ({ id, name: zh ? cn[i] : en[i] }));
  const patch = (partial: Partial<LiveChart>) =>
    onChange({ ...config, ...partial });
  return (
    <div className="live-chart-settings">
      <div
        className="db-chart-types"
        role="group"
        aria-label={t("Chart type", "图表类型")}
      >
        {shapes.map(({ id, icon: Icon, en, zh }) => (
          <button
            type="button"
            className="focus-ring"
            key={id}
            title={t(en, zh)}
            aria-label={t(en, zh)}
            aria-pressed={id === config.chart}
            onClick={() => patch({ chart: id })}
          >
            <Icon size={18} />
          </button>
        ))}
      </div>
      <div className="live-chart-fields">
        {!single && (
          <Field
            label={t("Group by", "分组依据")}
            value={config.axis ?? ""}
            options={fields}
            change={(axis) =>
              patch({
                axis,
                split: config.split === axis ? undefined : config.split,
              })
            }
          />
        )}
        {!!numeric.length && (
          <Field
            label={t("Measure", "统计字段")}
            value={config.value ?? ""}
            options={[{ id: "", name: t("Count rows", "记录数") }, ...numeric]}
            change={(value) =>
              patch({
                value: value || undefined,
                aggregate: value
                  ? config.aggregate === "count"
                    ? "sum"
                    : config.aggregate
                  : "count",
              })
            }
          />
        )}
        {config.value && (
          <Field
            label={t("Calculate", "计算方式")}
            value={config.aggregate}
            options={choices(
              liveAggregates.slice(1),
              ["Sum", "Average", "Minimum", "Maximum", "Median"],
              ["求和", "平均值", "最小值", "最大值", "中位数"],
            )}
            change={(aggregate) =>
              patch({ aggregate: aggregate as LiveChart["aggregate"] })
            }
          />
        )}
        {canSplit(config.chart) && fields.length > 1 && (
          <Field
            label={t("Split by", "细分依据")}
            value={config.split ?? ""}
            options={[
              { id: "", name: t("None", "无") },
              ...fields.filter((p) => p.id !== config.axis),
            ]}
            change={(split) => patch({ split: split || undefined })}
          />
        )}
        {!single && date && (
          <Field
            label={t("Interval", "时间间隔")}
            value={config.period}
            options={choices(
              chartPeriods,
              ["Day", "Week", "Month", "Quarter", "Year"],
              ["天", "周", "月", "季度", "年"],
            )}
            change={(period) =>
              patch({ period: period as LiveChart["period"] })
            }
          />
        )}
        {!single && (
          <Field
            label={t("Sort", "排序")}
            value={config.sort}
            options={choices(
              chartSorts,
              [
                "Manual",
                "Ascending",
                "Descending",
                "Highest first",
                "Lowest first",
              ],
              ["手动", "升序", "降序", "从高到低", "从低到高"],
            )}
            change={(sort) => patch({ sort: sort as LiveChart["sort"] })}
          />
        )}
        {!single && (
          <Switch
            label={t("Data labels", "数据标签")}
            size="sm"
            checked={config.labels}
            onCheckedChange={(labels) => patch({ labels })}
          />
        )}
      </div>
    </div>
  );
}

type Props = {
  source: string;
  locale: string;
  initial: VisualState | null;
  change: (state: VisualState | null) => void;
  bind?: (id: string) => void;
  zh: boolean;
};
export default function DatabaseChart({
  source,
  locale,
  initial,
  change,
  bind,
  zh,
}: Props) {
  const t: Labels = (en, cn) => (zh ? cn : en);
  const { workspaceId, openInTab } = useRecentVisits();
  const pages = useWorkspacePages();
  const [config, setConfig] = useState(() => readLiveChart(source, initial));
  const [settings, showSettings] = useState(false);
  const [choosing, choose] = useState(false);
  const available = config && pages.get(config.databaseId)?.type === "DATABASE";
  const { snapshot, metadata, busy, failed, refresh } = useLiveChart(
    workspaceId,
    available ? config : null,
  );
  const resolved = useMemo(
    () =>
      config && metadata ? bindLiveChart(config, metadata.properties) : null,
    [config, metadata],
  );
  const options = useMemo(
    () =>
      resolved
        ? {
            axis: resolved.axis,
            split: resolved.split,
            value: resolved.value,
            sort: resolved.sort,
            period: resolved.period,
            labels: resolved.labels,
            height: "small" as const,
          }
        : undefined,
    [resolved],
  );
  if (!workspaceId)
    return (
      <div className="visual-empty">
        {t("Open in the original workspace.", "请在原工作区查看。")}
      </div>
    );
  if (bind && (!source.trim() || choosing))
    return (
      <Picker
        t={t}
        bind={(id) => {
          bind(id);
          choose(false);
        }}
        cancel={source.trim() ? () => choose(false) : undefined}
      />
    );
  const replace = bind && (
    <button
      type="button"
      className="live-chart-link focus-ring"
      onClick={() => choose(true)}
    >
      {t("Change database", "更换数据库")}
    </button>
  );
  const configure = (next: LiveChart) => {
    setConfig(next);
    change(liveState(next));
  };
  if (!config || !available || snapshot === null) {
    return (
      <div className="visual-empty" role="status">
        {failed
          ? t("Couldn’t refresh the chart. ", "图表刷新失败。")
          : !config
            ? t("Check the chart source. ", "请检查图表源码。")
            : t(
                "Database unavailable in this workspace. ",
                "此工作区无法访问该数据库。",
              )}
        {failed && (
          <button
            type="button"
            className="live-chart-link focus-ring"
            onClick={refresh}
          >
            {t("Retry", "重试")}
          </button>
        )}
        {replace}
      </div>
    );
  }
  const fields = metadata?.properties;
  const title =
    metadata?.title ||
    pages.get(config.databaseId)?.title ||
    t("Untitled", "无标题");
  const settingsLabel = t("Chart settings", "图表设置");
  const count = snapshot?.rows.length;
  return (
    <div className="live-chart" aria-busy={busy}>
      <div className="live-chart-bar">
        <button
          type="button"
          className="live-chart-name focus-ring"
          title={t("Open database", "打开数据库")}
          onClick={() => openInTab?.(config.databaseId)}
        >
          <Database size={14} />
          <span>{title}</span>
          <ArrowUpRight size={13} />
        </button>
        {count !== undefined && snapshot?.binding && (
          <small>
            {zh ? count + " 条记录" : count + (count === 1 ? " row" : " rows")}
          </small>
        )}
        <button
          type="button"
          className="visual-tool focus-ring"
          aria-label={t("Refresh data", "刷新数据")}
          title={t("Refresh data", "刷新数据")}
          onClick={refresh}
          disabled={busy}
        >
          <RefreshCw data-loading={busy || undefined} />
        </button>
        {resolved && (
          <button
            type="button"
            className="visual-tool focus-ring"
            aria-label={settingsLabel}
            title={settingsLabel}
            aria-expanded={settings}
            onClick={() => showSettings(!settings)}
          >
            {settings ? <Check /> : <SlidersHorizontal />}
          </button>
        )}
      </div>
      {settings && resolved && fields && (
        <>
          <Settings
            config={resolved}
            fields={fields}
            t={t}
            onChange={configure}
          />
          {replace}
        </>
      )}
      {!snapshot ? (
        <div className="visual-skeleton" role="status">
          <span />
          <span />
          <span />
        </div>
      ) : !snapshot.binding || !resolved ? (
        <div className="visual-empty" role="status">
          {t(
            "A field is missing, ambiguous or no longer compatible. ",
            "字段不存在、重名或类型已更改。",
          )}
          {!!fields?.length && (
            <button
              className="live-chart-link focus-ring"
              type="button"
              onClick={() => {
                configure({
                  ...config,
                  axis: undefined,
                  split: undefined,
                  value: undefined,
                  aggregate: "count",
                });
                showSettings(true);
              }}
            >
              {t("Choose fields", "重新选择字段")}
            </button>
          )}
          {replace}
        </div>
      ) : (
        <ChartSurface
          properties={snapshot.properties}
          rows={snapshot.rows}
          locale={locale}
          chartType={resolved.chart}
          aggregateFn={resolved.aggregate}
          options={options}
          onSettings={() => showSettings(!settings)}
          onOpenRow={(row) => openInTab?.(row.id)}
        />
      )}
    </div>
  );
}
