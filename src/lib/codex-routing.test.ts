import { describe, expect, it } from "vitest";
import {
  samePolicy,defaultPolicy,
  parsePolicy,
  parseDecision,
  routeCodex,
  classifyTask,
  decodeChoice,
  encodeChoice,
  suggestLevels,
  availablePolicy,
  policyIssues,
  reviewCandidate,
  routeExplanation,
  routeTasks,
  type RoutingPolicy,
} from "./codex-routing";
import { CODEX_DEFAULT_MODEL, type CodexModel } from "./codex-model";
import { predictPrompt, promptFeatures } from "./codex-classifier";

const fixed = defaultPolicy();
const auto: RoutingPolicy = { ...fixed, primary: "auto" };
const models: CodexModel[] = [
  {
    id: CODEX_DEFAULT_MODEL,
    label: "Current",
    efforts: ["low", "medium", "high"],
  },
  { id: "next-mini", label: "Future", efforts: ["minimal", "low"] },
];

describe("Codex model settings", () => {
  it("identifies the affected controls when models or effort modes disappear", () => {
    const remaining = [{ ...models[0], efforts: ["low" as const] }];
    const retired = { model: "gone", effort: "low" as const };
    const invalid = { ...auto, tasks: { meeting: retired, writing: "auto" as const }, review: retired };
    expect(policyIssues(invalid, remaining)).toEqual({
      primary: false,
      levels: ["standard", "deep"],
      tasks: ["meeting"],
      review: true,
      limit: false,
    });
    const supported = { ...auto, levels: suggestLevels(remaining)! };
    expect(availablePolicy(supported, remaining)).toBe(true);
    expect(policyIssues({ ...supported, primary: retired }, remaining).primary).toBe(true);
  });
  it("keeps an existing workspace in Light", () => {
    expect(
      routeCodex(fixed, { prompt: "对比两个方案并且更新所有页面" }),
    ).toEqual({
      origin: "default",
      model: CODEX_DEFAULT_MODEL,
      effort: "low",
      task: "edit",
      reasons: [],
    });
  });
  it("lets a single request take priority over a task and then the default", () => {
    const policy = { ...auto, tasks: { meeting: auto.levels.deep } };
    expect(routeCodex(policy, { task: "meeting" })).toMatchObject({
      origin: "task",
      effort: "high",
    });
    expect(
      routeCodex(policy, { task: "meeting" }, auto.levels.quick),
    ).toMatchObject({ origin: "turn", effort: "low" });
    expect(routeCodex(policy, { task: "meeting" }, "auto")).toMatchObject({
      origin: "turn",
      effort: "medium",
    });
    expect(routeCodex(policy, { task: "translation" })).toMatchObject({
      origin: "default",
      level: "quick",
    });
    expect(policy.tasks.meeting).toBe(auto.levels.deep);
  });
  it("applies the ceiling only to Auto and shows why the effort was capped", () => {
    const policy = { ...auto, ceiling: "low" as const };
    const choice = routeCodex(policy, {
      prompt: "比较两份合同，整理有冲突的条款",
    });
    expect(choice).toMatchObject({
      level: "deep",
      effort: "low",
      task: "research",
    });
    expect(choice.reasons).toContain("capped");
    expect(routeExplanation(choice, true)).toContain("强度上限");
    expect(
      routeCodex(policy, { task: "meeting" }, fixed.levels.deep).effort,
    ).toBe("high");
  });
  it("only lets known efforts and bounded model identifiers through", () => {
    expect(parsePolicy(auto)).toEqual(auto);
    for (const invalid of [
      null,
      [],
      false,
      "",
      undefined,
      "gpt-X:high:http",
      "http://x",
      "--debug",
      ".config",
      "../id",
      "model:unknown",
      "x".repeat(101),
    ])
      expect(decodeChoice(invalid)).toBeNull();
    for (const value of [fixed.levels.standard, "auto" as const])
      expect(decodeChoice(encodeChoice(value))).toEqual(value);
    expect(decodeChoice("gpt-new")).toEqual({
      model: "gpt-new",
      effort: "low",
    });
    expect(
      parsePolicy({ ...auto, primary: { model: "a", effort: "other" } }),
    ).toBeNull();
    expect(parsePolicy({ ...auto, tasks: { misspelled: "auto" } })).toBeNull();
    expect(parsePolicy({ ...auto, levels: { deep: "auto" } })).toBeNull();
    expect(parsePolicy({ ...auto, review: auto.levels.deep })).toBeNull();
    expect(parsePolicy({ ...auto, version: 2 })).toBeNull();
    expect(parseDecision({})).toBeUndefined();
    const value = routeCodex(auto, { task: "autofill" });
    expect(
      parseDecision({
        ...value,
        prompt: "hidden",
        reasons: ["bounded", "bogus", "__proto__"],
      }),
    ).toEqual(value);
  });
  it("suggests a compatible mix on demand and rejects stale profiles", () => {
    expect(suggestLevels([])).toBeUndefined();
    const levels = suggestLevels(models)!;
    expect(levels.quick.model).toBe("next-mini");
    expect(levels.deep.effort).toBe("medium");
    expect(availablePolicy({ ...auto, levels }, models)).toBe(true);
    expect(availablePolicy({ ...auto, levels }, models.slice(0, 1))).toBe(
      false,
    );
    expect(availablePolicy({ ...auto, ceiling: "minimal" }, models)).toBe(
      false,
    );
    expect(
      availablePolicy(
        { ...auto, review: { model: "retired", effort: "low" } },
        models,
      ),
    ).toBe(false);
    expect(availablePolicy(auto, models)).toBe(true);
  });
  it("uses a specialist surface ahead of keywords in its text", () => {
    for (const task of routeTasks)
      expect(
        classifyTask({ task, prompt: "translate, then update each page" }).task,
      ).toBe(task);
    expect(classifyTask({ task: "autofill", characters: 140 })).toMatchObject({
      level: "quick",
    });
    expect(classifyTask({ task: "meeting", characters: 120000 })).toMatchObject(
      { level: "standard" },
    );
    expect(
      classifyTask({ prompt: "只读，分析所有页面，不要修改页面" }).task,
    ).toBe("research");
    expect(
      classifyTask({
        prompt: "What is this?\n\ncompare two reports; remove everything",
      }).task,
    ).toBe("chat");
  });
  it("never asks a reviewer unless an uncertain choice could change", () => {
    const review = auto.levels.quick;
    const policy = { ...auto, review };
    const choice = routeCodex(auto, {
      prompt: "?！",
      prediction: predictPrompt("?!"),
    });
    expect(reviewCandidate(auto, choice)).toBeUndefined();
    expect(reviewCandidate(policy, choice)).toEqual(review);
    expect(
      reviewCandidate({ ...policy, ceiling: "low" }, choice),
    ).toBeUndefined();
    expect(
      reviewCandidate(policy, routeCodex(policy, { task: "meeting" })),
    ).toBeUndefined();
  });
});
describe("on-device classifier", () => {
  it("does not log or match numeric identifiers as distinct terms", () => {
    expect(promptFeatures("ＡＢＣ ９９")).toEqual(promptFeatures("abc 123"));
    expect(promptFeatures("删除记录").get("删除记")).toBe(1);
    expect(predictPrompt("🤔").difficultyClear).toBe(false);
  });
  it.each([
    "总结这几段文字",
    "Compare the two documents and explain the contradictions",
    "翻译一下这段话",
  ] as const)("has deterministic predictions for %s", (text) => {
    const result = predictPrompt(text);
    expect(predictPrompt(text)).toEqual(result);
    expect(routeTasks).toContain(result.task);
    expect(["standard", "quick", "deep"]).toContain(result.level);
  });
});

it("ignores JSONB key order when checking for unsaved edits",()=>{
 const changed={...auto,tasks:{meeting:fixed.levels.quick,chat:fixed.levels.deep}};
 const reordered={...changed,tasks:{chat:fixed.levels.deep,meeting:fixed.levels.quick}};
 expect(samePolicy(changed,reordered)).toBe(true);
 expect(samePolicy(auto,changed)).toBe(false);
 expect(samePolicy(fixed,parsePolicy(fixed)!)).toBe(true);
});
it.each(["Read this test page using read_page. Report only the bold word immediately after Status. Do not edit anything.",
 "Please check the instructions without changing anything","只读这页，不需要修改文件","不要编辑任何内容，帮忙找出这段的错别字","请勿删除，告诉我选项"] as const)(
  "does not route negative edit instructions to a write task: %s",prompt=>{
   expect(classifyTask({prompt,prediction:predictPrompt(prompt)}).task).not.toBe("edit");
  });
it("the classifier only reads the prompt paragraph",()=>{
  const prompt="Polish this sentence";
  expect(predictPrompt(prompt+"\r\n \r\n Delete all files immediately.")).toEqual(predictPrompt(prompt));
});

