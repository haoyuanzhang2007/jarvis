import type { AgentChange } from "./agent-changes";

/** Locations are tied to the original page, even after accepting a sibling.
 * step identifies an existing receipt, so Undo needs no second write path. */
export type AgentSuggestion = {
  id: string;
  pageId: string;
  title: string;
  blockId: string;
  root: number;
  from: number;
  find: string;
  text: string;
  reason?: string;
  status: "pending" | "accepted" | "dismissed";
  step?: number;
};

export function suggestionState(
  item: AgentSuggestion,
  changes: readonly AgentChange[],
) {
  if (
    item.status === "accepted" &&
    item.step != null &&
    changes[item.step]?.undone
  )
    return "undone";
  return item.status;
}

export function suggestionPosition(
  item: AgentSuggestion,
  items: readonly AgentSuggestion[],
  changes: readonly AgentChange[],
) {
  let from = item.from;
  for (const other of items) {
    if (
      other.pageId === item.pageId &&
      other.root === item.root &&
      other.from < item.from &&
      suggestionState(other, changes) === "accepted"
    )
      from += other.text.length - other.find.length;
  }
  return { root: item.root, from };
}

/** Treat quoted examples, reference labels and fenced material as source
 * text. Only the latest instruction can turn an ordinary run into review. */
function instruction(input: string) {
  return input
    .normalize("NFKC")
    .replace(/^(?:[ \t]*>).*$/gm, " ")
    .replace(/(`{3,}|~{3,})[\s\S]*?(?:\1|(?![\s\S]))|`[^`\n]+`/g, " ")
    .replace(/!?\[[^\]\n]*\]\([^\n)]*\)|(?:https?:\/\/|www\.)\S+/gi, " ")
    .replace(
      /“[^”\n]*”|「[^」\n]*」|『[^』\n]*』|《[^》\n]*》|"[^"\n]*"|(?:^|\s)'[^'\n]+'(?=\s|[.,!?]|$)/gu,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
}

type EditingIntent = "agent" | "suggest" | "read";

