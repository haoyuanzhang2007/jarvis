import type { AgentSkill } from "./agent-skills";
import { startupAgents, type AgentCard } from "./custom-agent";
import { notebooks, type NotebookId } from "./notebook-templates";
import type { PageTemplate } from "./template-gallery";
import { TEMPLATES, type TemplateId } from "./templates";
import { GALLERY_TEMPLATES } from "./workflow-templates";

export type TemplateSummary = Omit<PageTemplate, "blocks"> & {
  outline: string[];
};
export type GalleryCategory = "work" | "life" | "school";
export type GalleryKind = "templates" | "skills" | "agents";
export type GalleryItem = {
  key: string;
  title: string;
  summary: string;
  category: GalleryCategory;
  kind: GalleryKind;
  lines: string[];
  icon: string;
  own?: boolean;
  keywords?: string;
} & (
  | { source: "page"; id: NotebookId | TemplateId }
  | { source: "database"; id: string }
  | { source: "saved"; row: PageTemplate }
  | { source: "preset"; index: number }
  | { source: "custom"; id: string }
  | { source: "skill"; instruction: string }
  | { source: "linked"; id: string }
);

const studySkills = [
  {
    id: "explain",
    name: ["Explain a formula", "讲解公式"],
    category: "school",
    icon: "∑",
    summary: [
      "Turn an equation into an explanation with a worked example.",
      "解释公式中的符号、适用条件和计算过程。",
    ],
    steps: [
      [
        "Find the formula in the selected material. Define each symbol and specify assumptions.",
        "Work through a small numerical example. Distinguish it from the source if you created it.",
        "When useful, build an interactive plot with a slider and explain what changes.",
      ],
      [
        "在所选资料中定位公式，解释每个符号并列出适用条件。",
        "用一组小数值演示推导，补充示例要与原文区分开。",
        "适合时用可以拖动参数的交互图展示并解释变化。",
      ],
    ],
  },
  {
    id: "minutes",
    name: ["Extract action items", "提取行动项"],
    category: "work",
    icon: "✓",
    summary: [
      "Separate decisions, next steps and open questions from meeting notes.",
      "从会议记录中分别提取决策、待办和未决问题。",
    ],
    steps: [
      [
        "Read the transcript and identify confirmed decisions. Keep suggestions separate.",
        "List each action, owner and due date. Use “Unassigned” when the source is silent.",
        "Link the relevant time or quote. End with unresolved questions.",
      ],
      [
        "通读转写内容，区分确定的决策和建议。",
        "按事项、负责人和截止日期列出行动项，原文未明确时标注待定。",
        "保留对应时间或原文，最后列出未解决的问题。",
      ],
    ],
  },
  {
    id: "source",
    name: ["Check the evidence", "核对依据"],
    category: "school",
    icon: "⌕",
    summary: [
      "Match the claims in a draft to their references.",
      "把草稿中的主张和资料来源逐一对应。",
    ],
    steps: [
      [
        "Collect the main claims and check them against the supplied material.",
        "Record the page, passage or figure supporting each claim. Flag uncertain attributions.",
        "Show the most consequential corrections first. Never invent a reference.",
      ],
      [
        "提取核心主张，逐一核对用户提供的资料。",
        "标明支持每条主张的页码、段落或图表，注明不能确定的出处。",
        "优先列出影响结论的修改，不虚构引用。",
      ],
    ],
  },
] as const;

const byId: Record<string, [GalleryCategory, string, string]> = {
  "task-tracking": ["work", "任务跟踪", "用状态和截止日期管理任务。"],
  projects: ["work", "项目计划", "追踪项目进度和关键节点。"],
  skills: ["work", "技能清单", "整理可复用的工作指令。"],
  "document-center": ["work", "文档中心", "集中整理常用资料。"],
  brainstorm: ["life", "灵感整理", "记录新想法并分类。"],
  "meeting-notes": ["work", "会议记录库", "在数据库中整理每次会议。"],
  meeting: ["work", "会议记录", "实时转写与会议纪要。"],
  tasks: ["life", "任务清单", "按顺序勾选待办。"],
  decision: ["work", "决策记录", "记录决策、背景和影响。"],
  weekly: ["life", "每周回顾", "复盘本周，计划下周。"],
};

