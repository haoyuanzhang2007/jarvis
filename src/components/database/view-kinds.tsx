import {
  CalendarDays, ChartNoAxesCombined, CodeXml, LayoutDashboard, Columns3, LayoutGrid, Newspaper,
  List, ListChecks, Map as MapIcon, Table2, ChartGantt, type LucideIcon,
} from "lucide-react";
import type { DesktopViewType as ViewTypeName } from "@/lib/dashboard";
export type { ViewTypeName };

export const VIEW_TYPES: { type: ViewTypeName; label: string }[] = [
  { type: "TABLE", label: "Table" },
  { type: "BOARD", label: "Board" },
  { type: "LIST", label: "List" },
  { type: "GALLERY", label: "Gallery" },
  { type: "CALENDAR", label: "Calendar" },
  { type: "TIMELINE", label: "Timeline" },
  { type: "CHART", label: "Chart" },
  { type: "FORM", label: "Form" },
  { type: "MAP", label: "Map" },
  { type: "DASHBOARD", label: "Dashboard" },
  { type: "CUSTOM", label: "Custom" },
  { type: "FEED", label: "Feed" },
];

export function ViewIcon({ type }: { type: string }) {
  const icons: Record<string, LucideIcon> = {
    TABLE: Table2, BOARD: Columns3, LIST: List, GALLERY: LayoutGrid, FEED: Newspaper,
    CALENDAR: CalendarDays, TIMELINE: ChartGantt, CHART: ChartNoAxesCombined, FORM: ListChecks, MAP: MapIcon, DASHBOARD: LayoutDashboard, CUSTOM: CodeXml,
  };
  const Icon = icons[type] ?? Table2;
  return <Icon className="size-4 shrink-0" aria-hidden />;
}


const names = ["表格", "看板", "列表", "画廊", "日历", "时间轴", "图表", "表单", "地图", "仪表盘", "自定义", "动态"];
export function viewName(type: string, locale: string) {
  const index = VIEW_TYPES.findIndex(item => item.type === type);
  if (index < 0) return type;
  return locale.startsWith("zh") ? names[index] : VIEW_TYPES[index].label;
}
