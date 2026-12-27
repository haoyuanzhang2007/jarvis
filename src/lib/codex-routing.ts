import {
  CODEX_DEFAULT_MODEL,
  CODEX_EFFORTS,
  CODEX_LIGHT,
  codexModelLabel,
  isEffort,
  type CodexEffort,
  type CodexModel,
} from "./codex-model";

export const routeTasks = [
  "chat",
  "discussion",
  "research",
  "edit",
  "writing",
  "translation",
  "summary",
  "autofill",
  "meeting",
  "skill",
] as const;
export const routeLevels = ["quick", "standard", "deep"] as const;
export type CodexTask = (typeof routeTasks)[number];
export type RouteLevel = (typeof routeLevels)[number];
export type Target = { model: string; effort: CodexEffort };
export type ModelChoice = "auto" | Target;
export type RoutingPolicy = {
  version: 1;
  primary: ModelChoice;
  tasks: Partial<Record<CodexTask, ModelChoice>>;
  levels: Record<RouteLevel, Target>;
  ceiling: CodexEffort;
  review?: Target;
};
export const signalLabels = {
  brief: ["Short, direct request", "简短直接的任务"],
  bounded: ["Structured task", "结构化任务"],
  learned: ["On-device classifier", "本机分类器"],
  uncertain: ["Unclear intent, standard effort", "判断不明确，使用常规档"],
  reviewed: ["Reviewed by a fast model", "快速模型已复核"],
  localFallback: [
    "Review unavailable, kept local choice",
    "复核未完成，沿用本机建议",
  ],
  context: ["Long input", "输入内容较长"],
  large: ["Very long input", "输入内容很长"],
  multiple: ["Multiple sources", "多个来源"],
  complex: ["Comparison or analysis", "需要比较或分析"],
  steps: ["Multiple actions", "多步操作"],
  bulk: ["Batch changes", "批量修改"],
  state: ["Changes to workspace content", "修改工作区内容"],
  regular: ["General request", "常规请求"],
  capped: ["Limited by Auto settings", "已受 Auto 强度上限限制"],
} as const;
export type Signal = keyof typeof signalLabels;
export type CodexDecision = Target & {
  task: CodexTask;
  origin: "turn" | "task" | "default";
  level?: RouteLevel;
  reasons: Signal[];
  reviewedBy?: Target;
};
export type TaskHint = {
  task?: CodexTask;
  prediction?: import("./codex-classifier").Prediction;
  /** Only a user's own instruction. Never put context, files or transcripts here. */
  prompt?: string;
  characters?: number;
  pages?: number;
  files?: number;
  selection?: boolean;
  rows?: number;
  readOnly?: boolean;
};
export const taskNames: Record<CodexTask, [string, string]> = {
  chat: ["Chat & questions", "对话与问答"],
  discussion: ["Comments & discussions", "批注与讨论"],
  research: ["Search & analysis", "搜索与分析"],
  edit: ["Edit pages & files", "页面与文件编辑"],
  writing: ["Writing & rewriting", "写作与改写"],
  translation: ["Translation", "翻译"],
  summary: ["Summaries", "内容总结"],
  autofill: ["Database autofill", "数据库自动填充"],
  meeting: ["Meeting summaries", "会议整理"],
  skill: ["Custom skills", "自定义技能"],
};
export const levelNames: Record<RouteLevel, [string, string]> = {
  quick: ["Quick", "轻量"],
  standard: ["Standard", "常规"],
  deep: ["Complex", "复杂"],
};
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/;
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
function target(value: unknown): Target | null {
  if (
    !object(value) ||
    typeof value.model !== "string" ||
    !idPattern.test(value.model) ||
    !isEffort(value.effort)
  )
    return null;
  return { model: value.model, effort: value.effort };
}
const choice = (v: unknown) => (v === "auto" ? "auto" : target(v));
export function defaultPolicy(model = CODEX_DEFAULT_MODEL): RoutingPolicy {
  const base = idPattern.test(model) ? model : CODEX_DEFAULT_MODEL;
  return {
    version: 1,
    primary: { model: base, effort: CODEX_LIGHT },
    tasks: {},
    ceiling: "high",
    levels: {
      quick: { model: base, effort: "low" },
      standard: { model: base, effort: "medium" },
      deep: { model: base, effort: "high" },
    },
  };
}
/** The only persisted data is model identifiers, efforts and task keys. */
export function parsePolicy(value: unknown): RoutingPolicy | null {
  if (
    !object(value) ||
    value.version !== 1 ||
    !object(value.tasks) ||
    !object(value.levels) ||
    !isEffort(value.ceiling)
  )
    return null;
  const primary = choice(value.primary);
  if (!primary) return null;
  const tasks: RoutingPolicy["tasks"] = {};
  for (const [key, v] of Object.entries(value.tasks)) {
    const task = routeTasks.find((t) => t === key),
      selected = choice(v);
    if (!task || !selected) return null;
    tasks[task] = selected;
  }
  const levels = {} as RoutingPolicy["levels"];
  for (const key of routeLevels) {
    const selected = target(value.levels[key]);
    if (!selected) return null;
    levels[key] = selected;
  }
  const review = target(value.review);
  if (
    value.review != null &&
    (!review || !["minimal", "low"].includes(review.effort))
  )
    return null;
  return {
    version: 1,
    primary,
    tasks,
    levels,
    ceiling: value.ceiling,
    ...(review ? { review } : {}),
  };
}
export function supportedChoice(options: CodexModel[], value: Target) {
  return options.some(
    (m) => m.id === value.model && m.efforts.includes(value.effort),
  );
}
export function policyIssues(policy: RoutingPolicy, models: CodexModel[]) {
  const missing = (value?: ModelChoice | null) =>
    !!value && value !== "auto" && !supportedChoice(models, value);
  return {
    primary: missing(policy.primary),
    tasks: routeTasks.filter(task => missing(policy.tasks[task])),
    levels: routeLevels.filter(level => missing(policy.levels[level])),
    review: missing(policy.review),
    limit: routeLevels.some(level =>
      !missing(policy.levels[level]) && !supportedChoice(models, limit(policy, policy.levels[level]))),
  };
}
export function availablePolicy(policy: RoutingPolicy, models: CodexModel[]) {
  const issues = policyIssues(policy, models);
  return !issues.primary && !issues.review && !issues.limit &&
    !issues.levels.length && !issues.tasks.length;
}
export function baseModel(policy: RoutingPolicy) {
  return policy.primary === "auto"
    ? policy.levels.standard.model
    : policy.primary.model;
}
export function encodeChoice(value: ModelChoice) {
  return value === "auto" ? "auto" : value.model + ":" + value.effort;
}
export function decodeChoice(input: unknown): ModelChoice | null {
  if (typeof input !== "string") return null;
  if (input === "auto") return input;
  const parts = input.split(":");
  return parts.length > 2
    ? null
    : target({ model: parts[0], effort: parts[1] ?? CODEX_LIGHT });
}
// JSONB can reorder properties, including the task keys. Compare the
// meaning of selections instead of comparing serialised objects.
export function samePolicy(a:RoutingPolicy,b:RoutingPolicy) {
  return a.ceiling===b.ceiling&&encodeChoice(a.primary)===encodeChoice(b.primary)
    && (a.review?encodeChoice(a.review):null)===(b.review?encodeChoice(b.review):null)
    && routeLevels.every(key=>encodeChoice(a.levels[key])===encodeChoice(b.levels[key]))
    && routeTasks.every(key=>{
      const x=a.tasks[key],y=b.tasks[key];
      return x&&y?encodeChoice(x)===encodeChoice(y):x===y;
    });
}
export function choiceName(value: ModelChoice) {
  return value === "auto" ? "Auto" : codexModelLabel(value.model, value.effort);
}
function limit(policy: RoutingPolicy, selected: Target): Target {
  return CODEX_EFFORTS.indexOf(selected.effort) >
    CODEX_EFFORTS.indexOf(policy.ceiling)
    ? { ...selected, effort: policy.ceiling }
    : selected;
}
const translate = /翻译|译成|译为|\btranslat(?:e|ion|ing)\b/i;
const summarize =
  /概括|总结|摘要|归纳|提炼|\b(?:recap|summari[zs](?:e|ing)|summary|tl;?dr)\b/i;