export function galleryItems(
  zh: boolean,
  saved: TemplateSummary[],
  agents: AgentCard[],
  skills: AgentSkill[],
): GalleryItem[] {
  const i = zh ? 1 : 0;
  return [
    ...notebooks.map(
      (n): GalleryItem => ({
        source: "page",
        kind: "templates",
        key: n.id,
        id: n.id,
        title: n.name[i],
        summary: n.description[i],
        category: "school",
        icon: n.icon,
        lines: n.sections.flatMap(([a, b]) => [a[i], b[i]]),
        keywords: n.name.join(" "),
      }),
    ),
    ...GALLERY_TEMPLATES.map((n): GalleryItem => {
      const [category, label, hint] = byId[n.id];
      return {
        source: "database",
        kind: "templates",
        key: "db-" + n.id,
        id: n.id,
        title: zh ? label : n.label,
        summary: zh
          ? hint
          : n.id === "meeting-notes"
            ? "Organize a collection of meeting notes."
            : n.id === "document-center"
              ? "Organize documents in one place."
              : n.description,
        category,
        icon: n.emoji,
        keywords: label + " " + n.label,
        lines: [
          n.properties.map((p) => p.name).join("   ·   "),
          ...n.rows.map((r) => r.title),
        ],
      };
    }),
    ...TEMPLATES.map((n): GalleryItem => {
      const [category, label, hint] = byId[n.id];
      return {
        source: "page",
        kind: "templates",
        key: n.id,
        id: n.id,
        title: zh ? label : n.label,
        summary: zh
          ? hint
          : n.id === "meeting"
            ? "Start a transcript and take meeting notes."
            : n.hint,
        category,
        icon: n.id === "meeting" ? "🎙️" : n.id === "tasks" ? "☑️" : "🗒️",
        keywords: label + " " + n.label,
        lines:
          n.id === "meeting"
            ? [zh ? "实时转写" : "Transcript", zh ? "笔记" : "Notes"]
            : n
                .build()
                .flatMap((b) => b.content?.[0]?.text || [])
                .slice(1),
      };
    }),
    ...saved.map(
      (row): GalleryItem => ({
        source: "saved",
        kind: "templates",
        key: "saved-" + row.id,
        row,
        own: true,
        category: "work",
        icon: row.icon ?? "📄",
        title: row.name,
        summary:
          row.description ||
          row.tags?.join(" · ") ||
          (zh ? "数据库模板" : "Database template"),
        lines: row.outline,
      }),
    ),
    ...startupAgents.map(
      (a, index): GalleryItem => ({
        source: "preset",
        kind: "agents",
        key: "agent-" + index,
        index,
        category: index ? "work" : "school",
        title: a.name[i],
        summary: a.description[i],
        icon: a.icon,
        lines: [a.instructions[i]],
        keywords: a.name.join(" "),
      }),
    ),
    ...agents.map(
      (a): GalleryItem => ({
        source: "custom",
        kind: "agents",
        own: true,
        id: a.id,
        key: "custom-" + a.id,
        category: "work",
        title: a.name,
        icon: a.icon,
        summary: a.description,
        lines: a.description ? [a.description] : [],
      }),
    ),
    ...studySkills.map(
      (s): GalleryItem => ({
        source: "skill",
        kind: "skills",
        key: "skill-" + s.id,
        category: s.category,
        title: s.name[i],
        summary: s.summary[i],
        icon: s.icon,
        lines: [...s.steps[i]],
        instruction: s.steps[i]
          .map((line, k) => k + 1 + ". " + line)
          .join("\n"),
        keywords: s.name.join(" "),
      }),
    ),
    ...skills.map(
      (s): GalleryItem => ({
        source: "linked",
        kind: "skills",
        own: true,
        id: s.pageId,
        key: "page-" + s.pageId,
        category: "work",
        title: s.title || (zh ? "无标题" : "Untitled"),
        icon: s.icon ?? "🧩",
        summary: s.description,
        lines: [s.description, ...s.files.map((f) => f.name)].filter(Boolean),
      }),
    ),
  ];
}

export function matchesGalleryItem(item: GalleryItem, query: string) {
  const text = [item.title, item.summary, item.keywords, ...item.lines]
    .join(" ")
    .toLowerCase();
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}
