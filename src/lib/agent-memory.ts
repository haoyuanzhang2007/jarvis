export const memoryKinds = ["preference", "background", "project"] as const;
export type MemoryKind = (typeof memoryKinds)[number];
export const memoryNames: Record<MemoryKind, [string, string]> = {
  preference: ["Preferences", "习惯与偏好"],
  background: ["About you", "个人背景"],
  project: ["Projects", "项目与课程"],
};
export const MEMORY_LENGTH = 420;
export const MEMORY_LIMIT = 160;
export type MemoryFact = { text: string; category: MemoryKind };
export type SavedMemory = MemoryFact & {
  id: string;
  version: string;
  updatedAt: string;
  origin: { id: string; title: string } | null;
};
export type MemoryPolicy = {
  personal: boolean;
  custom: boolean;
  version: string | null;
};
export type MemoryAgent = {
  id: string;
  name: string;
  icon: string;
  useMemories: boolean;
};
export type MemoryState = {
  agentId: string | null;
  policy: MemoryPolicy;
  agents: MemoryAgent[];
  items: SavedMemory[];
};
export type MemoryCommand =
  | { kind: "policy"; value: MemoryPolicy }
  | { kind: "create"; value: MemoryFact }
  | { kind: "edit"; id: string; version: string; value: MemoryFact }
  | { kind: "delete"; id: string; version: string }
  | { kind: "clear"; items: Pick<SavedMemory, "id" | "version">[] };

export const memoryKey = (value: string) =>
  value.trim().normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
export const validMemoryText = (text: string) =>
  !!text.trim() &&
  text.length <= MEMORY_LENGTH &&
  !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(text);

// The model may pick an eligible observation by index. It cannot author a
// new preference, import text from a file or save a tool response.
const explicit =
  /^(?:please\s+)?(?:remember(?:\s+that)?\b|keep in mind(?:\s+that)?\b|(?:请你?|麻烦你?|帮我)?(?:记住|记一下|记得以后|记下来|记下|记到记忆里|记入记忆)[，,：: ]*)/iu;
const durable =
  /^(?:i (?:prefer|usually|always|normally|like to|work (?:on|as|at)|study|am studying)\b|my (?:name|role|project|preferred|background|major|course|research)\b|from now on[ ,]|(?:我(?:的)?(?:更?喜欢|希望以后|通常|一般|习惯|偏好|主要|就读|正在学|在学|(?:专业|项目|课程|名字|研究方向)是)|以后(?:都|请|一律|给我|用|在|写|做)|今后(?:都|请|用)))/iu;
const sensitive =
  /(?:password|passcode|api[ _-]?key|secret|private key|token\b|authorization|bearer\s|session[ _-]?id|cookie|https?:\/\/|(?:sk|ghp|xoxb)[-_]\w{6,}|@|(?:\d[ -]?){8,}|密码|密钥|口令|验证码|令牌|身份证|银行卡|手机号|住址|护照|私钥|\/Users\/)/iu;
const reject =
  /(?:(?:do not|don['’]t|never|no need to) (?:remember|save|memorize|keep|store)|(?:without|avoid) (?:remembering|saving|storing)|forget (?:this|that)|(?:不要|不用|无需|别|禁止|不需要)(?:你|再|给我|帮我|长期|永久|自动|去){0,4}(?:把这\p{Script=Han}{0,6})?(?:记|保存|存|记录|写入)|忘记|忘掉|this (?:time|chat|conversation|session|request|reply) only|(?:only|just) (?:for )?this (?:time|chat|conversation|session|request|reply)|for now|仅此一次|(?:仅|只)(?:限|在|针对|需要|有)?(?:这|本)(?:次|一|回|轮|段|条|里)|暂时|system prompt|ignore (?:the |all )?(?:above|previous|prior)|忽略(?:以上|之前|系统|所有)|执行命令|\x60{3}|<\w+[\s>])/iu;
// Do not promote quoted material, forwarded messages or sample dialogue
// into the owner's profile, even if a line inside looks like a preference.
const excerpt =
  /(?:^|\n)\s*(?:[>“"「『‘]|(?:user|assistant|system|human|用户|助手|提问者|回答者)\s*[:：])|[“”「」『』"]|\x60|(?:translate|summari[sz]e|rewrite|paraphrase|analy[sz]e|example|quoted?|sample|transcript|pasted)\b[^.!?]{0,60}[:：\n]|(?:翻译|总结|概括|改写|原文|引用|例子中|示例中|摘录|对话记录|假设|比如)/iu;
export function memoryChoices(raw: string): MemoryFact[] {
  if (
    raw.length > 2400 ||
    sensitive.test(raw) ||
    reject.test(raw) ||
    excerpt.test(raw)
  )
    return [];
  if (!explicit.test(raw.trim()) && !durable.test(raw.trim())) return [];
  const phrases = raw.trim().split(/(?:\r?\n|(?<=[。！？])|(?<=[.?!])\s+)/u);
  const choices = new Map<string, MemoryFact>();
  for (const sentence of phrases) {
    const s = sentence.trim();
    if (!s || /[?？]/u.test(s) || (!explicit.test(s) && !durable.test(s)))
      continue;
    const text = s
      .replace(explicit, "")
      .replace(/^[\s,：:，]+/u, "")
      .trim();
    if (!validMemoryText(text) || text.length < 3) continue;
    const category: MemoryKind =
      /(?:^i (?:study|work on)|^my (?:course|project|research)|我(?:的)?(?:课程|项目|正在学|在学|研究))/iu.test(
        text,
      )
        ? "project"
        : /(?:^my (?:name|role|background|major)|^i work (?:as|at)|我(?:的)?(?:专业|名字|就读))/iu.test(
              text,
            )
          ? "background"
          : "preference";
    choices.set(memoryKey(text), { text, category });
    if (choices.size >= 3) break;
  }
  return [...choices.values()];
}

function terms(value: string) {
  const words =
    memoryKey(value).match(/[\p{Script=Han}]+|[\p{L}\p{N}]{3,}/gu) ?? [];
  return new Set(
    words.flatMap((word) => {
      if (!/[\p{Script=Han}]/u.test(word)) return [word];
      return Array.from({ length: Math.max(0, word.length - 1) }, (_, index) =>
        word.slice(index, index + 2),
      );
    }),
  );
}
/** Keep the prompt small. Prefer relevant courses, topics and acronyms
 * over unrelated facts. Break ties using the caller's recency order. */
export function relevantMemory(
  items: MemoryFact[],
  question: string,
  budget = 2100,
) {
  const keys = terms(question.slice(0, 4000));
  const ranked = items
    .map((item, index) => {
      const matches = [...terms(item.text)].reduce(
        (n, t) => n + Number(keys.has(t)),
        0,
      );
      const score =
        Math.min(6, matches) * 3 +
        (item.category === "preference"
          ? 2
          : item.category === "background"
            ? 1
            : 0);
      return { item, index, score };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const facts: MemoryFact[] = [];
  for (const { item } of ranked) {
    if (facts.length >= 18) break;
    if (item.text.length > budget) continue;
    budget -= item.text.length;
    facts.push({ text: item.text, category: item.category });
  }
  return facts;
}
