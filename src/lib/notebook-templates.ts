import type { RichNode } from "./blocks";
import { templateContent, type TemplateId } from "./templates";

export type NotebookId = "lecture" | "semester" | "reading";
type Pair = [string, string];
type Section = [Pair, Pair];
type Notebook = {
  id: NotebookId;
  icon: string;
  name: Pair;
  description: Pair;
  sections: Section[];
};
export const notebooks: Notebook[] = [
  {
    id: "lecture",
    icon: "📖",
    name: ["Lecture notes", "课堂笔记"],
    description: [
      "Keep the core idea, a worked example and your questions together.",
      "把核心概念、解题示例和待解决的问题放在一起。",
    ],
    sections: [
      [
        ["Source", "来源"],
        ["Course, lecture date and slide numbers", "课程、日期与课件页码"],
      ],
      [
        ["Key idea", "核心概念"],
        [
          "What does it explain? Under what conditions does it hold?",
          "它解释了什么现象？在什么条件下成立？",
        ],
      ],
      [
        ["Worked example", "例题详解"],
        [
          "Write down the inputs, the steps and how you checked the result.",
          "写下已知条件、推导步骤和验证方法。",
        ],
      ],
      [
        ["Follow up", "课后复习"],
        [
          "Try a different input and explain what changed.",
          "换一个输入，解释结果为什么会变化。",
        ],
      ],
    ],
  },
  {
    id: "semester",
    icon: "📚",
    name: ["Semester planner", "学期计划"],
    description: [
      "Organize classes, assignments and exam dates in one place.",
      "在一页里安排课程、作业和考试。",
    ],
    sections: [
      [
        ["Courses", "课程表"],
        [
          "Add course names, room numbers and links to your notes.",
          "记录课程名称、教室和笔记链接。",
        ],
      ],
      [
        ["This week", "本周安排"],
        [
          "Choose a reading or problem set to complete.",
          "选择本周要完成的阅读或习题。",
        ],
      ],
      [
        ["Deadlines", "截止日期"],
        [
          "Record the due date and submission instructions for each assignment.",
          "记录每项作业的截止日期和提交要求。",
        ],
      ],
      [
        ["Revision", "复习安排"],
        [
          "Set aside time for each topic before the exam.",
          "为每个考点安排复习时间。",
        ],
      ],
    ],
  },
  {
    id: "reading",
    icon: "🔖",
    name: ["Reading journal", "阅读笔记"],
    description: [
      "Connect claims to the evidence in your sources.",
      "把每个观点与原文证据对应起来。",
    ],
    sections: [
      [
        ["Reference", "文献"],
        ["Title, author, year and source link", "标题、作者、年份与来源链接"],
      ],
      [
        ["Argument", "主要论点"],
        ["What is the author trying to show?", "作者想说明什么？"],
      ],
      [
        ["Evidence", "原文证据"],
        [
          "Add a page number for each finding you want to cite.",
          "为准备引用的发现标出页码。",
        ],
      ],
      [
        ["My notes", "个人思考"],
        [
          "Make a connection to an earlier reading.",
          "记录它与之前读过的资料有何联系。",
        ],
      ],
    ],
  },
];

export function notebookContent(
  id: NotebookId | TemplateId,
  zh: boolean,
): RichNode[] {
  const notebook = notebooks.find((b) => b.id === id);
  if (!notebook) return templateContent(id as TemplateId);
  const i = zh ? 1 : 0;
  const text = (value: string) => [{ type: "text", text: value }];
  return [
    ...notebook.sections.flatMap(([label, question]) => [
      { type: "heading", attrs: { level: 2 }, content: text(label[i]) },
      { type: "paragraph", content: text(question[i]) },
    ]),
  ];
}
