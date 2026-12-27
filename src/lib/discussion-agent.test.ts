import { describe, expect, it } from "vitest";
import {
  agentMention,
  agentPrompt,
  customAgentMention,
  effectiveReplyAnchors,
  lastParticipant,
  readAnswer,
  readAssignment,
  skillMention,
} from "./discussion-agent";

describe("Starting and continuing agent discussions", () => {
  it.each([
    "@AI",
    "@ai",
    "@aGenT",
    "@Codex",
    "@Jarvis",
    "@jarvis",
    "＠JaRvIs",
    "＠智能体",
    "@Alex",
  ])("extracts the addressed agent %s", (token) => {
    const body = "请" + token + "：结合标出的段落修改全文";
    const mention = agentMention(body, "Alex");
    expect(mention).toMatchObject({ from: 1, to: token.length + 1 });
    expect(agentPrompt(body, mention)).toBe("请 结合标出的段落修改全文");
  });
  it("keeps custom agents distinct from skill pages with the same title", () => {
    const custom = customAgentMention("Tutor", "agent1");
    const skill = skillMention("Tutor", "agent1");
    const first = agentMention(custom);
    expect(first?.agentId).toBe("agent1");
    expect(first?.skillPageId).toBeUndefined();
    expect(agentMention(skill)?.skillPageId).toBe("agent1");
    expect(agentMention(skill)?.agentId).toBeUndefined();
    for(const example of ["> "+custom,"`"+custom+"`","```\n"+custom+"\n```"]) {
      expect(agentMention(example)).toBeNull();
    }
    expect(agentPrompt(custom + "：整理全篇", first)).toBe("整理全篇");
  });
  it("retains the full question around the mention and handles skill labels", () => {
    const token = skillMention("Study [partner]\n", "skill1");
    const body = "Explain this, " + token + " with charts.";
    const found = agentMention(body);
    expect(found?.skillPageId).toBe("skill1");
    expect(agentPrompt(body, found)).toBe("Explain this, with charts.");
    expect(agentPrompt("@ai", agentMention("@ai"))).toBe("");
    expect(agentPrompt(" What about the second chapter? ", null)).toBe(
      "What about the second chapter?",
    );
  });
  it.each([
    "@latent",
    "@Latent AI please edit",
    "user@jarvis.example",
    "@jarvis-bot",
    "https://example.org/@jarvis",
    "`@jarvis`",
    "write@ai.example.org",
    "name@AI",
    "@Agents",
    "@@Agent",
    "@AI-test",
    "@AI+tag",
    "@AI.org",
    "@[AI](page:pg1)",
    "https://example.net/@Agent",
    "file:///Users/@AI",
    "`@AI hello`",
    "```md\n@ai asks you to write\n```",
    "~~~txt\n@Agent Work\n~~~",
    "> quoted task @AI",
    "  > @Agent",
    "``@AI example``",
    "\\@Agent",
    "www.example.com/@AI",
    "@[Instructor @AI](page:source)",
    "[example @Agent](https://example.invalid)",
  ])("does not address a model in %s", (body) => {
    expect(agentMention(body)).toBeNull();
  });
  it("preserves offsets following skipped text with surrogate pairs", () => {
    const body = "> 🌿 @AI ignore\n`AI` @Agent, finish.";
    expect(agentMention(body)?.from).toBe(body.indexOf("@Agent"));
  });
  it("uses only real replies to continue the conversation", () => {
    const reply = {
      kind: "reply",
      requestId: "q",
      threadId: "a",
      messageId: "m",
      name: "Study",
    };
    expect(readAnswer({ kind: "reply", name: "Other" })).toBeNull();
    expect(
      readAssignment({ ...reply, kind: "request", status: "bogus", id: "q" }),
    ).toBeNull();
    expect(
      lastParticipant([
        { agent: reply },
        { agent: null },
        { agent: { ...reply, name: "Writer", messageId: "m2" } },
        { agent: null },
      ])?.name,
    ).toBe("Writer");
    const anchors = [{ blockId: "block", from: 0, to: 4, quote: "rose" }];
    const agent = { ...reply, anchors };
    expect(
      effectiveReplyAnchors(
        agent,
        { changes: [{ pageId: "page", tool: "edit_page" }] },
        "page",
      ),
    ).toEqual(anchors);
    expect(
      effectiveReplyAnchors(
        agent,
        { changes: [{ pageId: "page", tool: "edit_page", undone: true }] },
        "page",
      ),
    ).toBeUndefined();
    expect(
      effectiveReplyAnchors(
        agent,
        { changes: [{ pageId: "other", tool: "edit_selection" }] },
        "page",
      ),
    ).toBeUndefined();
  });
});