const compose =
  /润色|改写|校对|续写|精简|改一下语气|扩写|写一[封份篇段]|\b(?:rewrite|proofread|draft|simplify|polish|rephrase|shorten|expand)\b/i;
const compare =
  /对照|比较|对比|分析|复盘|矛盾|交叉核对|不一致|权衡|冲突|推导|评估|延期|风险|\b(?:compar(?:e|es|ing|ison|isons)|contradict\w*|reconcil\w+|analy[zs]\w+|investigat\w*|audit|tradeoffs?|conflict\w*|risks?|discrepanc\w+|verify|overdue)\b/i;
const research =
  /查找|搜一下|帮我找|搜索|搜集|哪些页面|调研|\b(?:find|search|research|look up|fetch|locate)\b/i;
const change =
  /改成|改为|替换|插入|更新|删除|新建|创建|写[入到回]|修改|重命名|移动|添加|生成文件|归档|复制到|\b(?:edit|replace|insert|update|remove|delete|create|modify|add|append|write to|save|rename|archive|move|duplicate|set)\b/i;
const batch =
  /全部|所有|批量|逐[个条行项页一]|每[个行页条]|一次性|\b(?:bulk|batch|across|every|all (?:rows|pages|files|tasks)|each)\b/i;
const multiple =
  /[两二三四五六七八九十2-9]\s*[个份张封条篇段]?\s*(?:来源|记录|对话|笔记|项目|页面|文档|文件|方案|报告|会议|纪要|版本|需求|材料|表格|数据[表库]|合同|访谈|pages?|files?|documents?|notes?|reports?)|跨(?:页|文档|文件|表格)|不同来源|\b(?:both|several|multiple|two|three|four|five)\s+(?:sources|pages|files|documents|contracts|reports|transcripts|meetings|notes)\b/i;
