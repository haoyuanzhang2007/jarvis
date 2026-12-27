import {
  ChartBar,
  ChartColumn,
  ChartLine,
  ChartPie,
  CircleDashed,
  Hash,
} from "lucide-react";

export const shapes = [
  {
    id: "vertical",
    en: "Vertical bar chart",
    zh: "纵向柱状图",
    icon: ChartColumn,
  },
  { id: "bar", en: "Horizontal bar chart", zh: "横向条形图", icon: ChartBar },
  { id: "line", en: "Line chart", zh: "折线图", icon: ChartLine },
  { id: "donut", en: "Donut chart", zh: "环形图", icon: CircleDashed },
  { id: "number", en: "Number chart", zh: "数字图", icon: Hash },
  { id: "pie", en: "Pie chart", zh: "饼图", icon: ChartPie },
] as const;
