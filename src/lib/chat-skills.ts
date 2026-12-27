import type { ChatMention } from "./chat-mentions";
import { skillTitle, type AgentSkill } from "./agent-skills";
import type { PromptTemplate } from "./ai-prompt-library";

export type ChatSlash = ChatMention;
export function chatSlashAt(
  text: string,
  start: number,
  end: number,
  previous: string,
  open: ChatSlash | null,
): ChatSlash | null {
  if (start !== end || start < 1 || start > text.length) return null;
  const match = /(?:^|[\s(（，。])[/／]([^\r\n\t@＠/／]{0,64})$/u.exec(
    text.slice(0, start),
  );
  if (!match || /^\s/.test(match[1])) return null;
  const from = start - match[1].length - 1;
  // Paste and composition commits may insert the command in one input.
  // Dismissing with Escape must not reopen it on the very next character.
  if (
    open?.from !== from &&
    previous.slice(0, from + 1) === text.slice(0, from + 1)
  )
    return null;
  return { from, to: start, query: match[1] };
}

export function replaceChatSlash(
  text: string,
  range: ChatSlash,
  insert: string,
) {
  const before = text.slice(0, range.from);
  let tail = text.slice(range.to);
  if (insert && !/^\s/.test(tail) && tail) insert += " ";
  if (!insert && (!before || /\s$/.test(before))) tail = tail.replace(/^ /, "");
  const result = before + insert + tail;
  return { text: result, caret: before.length + insert.length };
}

const builtins = [
  [
    "improve",
    "Improve writing",
    "改进写作",
    "Improve the wording and flow while keeping my meaning.",
    "润色文字，保留原意和语气。",
    "rewrite 优化 润色",
  ],
  [
    "proofread",
    "Proofread",
    "校对",
    "Fix grammar, spelling, and punctuation without changing my style.",
    "纠正错别字、语法和标点，保留我的写作风格。",
    "spelling grammar 纠错 拼写 语法",
  ],
  [
    "explain",
    "Explain",
    "解释",
    "Explain this in plain language with a short example.",
    "用通俗的语言解释这段内容，再举一个简短例子。",
    "clarify 解读",
  ],
  [
    "reformat",
    "Reformat",
    "调整格式",
    "Reformat this for readability with headings and lists. Preserve the wording.",
    "整理格式，用标题和列表区分层次，保留原文。",
    "format 排版",
  ],
  [
    "summary",
    "Summarize",
    "总结",
    "Summarize the key points in a short bulleted list.",
    "用简短的项目符号列表总结要点。",
    "summarise 摘要 概括",
  ],
  [
    "tasks",
    "Find action items",
    "提取待办事项",
    "Extract the action items with owners and deadlines where stated. Use a checklist.",
    "用待办清单列出行动项，注明原文中提到的负责人和截止日期。",
    "todo task 任务 行动项",
  ],
  [
    "translate",
    "Translate",
    "翻译",
    "Translate this into English. Preserve the formatting.",
    "翻译成简体中文，保留原来的排版。",
    "language 中文 英文",
  ],
  [
    "brief",
    "Make shorter",
    "缩短",
    "Make this more concise without losing important details.",
    "精简文字，保留重要细节。",
    "shorten concise 简短",
  ],
  [
    "table",
    "Turn into a table",
    "转为表格",
    "Organize this into a table with clear column headers.",
    "整理成带有清晰列标题的表格。",
    "database 数据库",
  ],
  [
    "continue",
    "Continue writing",
    "继续写作",
    "Continue this in the same style and voice.",
    "沿用原文的风格和语气继续写作。",
    "extend 续写",
  ],
] as const;

export type ChatBuiltin = (typeof builtins)[number][0];
export type ChatCommand = {
  id: string;
  label: string;
  hint?: string;
} & (
  | { kind: "skill"; skill: AgentSkill }
  | { kind: "prompt"; prompt: PromptTemplate }
  | { kind: "builtin"; key: ChatBuiltin; body: string }
);
export function chatCommands(
  skills: AgentSkill[],
  prompts: PromptTemplate[],
  query: string,
  zh: boolean,
): ChatCommand[] {
  const normalize = (s: string) => s.normalize("NFKC").toLowerCase().trim();
  const q = normalize(query);
  const rank = (item: string, aliases: string) => {
    const label = normalize(item);
    return q === "" || label === q
      ? 0
      : label.startsWith(q)
        ? 1
        : label.includes(q)
          ? 2
          : normalize(aliases).includes(q)
            ? 3
            : 4;
  };
  const entries: { command: ChatCommand; score: number }[] = [];
  const add = (command: ChatCommand, aliases: string) => {
    const score = rank(command.label, aliases);
    if (score < 4) entries.push({ command, score });
  };
  for (const skill of skills) {
    if (!skill.enabled) continue;
    add(
      {
        kind: "skill",
        id: "page:" + skill.pageId,
        label: skillTitle(skill, zh),
        skill,
        hint: skill.description,
      },
      "skills 技能 " + skill.description,
    );
  }
  for (const prompt of prompts) {
    const hint =
      prompt.scope === "personal"
        ? zh
          ? "个人"
          : "Personal"
        : zh
          ? "共享"
          : "Shared";
    add(
      {
        kind: "prompt",
        id: "prompt:" + prompt.id,
        label: prompt.name,
        hint,
        prompt,
      },
      "prompts 提示词 " + (prompt.tags ?? []).join(" "),
    );
  }
  for (const [key, en, cn, body, local, keywords] of builtins) {
    add(
      {
        kind: "builtin",
        id: key,
        label: zh ? cn : en,
        key,
        body: zh || /\p{Script=Han}/u.test(q) ? local : body,
      },
      [en, cn, keywords, "skills 技能"].join(" "),
    );
  }
  return entries.sort((a, b) => a.score - b.score).map((x) => x.command);
}

/** Compute a range relative to the current text block after removing the
 * command. A hard break delimits a line. U+FFFC represents a one-unit atom. */
export function slashSkillLine(before: string, after: string) {
  const lastBreak = before.lastIndexOf("\n");
  const end = after.indexOf("\n");
  const left = before.slice(lastBreak + 1),
    right = end < 0 ? after : after.slice(0, end);
  const cut =
    left.endsWith(" ") && !right && left.length > 1 && /\S/.test(left.at(-2)!)
      ? 1
      : 0;
  const line = left.slice(0, left.length - cut) + right;
  if (!line.replaceAll("\uFFFC", "").trim()) return null;
  return {
    from: lastBreak + 1 + line.length - line.trimStart().length,
    to: lastBreak + 1 + line.trimEnd().length,
    cut,
  };
}
