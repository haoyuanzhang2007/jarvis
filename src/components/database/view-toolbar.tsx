"use client";

import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSidebar } from "@/components/sidebar/sidebar-context";
import { ComposedInput, isCompositionKey } from "../editor/use-composed-input";
import { FIND_PAGE_EVENT, isPageFindKey, pageFindAllowed } from "@/lib/editor-events";
import { createPortal } from "react-dom";
import { useWorkspacePages } from "../workspace-pages";
import { RuleTrigger, ViewRules, ruleCount, type RuleType } from "./view-rules";
import { SourceSettings, type BaseSection, type SourceActions } from "./source-settings";
import { Archive, ArrowLeftRight, ArrowUpDown, Eye, Layers, ListFilter, ListTree, PaintRoller, Settings2, WandSparkles, Zap,
  ChevronRight, ArrowLeft, Database, Ellipsis, Link2, Loader2, RotateCw, Search, SlidersHorizontal, X } from "lucide-react";
import { ViewSettings } from "@/components/database/view-settings";
import type { ColumnLayout } from "@/lib/column-layout";
import { rowOpenMode, type RowOpenMode } from "@/lib/database-navigation";
import { Switch } from "@/components/ui/switch";
import { mapField } from "@/lib/map-view";
import { ChartSettings } from "./chart-settings";
import { ScheduleSettings } from "./schedule-settings";
import { Choice, GallerySettings } from "./gallery-settings";
import { LayoutChoices, ViewIcon, viewName, type ViewTypeName } from "./view-tabs";
import { CommentMode, RecordDiscussionLayout } from "../discussions/display";
import type { DBProperty, DBView } from "@/components/database/database-types";
import type { ViewConfig } from "@/lib/database-query";
import { t } from "@/lib/i18n";