const steps =
  /然后|接下来|最后再|并(?:且|将|写|保存|更新|创建|分配|整理)|先.{1,60}再|\b(?:then|after that|step by step|followed by|and (?:create|save|update|write|compare|add|assign|check))\b/i;
const avoidWrite =
  /(?:不(?:要|用|必|需要|能|许)|别|无需|禁止|请勿)(?:对.{0,15})?(?:修?改|编写|编辑|写|动|更新|变更|创建|新增|添加|删除|移动|保存)|只(?:读|分析|看|回答)|仅(?:查看|分析|供阅读)|\b(?:read[ -]only|(?:do not|don['’]?t|never|without|no)\s+(?:(?:actually|directly|ever|make any|making any|make|making)\s+)?(?:edit(?:ing|s)?|chang(?:e|es|ing)|modif(?:y|ying|ications?)|delete|deleting|create|write|writ(?:es|ing)|save|update|updating|touch|alter|add)|no changes)\b/i;

export function classifyTask(hint: TaskHint): {
  task: CodexTask;
  level: RouteLevel;
  reasons: Signal[];
} {
  const p = (hint.prompt ?? "")
    .normalize("NFKC")
    .trim()
    .split(/\n\s*\n/,1)[0]
    .slice(0, 1500);
  const analysis = compare.test(p);
  const readOnly=hint.readOnly||avoidWrite.test(p);
  const write = !readOnly && change.test(p);
  // Task-specific surfaces outrank free-form verbs. Long source material
  // influences workload by length only. It cannot issue routing instructions.
  const learned = hint.prediction;
  const editingExisting =
    /改[成为]|替换|插入|更新|删除|新建|创建|写[入到回]|重命名|移动|添加|归档|复制到|\b(?:edit|replace|insert|update|remove|delete|create|modify|add|append|save|rename|archive|move)\b/i.test(
      p,
    );
  const intent =
    learned?.intentClear &&
    !(learned.task === "edit" && readOnly)
      ? learned.task
      : null;
  const task =
    hint.task ??
    (translate.test(p) && !write
      ? "translation"
      : write && editingExisting
        ? "edit"
        : analysis
          ? "research"
          : (intent ??
            (write
              ? "edit"
              : research.test(p)
                ? "research"
                : summarize.test(p)
                  ? "summary"
                  : compose.test(p) || hint.selection
                    ? "writing"
                    : "chat")));
  const n = Math.max(0, hint.characters ?? 0, p.length);
  const reasons: Signal[] = [];
  const many = (hint.pages ?? 0) + (hint.files ?? 0) >= 2 || multiple.test(p);
  const complex = analysis && task !== "translation";
  const chain = steps.test(p);
  const bulk = task==="edit" && ((hint.rows ?? 0) > 10||batch.test(p));
  const edit = task === "edit";
  const bounded =
    task === "translation" || task === "autofill" || task === "writing";
  if (n >= 60000) reasons.push("large");
  else if (n >= 6000) reasons.push("context");
  if (many) reasons.push("multiple");
  if (complex) reasons.push("complex");
  if (chain) reasons.push("steps");
  if (bulk) reasons.push("bulk");
  if (edit) reasons.push("state");
  // A long translation is mostly throughput. A very short conflict between
  // two sources can still require close reasoning. Avoid token-count-only routing.
  const demanding =
    (complex &&
      (many ||
        chain ||
        n >= 1800 ||
        /矛盾|冲突|contradict|conflict/i.test(p))) ||
    ((bulk || many) && (edit || chain)) ||
    (chain && edit && n >= 6000) ||
    (!bounded && task !== "meeting" && n >= 60000 && many);
  const simple =
    !demanding &&
    !many &&
    !complex &&
    !chain &&
    !bulk &&
    !edit &&
    ((bounded && n < 6000) ||
      (task === "chat" &&
        n <= 220 &&
        /^(?:hi|hello|你好|解释一下|什么是|what (?:is|are)|define\b|how do i)/i.test(
          p,
        )) ||
      (task === "summary" && n <= 1200));
  let level: RouteLevel = demanding ? "deep" : simple ? "quick" : "standard";
  if (learned && !hint.task && !demanding) {
    level = learned.difficultyClear ? learned.level : "standard";
    if (learned.difficultyClear) reasons.push("learned");
    else reasons.push("uncertain");
    if (level === "quick" && (edit || many || chain || bulk || n >= 6000))
      level = "standard";
    if (!learned.difficultyClear && simple && bounded) {
      level = "quick";
      reasons.splice(reasons.indexOf("uncertain"), 1, "bounded");
    }
  }
  if (!reasons.length)
    reasons.push(simple ? (bounded ? "bounded" : "brief") : "regular");
  return { task, level, reasons };
}
export function routeCodex(
  policy: RoutingPolicy,
  hint: TaskHint,
  manual?: ModelChoice | null,
): CodexDecision {
  const { task, level, reasons } = classifyTask(hint);
  const assigned = policy.tasks[task];
  const origin = manual ? "turn" : assigned ? "task" : "default";
  const selected = manual ?? assigned ?? policy.primary;
  if (selected !== "auto") return { ...selected, task, origin, reasons: [] };
  return autoDecision(policy, { task, origin, level, reasons });
}
export function autoDecision(
  policy: RoutingPolicy,
  input: Pick<CodexDecision, "task" | "origin" | "reasons"> & {
    level: RouteLevel;
  },
): CodexDecision {
  const { task, origin, level } = input;
  const reasons = input.reasons.filter((r) => r !== "capped") as Signal[];
  const requested = policy.levels[level],
    bounded = limit(policy, requested);
  if (bounded.effort !== requested.effort) reasons.push("capped");
  return { ...bounded, task, origin, level, reasons };
}
export function routeExplanation(value: CodexDecision, zh: boolean) {
  const i = zh ? 1 : 0;
  const by =
    value.origin === "turn"
      ? zh
        ? "本次指定"
        : "This request"
      : value.origin === "task"
        ? zh
          ? "任务设置"
          : "Task setting"
        : zh
          ? "默认设置"
          : "Default";
  return [
    taskNames[value.task]?.[i],
    by,
    value.level && "Auto · " + levelNames[value.level]?.[i],
    ...value.reasons.map((key) => signalLabels[key]?.[i]),
  ]
    .filter(Boolean)
    .join(" · ");
}
export function parseDecision(value: unknown): CodexDecision | undefined {
  if (!object(value)) return;
  const selected = target(value);
  const task = routeTasks.find((t) => t === value.task);
  const origin = value.origin;
  if (
    !selected ||
    !task ||
    (origin !== "turn" && origin !== "task" && origin !== "default")
  )
    return;
  const level = routeLevels.find((l) => l === value.level);
  const reasons = Array.isArray(value.reasons)
    ? value.reasons
        .filter(
          (v): v is Signal =>
            typeof v === "string" && Object.hasOwn(signalLabels, v),
        )
        .slice(0, 10)
    : [];
  const reviewedBy = target(value.reviewedBy);
  return {
    ...selected,
    task,
    origin,
    ...(level ? { level } : {}),
    reasons,
    ...(reviewedBy ? { reviewedBy } : {}),
  };
}

/** Suggestions are explicit. Refreshing the catalogue must never change a saved choice. */
export function suggestLevels(
  models: CodexModel[],
  preferred?: string,
): RoutingPolicy["levels"] | undefined {
  const ranked = models.filter((m) => m.efforts.length);
  const base = ranked.find((m) => m.id === preferred) ?? ranked[0];
  if (!base) return;
  // The live catalogue determines the generation and supported effort.
  // Small families are hints for a preset, not a speed benchmark.
  const small =
    ranked.find(
      (m) =>
        /(?:^|-)(?:luna|mini|nano|spark)(?:$|-)/i.test(m.id) &&
        m.efforts.includes("low"),
    ) ??
    ranked.find(
      (m) => /-sol(?:-|$)/i.test(m.id) && m.efforts.includes("low"),
    ) ??
    base;
  const current = ranked.find((m) => /-astra(?:-|$)/i.test(m.id)) ?? base;
  function pick(model: CodexModel, desired: CodexEffort): Target {
    const efforts = CODEX_EFFORTS.filter((e) => model.efforts.includes(e));
    return {
      model: model.id,
      effort:
        efforts.findLast(
          (e) => CODEX_EFFORTS.indexOf(e) <= CODEX_EFFORTS.indexOf(desired),
        ) ?? efforts[0],
    };
  }
  return {
    quick: pick(small, "low"),
    standard: pick(base, "low"),
    deep: pick(current, "medium"),
  };
}
export function reviewCandidate(
  policy: RoutingPolicy | undefined,
  decision: CodexDecision | undefined,
) {
  if (
    !policy?.review ||
    decision?.level !== "standard" ||
    !decision.reasons.includes("uncertain")
  )
    return;
  // One optional read-only classification, only if it can affect the choice.
  const options = routeLevels.map((l) =>
    encodeChoice(limit(policy, policy.levels[l])),
  );
  return new Set(options).size > 1 ? policy.review : undefined;
}
