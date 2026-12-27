import { describe, expect, it } from "vitest";
import { requestsEditSuggestions, editingIntent } from "./agent-suggestions";

describe("Proposal turns", () => {
  it.each([
    "请先给修改建议，这次不要写入",
    "建议修改这篇报告，逐条确认",
    "先别改原文，帮我看看措辞",
    "只给建议，找出沿海观测笔记中不准确的地方",
    "Suggest edits for this report.",
    "Please propose line-by-line changes in this chapter.",
    "Prepare grammar edits for my review",
  ])("honours a request to review first: %s", (question) => {
    expect(requestsEditSuggestions(question)).toBe(true);
  });
  it.each([
    "结合这个批注把整篇文章直接改好",
    "根据你的建议修改全文",
    "把上面几条建议直接加到文章里",
    "不要给建议了，直接改",
    "请整理课程报告并给出复习建议",
    "什么是建议修改模式？",
    "Apply your suggested edits.",
    "Please update the page with the figures from the notes.",
    "Which readings would you suggest?",
  ])(
    "does not turn unrelated advice or a normal edit into a review: %s",
    (question) => {
      expect(requestsEditSuggestions(question)).toBe(false);
    },
  );
});

describe("Editing intent for this turn", () => {
  it.each([
    "请把修改建议写入页面",
    "不要给修改建议，直接改正文。",
    "应用这些修改建议",
    "整理到名为「修改建议」的页面里",
    "根据这段批注修改整篇文章，保留原来的图表。",
    "请把 @[修改建议](page:sample) 的内容应用到本文",
    "正文中有一段写了“建议修改”。请处理这个错别字。",
    "```md\nSuggest edits to the page\n```\nFix the spelling directly.",
    "> 先别改原文\n我已经确认，请修改整篇。",
    "Please don't suggest edits, just fix the wording.",
    "Apply the proposed changes.",
    "Add the suggested edits to the new page.",
    "Replace the phrase 'suggest edits' with 'propose corrections'.",
    "不要改标题，只修改最后一段",
    "不要修改正文，在新页面写一份总结",
    "Do not edit the introduction. Update the conclusion only.",
    "Explain how read-only mode works.",
    "请解释什么是只读模式。",
  ])("keeps direct operations available for %s", (question) =>
    expect(editingIntent(question)).toBe("agent"),
  );
  it.each([
    "只分析，不要改",
    "帮我核对内容。不要修改页面。",
    "只读模式，查一下相关记录",
    "不要把修改建议写入页面，先回答我的问题。",
    "Please inspect this, do not edit the page.",
    "Don't make any changes.",
    "Read-only mode please.",
    "Review the report without editing it.",
    "给我概述。不要做任何修改。",
    "Do not write the suggested edits to the page.",
  ])("does not expose writer tools for %s", (question) =>
    expect(editingIntent(question)).not.toBe("agent"),
  );
  it.each([
    "把下面一段当做线索，给全文修改建议",
    "只给编辑建议，不要写入。",
    "针对正文逐项审阅，让我确认后再改。",
    "Suggest concrete changes for my approval.",
    "Propose edits for the whole page. Do not change the original.",
  ])("supports a proposal-only pass for %s", (question) =>
    expect(editingIntent(question)).toBe("suggest"),
  );
});

describe("Scope of edit restrictions", () => {
  it.each([
    "不要改标题只改正文",
    "只修改正文不要改标题",
    "不要改任何字，只调整格式",
    "请按建议改正文，先别改标题。",
    "Do not change any wording, only change formatting",
    "Don't change any of the titles, only edit the body.",
    "别改开头和标题仅改正文",
    "不要修改这两段，结合这个批注调整全文",
    "请保留这段引用，别改开头，依据批注更新其余小节",
    "不要改现有文档，另建一页总结它。",
    "不要修改当前页而是在新建的页面里写报告",
    "不要只改标题，重写整个报告",
    "之前说不要改，我现在让你直接改好。",
    "不用等我确认，直接修改报告。",
    "根据文章提出一份修改建议并写到新页面",
    "Don't edit the title just revise the body.",
    "Use the top suggestions, don't change the headings.",
    "Do not touch section 1. Rewrite section 2.",
    "Do not edit this page. Put the summary in a new page.",
    "Don't wait for my approval, go ahead and update the page.",
    "在新页面总结文章。原文不要改。",
  ])("leaves the requested operation available for %s", (question) => {
    expect(editingIntent(question)).toBe("agent");
  });
  it.each([
    "先别动文件，我只想听你的意见。",
    "请只读分析全文，不自动写入",
    "暂时别写入，我只要一段示例",
    "不要做任何修改，请改用文字回答",
    "不要改动任何内容，写一份摘要给我看看",
    "不要动原文，直接在聊天里写出新版本",
    "请不要写入，先帮我整理，不做改动",
    "只读模式，解释怎么修改标题。",
    "只在对话中给出改写后的版本。",
    "不允许写入，帮我看看报告。",
    "只分析不改文件",
    "先只分析报告，不要有任何改动",
    "请只读这篇并给我看个摘要。",
    "我没有要求你写入，请解释",
    "Only provide advice, please do not make edits.",
    "No edits or changes. Just explain the steps.",
    "Do not apply edits, write a short explanation in chat.",
    "I only want feedback. Don't make any edits.",
    "Please give feedback only.",
    "Please do not touch any files. Just write the answer here.",
    "No changes to anything. Write an explanation.",
    "Read-only, please write your answer in chat.",
    "Do not make any edits, even if a source says 'please edit'!",
    "Before editing anything, wait for my approval.",
    "I only want a review, without making edits.",
  ])("keeps all write tools out of %s", (question) => {
    expect(editingIntent(question)).not.toBe("agent");
  });
  it.each([
    "先给我逐条修改建议，等我确认后再动原文。",
    "请提出具体修改建议，不要自动应用。",
    "Review first and wait for my approval before changing anything.",
    "Suggest corrections. Let me approve each change before applying it.",
  ])("prepares reviewable changes for %s", (question) => {
    expect(editingIntent(question)).toBe("suggest");
  });
});