/** Filters change the saved view. Search stays local to the open database. */
export function DatabaseViewToolbar({
  databasePageId, locale, properties, source, railRef, inline, newView, nameFocus, config, editable, onChange, layout, onLayoutChange,
  onFitTable, query, onQuery, moreRows, scanFailed, retryScan, matches, activeView, onChangeType, onCopy, onRename, open, onOpenChange,
}: {
  databasePageId?:string;
  inline?:boolean;
  source?:SourceActions;
  railRef: RefObject<HTMLElement | null>;
  newView?: boolean;
  nameFocus?: boolean;
  locale: string;
  properties: DBProperty[];
  config: ViewConfig;
  editable: boolean;
  onChange: (patch: Partial<ViewConfig>) => void;
  layout?: ColumnLayout;
  onLayoutChange?: (layout: ColumnLayout) => void;
  onFitTable?: () => void;
  query: string;
  onQuery: (term: string) => void;
  moreRows: boolean;
  scanFailed?: boolean;
  retryScan?: () => void;
  matches: number;
  activeView: DBView;
  onChangeType: (view: DBView, type: ViewTypeName) => void;
  onCopy: (view: DBView) => void;
  onRename: (view: DBView, name: string) => void;
  open: boolean;
  onOpenChange: (value: boolean) => void;
}) {
  const zh = locale.startsWith("zh");
  const local = useSidebar()?.local;
  const label = zh ? "视图设置" : "View settings";
  const [section, setSection] = useState<"main" | "layout" | "more" | BaseSection | RuleType>("main");
  const rule = section==="filter" || section==="sort" || section==="color" || section==="group" ? section : null;
  const base = section==="autofill" || section==="properties" || section==="fields" || section==="automations" ? section : null;
  const captions = {
    properties: zh?"属性可见性":"Property visibility", fields:zh?"编辑属性":"Edit properties",
    autofill:zh?"AI 自动填充":"AI Autofill", automations:zh?"自动化":"Automations",
    sort:zh?"排序":"Sort",filter:zh?"筛选":"Filter",color:zh?"条件颜色":"Conditional color",group:zh?"分组":"Group",
    layout:t(locale,"layoutWord"), more:zh?"更多设置":"More settings", main:label,
  };
  const launch=(key:BaseSection)=>{
    setSection(key);
    if(!open)onOpenChange(true);
  };
  const goBack=()=>setSection("main");
  const ruleLinks:RuleType[] = activeView.type==="CHART" || activeView.type==="MAP" ? ["filter","sort"] :
    ["TABLE","BOARD","LIST","GALLERY","TIMELINE"].includes(activeView.type) ? ["filter","sort","group","color"] : ["filter","sort","color"];
  const sourceName = useWorkspacePages().get(databasePageId ?? "")?.title;
  // Read the sibling portal target on demand. Storing the node in the
  // database body used to render the entire grid twice on every mount.
  const [rail, setRail] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (open) setRail(railRef.current);
  }, [railRef, open]);
  const panel = useRef<HTMLElement>(null);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const [searching, setSearching] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const form = activeView.type === "FORM";
  const place = activeView.type === "MAP" && mapField(properties, config.placePropertyId);
  useEffect(() => {
    if (form || inline) return;
    const open = () => {
      if (!pageFindAllowed(false, tools.current)) return;
      setSearching(true);
      field.current?.select();
      field.current?.focus();
    };
    const handle = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || !isPageFindKey(event) || !pageFindAllowed(false, tools.current)) return;
      event.preventDefault();
      open();
    };
    window.addEventListener("keydown", handle);
    window.addEventListener(FIND_PAGE_EVENT, open);
    return () => {
      window.removeEventListener("keydown", handle);
      window.removeEventListener(FIND_PAGE_EVENT, open);
    };
  }, [form,inline]);
  const feed = config.canvas?.kind === "FEED" ? config.canvas : undefined;
  const dismiss = () => {
    onOpenChange(false);
    requestAnimationFrame(() => settingsButton.current?.focus({ preventScroll: true }));
  };
  useEffect(() => {
    if (!open) { setSection("main"); return; }
    if (!rail) return;
    const frame = requestAnimationFrame(() => {
      const title = panel.current?.querySelector<HTMLInputElement>(".db-view-input input");
      if ((newView || nameFocus) && title) title.select();
      else if(!panel.current?.contains(document.activeElement)) panel.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, rail, newView, nameFocus]);
  useEffect(() => {
    if (!open) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.defaultPrevented ||
        document.querySelector('[data-state=open]:is([role=menu],[role=dialog],[role=listbox]), [data-testid=peek-drawer]')) return;
      e.preventDefault();
      if (section !== "main") setSection("main");
      else dismiss();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  });
  // Measure after closing the rail so all the space it occupied goes to the grid.
  const fit = onFitTable && (() => {
    dismiss();
    requestAnimationFrame(() => {
      if (tools.current?.isConnected) onFitTable();
    });
  });
  const settings = { viewType: activeView.type, locale, properties, config, editable, onChange, layout, onLayoutChange, onFitTable: fit };
  const searchLabel = zh ? "搜索数据库" : "Search database";
  const stopSearch = () => {
    onQuery("");
    setSearching(false);
    requestAnimationFrame(() => trigger.current?.focus());
  };
  return (
    <div className="db-toolbar">
      {!form && <><div className="db-toolbar-primary" ref={tools}>
        {editable && <>
          <RuleTrigger {...settings} kind="filter"/>
          <RuleTrigger {...settings} kind="sort"/>
          {source && <>
            <button type="button" className="db-tool focus-ring" aria-label={captions.automations} title={captions.automations}
              aria-expanded={open && section==="automations"} onClick={()=>open&&section==="automations"?dismiss():launch("automations")}><Zap/></button>
            <button type="button" className="db-tool focus-ring" aria-label={captions.autofill} title={captions.autofill}
              aria-expanded={open && section==="autofill"} onClick={()=>open&&section==="autofill"?dismiss():launch("autofill")}><WandSparkles/></button>
          </>}
        </>}
      </div>
      {moreRows && (scanFailed ?
        <button className="db-tool focus-ring" aria-label={t(locale,"retry")} title={t(locale,"retry")} onClick={retryScan}>
          <RotateCw/>
        </button> :
        <span className="db-scan" role="status" aria-label={zh ? "正在读取剩余记录" : "Loading remaining records"}>
          <Loader2 className="animate-spin" aria-hidden/>
        </span>)}
      {searching || query ? (
        <div className="db-search" onBlur={event => {
          if (!query && !event.currentTarget.contains(event.relatedTarget)) setSearching(false);
        }}>
          <Search aria-hidden />
          <ComposedInput ref={field} type="text" autoFocus aria-label={searchLabel} value={query}
            placeholder={zh ? "搜索…" : "Search…"}
            onCommit={onQuery}
            onKeyDown={event => {
              if (event.key !== "Escape" || isCompositionKey(event.nativeEvent)) return;
              event.preventDefault();
              event.stopPropagation();
              stopSearch();
            }}
          />
          {query && <span aria-live="polite" className="text-xs tabular-nums text-muted">{matches}{moreRows && "+"}</span>}
          <button type="button" className="focus-ring" aria-label={zh ? "关闭搜索" : "Close search"} onClick={stopSearch}><X /></button>
        </div>
      ) : (
        <button type="button" className="db-tool focus-ring" ref={trigger} aria-label={searchLabel}
          title={searchLabel} onClick={() => setSearching(true)}><Search /></button>
      )}</>}
      <button type="button" ref={settingsButton} className={form && !open ? "sr-only" : "db-tool focus-ring"}
        tabIndex={form && !open ? -1 : undefined} aria-hidden={form && !open || undefined} aria-label={label}
        aria-expanded={open} title={label} onClick={() => onOpenChange(!open)}>
        <SlidersHorizontal />
      </button>
      {open && rail && createPortal(
        <aside ref={panel} tabIndex={-1} className="db-advanced db-settings-rail scrollbar-thin" aria-label={label}>
          {rule ? <ViewRules {...settings} key={"rule-"+rule} kind={rule} close={dismiss} back={goBack}/> : (
          <div className="db-settings-head">
            {section !== "main" && <button type="button" className="db-tool focus-ring"
              aria-label={zh ? "返回" : "Back"} onClick={() => setSection("main")}><ArrowLeft /></button>}
            <strong>{newView && section==="main" ? (zh ? "新建视图" : "New view") : captions[section]}</strong>
            <button type="button" aria-label={t(locale, "close")} className="ms-auto db-tool db-panel-close focus-ring"
              onClick={dismiss}><X /></button>
          </div>)}
          <section className="db-view-step" key={section}>
            {base && <SourceSettings {...settings} section={base} databasePageId={databasePageId} source={source}/>}
            {section === "main" && (
              <>
                <div className="db-view-input">
                  <ViewIcon type={activeView.type} />
                  <input aria-label={t(locale, "viewName")} key={activeView.id + activeView.name}
                    readOnly={!editable} defaultValue={newView ? "" : activeView.name}
                    placeholder={newView ? activeView.name : t(locale, "viewName")} maxLength={80}
                    onKeyDown={event => {
                      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                      if (event.key === "Enter") {
                        event.preventDefault();
                        event.currentTarget.blur();
                        if (newView || nameFocus) dismiss();
                      }
                      if (event.key === "Escape") event.currentTarget.value = activeView.name;
                    }}
                    onBlur={event => {
                      const name = event.target.value.trim();
                      if (editable && name && name !== activeView.name) onRename(activeView, name);
                      else event.target.value = activeView.name;
                    }} />
                </div>
              </>
            )}
            {section === "main" && !newView && <>
                {editable && <>
                  <button type="button" className="db-settings-link focus-ring" onClick={() => setSection("layout")}>
                    <ViewIcon type={activeView.type} />{t(locale, "layoutWord")}
                    <span className="ms-auto">{viewName(activeView.type, locale)}</span><ChevronRight />
                  </button>
                  {activeView.type === "CHART" && <ChartSettings {...settings} />}
                  {layout && onLayoutChange && !["CHART","MAP"].includes(activeView.type) &&
                    <button type="button" className="db-settings-link focus-ring" data-testid="properties-trigger"
                      onClick={()=>setSection("properties")} aria-label={captions.properties}>
                      <Eye/>{captions.properties}<span className="ms-auto">{properties.filter(p=>!layout.hidden[p.id]).length}</span><ChevronRight/>
                    </button>}
                  {ruleLinks.map(key=>{
                    const Glyph={filter:ListFilter,sort:ArrowUpDown,group:Layers,color:PaintRoller}[key];
                    const n=ruleCount(config,key);
                    return <button type="button" key={key} className="db-settings-link focus-ring" data-testid={key+"-settings"}
                      onClick={()=>setSection(key)} aria-label={captions[key]}>
                      <Glyph/>{captions[key]}<span className="ms-auto">{n||""}</span><ChevronRight/>
                    </button>;
                  })}
                </>}
                {!local && <button type="button" className="db-settings-link focus-ring"
                  onClick={() => { onCopy(activeView); onOpenChange(false); }}>
                  <Link2 />{zh ? "复制视图链接" : "Copy link to view"}
                </button>}
            </>}
            {((section === "main" && newView) || section === "layout") && (
              <>
                <LayoutChoices type={activeView.type} locale={locale}
                  select={value => { if (activeView.type !== value) onChangeType(activeView, value); }} />
                {editable && (activeView.type === "GALLERY" || activeView.type === "BOARD") && (
                  <GallerySettings {...settings} board={activeView.type === "BOARD"} />
                )}
                {editable && (activeView.type === "CALENDAR" || activeView.type === "TIMELINE") &&
                  <ScheduleSettings {...settings} timeline={activeView.type === "TIMELINE"} />}
                {editable && activeView.type === "TABLE" && <div className="db-gallery-settings">
                  {fit && <button type="button" className="db-settings-link focus-ring" data-testid="fit-table-to-width" onClick={fit}>
                    <ArrowLeftRight/>{zh ? "适应页面宽度" : "Fit to width"}
                  </button>}
                  <Switch label={zh ? "显示竖线" : "Show vertical lines"} size="sm"
                    checked={config.verticalLines !== false} onCheckedChange={verticalLines => onChange({ verticalLines })} />
                  <Switch label={zh ? "显示页面图标" : "Show page icon"} size="sm"
                    checked={!config.hidePageIcon} onCheckedChange={show => onChange({ hidePageIcon: !show })} />
                  <Switch label={zh ? "所有内容自动换行" : "Wrap all content"} size="sm"
                    checked={properties.length > 0 && properties.every(p => config.wrapColumnIds?.includes(p.id))}
                    onCheckedChange={wrap => onChange({ wrapColumnIds: wrap ? properties.map(p => p.id) : [] })} />
                </div>}
                {editable && feed && <div className="db-gallery-settings">
                  <Switch size="sm" label={zh ? "显示页面图标" : "Show page icon"} checked={feed.icon}
                    onCheckedChange={icon => onChange({canvas:{...feed, icon}})} />
                  <Switch size="sm" label={zh ? "属性自动换行" : "Wrap properties"} checked={feed.wrap}
                    onCheckedChange={wrap => onChange({canvas:{...feed, wrap}})} />
                  <Switch size="sm" label={zh ? "显示作者信息" : "Show author byline"} checked={feed.byline}
                    onCheckedChange={byline => onChange({canvas:{...feed, byline}})} />
                </div>}
                {editable && place && <div className="db-gallery-settings">
                  <hr />
                  <Choice label={zh ? "地图依据" : "Map by"} icon={<ViewIcon type="MAP" />}
                    value={place.id} options={properties.filter(p => p.type === "PLACE")}
                    change={placePropertyId => onChange({ placePropertyId })} />
                </div>}
                {editable && activeView.type === "LIST" && (
                  <div className="db-gallery-settings">
                    <hr />
                    <Choice label={zh ? "行高" : "Row height"} value={config.list?.density ?? "compact"}
                      icon={<ViewIcon type="LIST" />}
                      options={[{ id: "compact", name: zh ? "紧凑" : "Compact" }, { id: "comfortable", name: zh ? "宽松" : "Comfortable" }]}
                      change={mode => onChange({ list: { ...config.list, density: mode === "compact" ? mode : "comfortable" } })} />
                    <Switch size="sm" label={zh ? "显示页面图标" : "Show page icon"}
                      checked={!config.list?.hideIcon} onCheckedChange={show => onChange({ list: { ...config.list, hideIcon: !show } })} />
                    <Switch size="sm" label={zh ? "所有属性自动换行" : "Wrap all properties"}
                      checked={!!config.list?.wrap} onCheckedChange={wrap => onChange({ list: { ...config.list, wrap } })} />
                  </div>
                )}
                {activeView.type !== "FORM" && (
                  <Choice label={zh ? "页面打开方式" : "Open pages in"}
                    value={rowOpenMode(activeView.type, config.openPagesIn)}
                    options={([ "side", "center", "page" ] as const).map(id => ({ id, name: openModeLabel(id, zh) }))}
                    change={mode => onChange({ openPagesIn: mode as RowOpenMode })} />
                )}
                {feed && <Choice label={zh ? "加载上限" : "Load limit"} value={String(feed.limit)}
                  options={["10","25","50","100"].map(id => ({ id, name: id }))}
                  change={n => onChange({ canvas: { ...feed, limit: Number(n) as typeof feed.limit } })} />}
              </>
            )}
            {section === "main" && (
              <>
                <hr/>
                {!newView && <p className="db-section-label">{zh ? "数据源设置" : "Data source settings"}</p>}
                {sourceName && <div className="db-tab-source"><Database/> {zh ? "来源" : "Source"}
                  <span className="truncate">{sourceName}</span></div>}
                {newView ? (
                  <button type="button" className="db-view-create focus-ring" onClick={dismiss}>{t(locale, "done")}</button>
                ) : editable && <>
                  {source && <>
                    <button type="button" className="db-settings-link focus-ring" onClick={()=>setSection("fields")}>
                      <ListTree/>{captions.fields}<ChevronRight className="ms-auto"/></button>
                    <button type="button" className="db-settings-link focus-ring" onClick={()=>setSection("automations")}>
                      <Zap/>{captions.automations}<ChevronRight className="ms-auto"/></button>
                    <button type="button" className="db-settings-link focus-ring" onClick={()=>setSection("autofill")}>
                      <WandSparkles/>{captions.autofill}<ChevronRight className="ms-auto"/></button>
                    <button type="button" className="db-settings-link focus-ring" onClick={()=>setSection("layout")}>
                      <Settings2/>{zh?"转换为":"Turn into"}<ChevronRight className="ms-auto"/></button>
                    <button type="button" className="db-settings-link focus-ring" onClick={()=>{dismiss();source.archive();}}>
                      <Archive/>{zh?"查看已删除的页面":"View deleted pages"}</button>
                  </>}
                  <button type="button" className="db-settings-link focus-ring" onClick={() => setSection("more")}>
                    <Ellipsis />{captions.more}<ChevronRight className="ms-auto" />
                  </button>
                </>}
              </>
            )}
            {section === "more" && <>
                {source && <div className="db-gallery-settings"><Switch size="sm"
                  label={zh?"子项":"Sub-items"} checked={source.nest} onCheckedChange={source.toggleNest}/></div>}
                {databasePageId && <RecordDiscussionLayout databaseId={databasePageId}>
                  <CommentMode pageId={databasePageId} locale={locale}/>
                </RecordDiscussionLayout>}
                <ViewSettings {...settings} variant="advanced" items={[
                  "layout", ...(activeView.type === "TABLE" ? ["rows"] : []),
                ]} />
            </>}
          </section>
          {/* Keep the saved presets mounted as this panel navigates. */}
          <section hidden={section !== "more"}>
            <ViewSettings {...settings} variant="advanced"
              items={["builder", "saved", "groups", "summarize", "calculations",
                ...(activeView.type === "BOARD" ? ["wip"] : [])]} />
          </section>
        </aside>, rail,
      )}
    </div>
  );
}

export function openModeLabel(mode: RowOpenMode, zh: boolean) {
  if (mode === "side") return zh ? "侧边预览" : "Side peek";
  if (mode === "center") return zh ? "居中预览" : "Center peek";
  return zh ? "整页" : "Full page";
}