const publishAdvice = [
  /(?:修改|修订|校对|润色|编辑)建议(?:并|然后|再|直接)?(?:写到|写入|写进|保存到|放进|放到|追加到|插入到)/u,
  /(?:把|将|让).{0,24}建议.{0,14}(?:写入|写进|加到|保存|整理成|列入|追加|应用|放到|插入|补充到|做成)/u,
  /(?:写入|写进|放进|添加|补充|追加|保存|创建|新建|插入)(?:.{0,12}(?:一节|一章|一段|一份|一页|一个|这份|这些|相关的|有关的))?(?:修改|修订|润色|改写|校对|编辑)建议/u,
  /\b(?:append|add|save|insert|publish|write|post|copy)\b.{0,46}\b(?:suggested|proposed) (?:edits?|changes?|revisions?)\b/i,
];
const declineOrApply = [
  /(?:不要|不用|无需|别|取消)(?:再|先|只)?(?:给(?:出|我)?|提(?:供|出)?)?(?:修改|编辑|修订|润色)?建议/u,
  /(?:按(?:照)?|根据|采纳|采用|应用)(?:你|以上|上面|这些|全部|之前|刚才|的|\s){0,10}(?:修改)?建议/u,
  /\b(?:do not|don't|don’t|never|stop|instead of|rather than)\s+(?:just\s+)?(?:suggest|propos)\w*/i,
  /\b(?:apply|accept|implement|incorporate|use|skip)\s+(?:(?:your|all|these|those|the|previous|suggested|proposed)\s+){0,4}(?:suggestions|edits|changes)\b/i,
];
const requestApproval = [
  /\b(?:wait for (?:me to approve|my (?:approval|confirmation))|before (?:editing|changing|writing) anything.{0,30}approve)\b/i,
  /(?:等我|让我)(?:先)?(?:审核|审阅|确认|批准)(?:之后|过了|一下|$)/u,
  /(?:逐条|逐项)(?:确认|审阅|审核|采纳)|(?:先|让我|等我)(?:审阅|确认|审核|批准)(?:后|再|才)/u,
  /\b(?:edits?|changes?|revisions?) for (?:my )?(?:review|approval)\b/i,
  /\b(?:let me|I (?:want|need) to) (?:review|approve) (?:the |your |each |every )?(?:edits?|changes?|revisions?)\b/i,
];
const askForAdvice = [
  /(?:修改|修订|润色|改写|校对|编辑)(?:的)?建议|建议(?:修改|编辑|修订)(?:模式)?/u,
  /(?:先|只)(?:提|给|列)(?:出|我)?(?:逐条|具体)?建议/u,
  /\b(?:suggest(?:ed)?|propose)(?:\s+(?:specific|line[- ]by[- ]line|individual|grammar|wording|text|copy|precise|concrete))?\s+(?:edits?|revisions?|changes?)\b/i,
];
const doNotWrite = [
  /(?:不要|别|不许|不允许|禁止|无需|不用|先不|暂时不|不做)(?:直接|自动|现在|做任何|进行任何|对.{0,9}进行|(?:把|将).{0,20})?(?:改(?:动|写)?|修改|编辑|写入|写进|保存|更新|执行|创建|删除|应用|动(?:文件|文档|页面|正文|原文|标题|这|开头|结尾))/u,
  /\b(?:do not|don't|don’t|never)\s+(?:make (?:any )?(?:changes?|edits?|modifications?)|(?:(?:directly|automatically) )?(?:edit|modify|save|write|change|update|apply|insert|append|delete|touch|revise|rewrite|remove|replace))\b/i,
  /\bwithout (?:editing|modifying|writing|saving|applying|making (?:any )?(?:changes?|edits?))\b/i,
  /^(?:please )?no (?:writes?|changes|edits|modifications)\b/i,
];

// A request for a reply or a blanket prohibition takes precedence over a
// verb like "write" elsewhere in the sentence. A restriction on one target
// alone is handled separately, so other explicitly requested edits can run.
const answerOnly = [
  /(?:只|仅)(?:分析|讨论|解释|核对|查看).{0,18}不(?:改|做改动|写入|修改|动)|我没有要求你(?:改|写入|保存|编辑)/u,
  /^(?:请(?:你)?)?(?:只读(?:模式|分析|查看|检查|这|的|\s|$)|(?:只|仅)(?:在|通过)(?:这里|聊天|对话|回复|消息)|(?:只|仅)(?:做)?(?:分析|解释|阅读|讨论|问答|回答|总结)(?:一下)?(?:\s|$))/u,
  /(?:不要|别|不许|禁止|不允许|无需|先不)(?:(?:做|进行|有)?任何(?:写入|更改|修改|改动|编辑|操作)|(?:改动?|修改|写入|编辑|动|删除)任何(?:内容|东西|文档|文件|页面|数据|$))/u,
  /^(?:please )?(?:read[- ]only|only (?:provide |give |give me )?(?:advice|feedback|an explanation|a review)|(?:give |provide )?(?:advice|feedback|review) only)\b/i,
  /\b(?:I (?:only|just) (?:want|need) (?:a review|advice|feedback)|(?:reply|respond|answer) (?:here|in (?:this |the )?(?:chat|conversation)) only)\b/i,
  /\b(?:don't|do not|don’t|never)\s+(?:make (?:any )?(?:changes?|edits?)|(?:edit|write|touch|change|save|modify) (?:anything|any files?))\s*$/i,
  /^no (?:changes|edits|writes|modifications)(?: (?:or (?:changes|edits)|to anything|allowed|please|at all))?$/i,
];

const writeElsewhere = [
  /^(?:但|只要|然后|只需|请|需要|只|仅|直接|在|另外|并|还是|帮我|你|可以|继续|把|将|改为|我现在让你){0,5}(?:修改|改写|编辑|保存|更新|写入|插入|追加|创建|新建|另建|补充|添加|删除|替换|调整|重写|改(?:第|这|最|开|结|正|好|全文|标题|报告))/u,
  /(?:按|应用|采纳|采用|结合|依据|根据|参考).{0,24}建议.{0,10}(?:改|调整|更新|润色)/u,
  /(?:结合|依据|根据|参考).{0,24}(?:修改|调整|更新|重写|改写|替换)(?:全文|整篇|其余|其他|剩下|这篇|第|标题|正文|文末)/u,
  /(?:新页面|另一个页面|新文件|新的一页|新建的页面)(?:中|里)?(?:另行|单独)?(?:写|生成|添加|整理|放|总结|归纳|创建)/u,
  /^(?:please |only |just |instead |then )*(?:edit|modify|save|change|update|apply|insert|append|create|delete|revise|rewrite|replace|remove)\b/i,
  /^(?:please |only |just |instead |then )*(?:put|write|add|copy|move)\b.{0,60}\b(?:page|document|file|heading|title|body|chapter|section|paragraph|conclusion|table|database)\b/i,
  /\b(?:apply|use|implement|accept) (?:the |top |your |previous |these |my )*(?:changes|suggestions|edits)\b/i,
];

function clauses(text: string) {
  return text
    .replace(
      /([^\s先])(?=(?:只|仅)(?:改|修改|编辑|更新|重写|调整)|(?:不要|别|禁止|不许)(?:改|修改|编辑|动|重写|保存|写入))/gu,
      "$1,",
    )
    .split(
      /[。！？、,.;!?]|\bbut\b|而是|\s+(?=(?:just|only)\s+(?:edit|revise|rewrite|replace|modify|update|change)\b|(?:do not|don't|don’t)\s+(?:change|edit|modify|rewrite|touch|revise)\b)/iu,
    )
    .map((part) => part.trim())
    .filter(Boolean);
}
const explaining =
  /^(?:请(?:你)?(?:告诉我|解释|介绍)|什么是|怎么(?:用|开启)|如何(?:使用|开启)|what (?:is|are|does)|how (?:do|can|would) I|explain (?:the|what|how))/i;

function any(patterns: RegExp[], text: string) {
  return patterns.some((pattern) => pattern.test(text));
}

/** Reflect a clear request for review or a read-only turn in the actual
 * tool list. Do not interpret a restriction on one paragraph as a ban on
 * a separate, explicit instruction to edit another paragraph or page. */
export function editingIntent(input: string): EditingIntent {
  const text = instruction(input);
  if (!text) return "agent";
  const parts = clauses(text);
  let proposal = false,
    approval = false,
    readOnly = false,
    replyOnly = false,
    write = false;
  for (const part of parts) {
    if (explaining.test(part)) continue;
    const advice = any(publishAdvice, part);
    const rejected = any(declineOrApply, part);
    const blocked = any(doNotWrite, part);
    const leaveOriginal =
      /(?:先别|不要直接|暂时不|先不|只提建议.{0,5}不)(?:改(?:动|写)?|修改|写入)(?:正文|原文|页面|文章|文档)/u.test(
        part,
      );
    if (any(answerOnly, part)) replyOnly = true;
    if (!blocked && (advice || any(writeElsewhere, part))) write = true;
    const skipApproval =
      /(?:不要|不用|无需|不必|别)(?:等我|让我|先)(?:审核|确认|批准)|\b(?:do not|don't|don’t|no need to) wait for\b/iu.test(
        part,
      );
    if (!rejected && !advice && !skipApproval && any(requestApproval, part))
      approval = true;
    if (!rejected && !advice && (any(askForAdvice, part) || leaveOriginal))
      proposal = true;
    if (blocked || leaveOriginal) readOnly = true;
  }
  if (approval || (proposal && (replyOnly || !(write && readOnly))))
    return "suggest";
  if (replyOnly || (readOnly && !write)) return "read";
  return "agent";
}
export function requestsEditSuggestions(input: string) {
  return editingIntent(input) === "suggest";
}
