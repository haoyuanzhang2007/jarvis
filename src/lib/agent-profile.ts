import { PROJECT_NAME } from "./project-info";

// Keep an accessory as a stable key. A preference is not HTML, CSS or a URL.
export const ACCESSORIES = [
  "none",
  "pencil",
  "flower",
  "hat",
  "scarf",
  "glasses",
  "duck",
  "cat",
  "strawberry",
  "headphones",
  "cap",
  "crown",
  "star",
  "ribbon",
  "mustache",
  "sun",
] as const;
export type Accessory = (typeof ACCESSORIES)[number];
export const accessoryNames: Record<Accessory, [string, string]> = {
  none: ["None", "无"],
  pencil: ["Pencil", "铅笔"],
  flower: ["Flower", "花朵"],
  hat: ["Hiking hat", "徒步帽"],
  scarf: ["Scarf", "围巾"],
  glasses: ["Glasses", "眼镜"],
  duck: ["Rubber duck", "小黄鸭"],
  cat: ["Cat", "小猫"],
  strawberry: ["Strawberry", "草莓"],
  headphones: ["Headphones", "耳机"],
  cap: ["Baseball cap", "棒球帽"],
  crown: ["Crown", "皇冠"],
  star: ["Star", "星星"],
  ribbon: ["Bow", "蝴蝶结"],
  mustache: ["Mustache", "胡子"],
  sun: ["Sun", "太阳"],
};
export type AgentProfile = {
  name: string;
  accessory: Accessory;
  instructions: null | { id: string; title: string; icon: string | null };
  meetingInstructions?: null | { id: string; title: string; icon: string | null };
  version: string | null;
};
export const DEFAULT_PROFILE: AgentProfile = {
  name: PROJECT_NAME,
  accessory: "none",
  instructions: null,
  meetingInstructions: null,
  version: null,
};

/** Only the old built-in assistant label is an alias. Personal names stay intact. */
export function assistantDisplayName(name?: string | null) {
  return !name || name === "Latent AI" ? DEFAULT_PROFILE.name : name;
}

export const INSTRUCTION_KINDS = [
  "custom",
  "study",
  "writing",
  "project",
] as const;
export type InstructionKind = (typeof INSTRUCTION_KINDS)[number];
export const instructionLabels: Record<InstructionKind, [string, string]> = {
  custom: ["Create your own", "创建自己的指令"],
  study: ["Study partner", "学习伙伴"],
  writing: ["Writing partner", "写作伙伴"],
  project: ["Project manager", "项目经理"],
};

export function instructionExample(kind: InstructionKind, zh: boolean) {
  const title =
    kind === "custom"
      ? zh
        ? "我的 Jarvis"
        : "My Jarvis"
      : instructionLabels[kind][zh ? 1 : 0];
  const sample: Record<InstructionKind, [string, string]> = {
    custom: [
      "Start with the answer. Keep it concise and use examples when they help.",
      "先给结论，保持简洁。需要时举例说明。",
    ],
    study: [
      "Explain one idea at a time. Start from what I already know, then work through an example. Distinguish the course material from your own explanation and point out anything that the sources leave open.",
      "一次讲清一个概念。先联系我已经掌握的内容，再完整推演一个例子。区分课程原文和你的讲解，标明资料里没讲清楚的部分。",
    ],
    writing: [
      "Keep my meaning, facts and voice. Prefer a concrete example to an abstract claim. Flag uncertain details instead of filling them in. When I ask for a revision, preserve the surrounding structure and formatting.",
      "保留我的原意、事实和语气。用具体例子说明抽象观点。标明不确定的细节。按要求修改时，请保留周围内容的层级和格式。",
    ],
    project: [
      "Open with progress and blockers. Separate decisions from proposals. When summarizing work, include owners and dates only if they are supported by the sources, and link to the evidence.",
      "先说明进展和阻碍，区分已确定的决策和提议。总结工作时只列出资料中明确的负责人及日期，附上来源。",
    ],
  };
  const headings = zh
    ? ["沟通方式", "关于我", "优先参考的资料"]
    : ["How to respond", "About me", "Preferred sources"];
  return {
    title,
    markdown: [
      "## " + headings[0],
      sample[kind][zh ? 1 : 0],
      "## " + headings[1],
      "## " + headings[2],
    ].join("\n\n"),
  };
}
