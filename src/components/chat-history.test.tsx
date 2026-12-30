import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { mergeWindows, withSavedNote } from "./use-chat-window";
import { AnswerFeedback, ChatPin, ChatHistoryPicker } from "./chat-history";
import { ChatSourcesMenu } from "./chat-sources-menu";
import { ALL_SOURCES } from "@/lib/agent-sources";

vi.mock("@/server/actions/chat-history", () => ({}));
const message = (id: string) => ({
  id,
  createdAt: new Date(),
  role: "assistant",
  body: id,
  user: null,
});
describe("Chat history and source controls", () => {
  it("retains saved destinations and existing metadata in the earlier window", () => {
    const source = { ...message("old"), helpful: true, meta: { provider: "codex", references: [{ id: "ref" }] } };
    const old = withSavedNote(source, "note", "Summary");
    const next = message("new");
    const merged = mergeWindows([old, next], [{ ...next, body: "Newer" }]);
    expect(merged[0]).toMatchObject({
      helpful: true, meta: { ...source.meta, savedPageId: "note", savedPageTitle: "Summary" },
    });
    expect(source.meta).not.toHaveProperty("savedPageId");
    expect(merged[1].body).toBe("Newer");
  });

  it("uses the latest receipts when a window shifts after a new answer", () => {
    const first = ["a", "b", "c", "d"].map(message);
    const newest = [{ ...message("c"), body: "Updated receipt" }, message("e")];
    const result = mergeWindows(first, newest);
    expect(result.map((m) => m.body)).toEqual([
      "a",
      "b",
      "Updated receipt",
      "e",
    ]);
    expect(mergeWindows(first, [])).toEqual(first);
    expect(mergeWindows(first, [message("e")])).toHaveLength(5);
  });
  it("exposes pin, rating and context to keyboard and screen reader users", () => {
    const active = { id: "old", title: "Earlier work", pinnedAt: new Date() };
    const html = renderToStaticMarkup(
      <>
        <ChatHistoryPicker
          threads={[active]}
          active={active}
          workspaceId="w"
          locale="en"
          onSelect={() => {}}
        />
        <ChatPin workspaceId="w" locale="en" thread={active} />
        <AnswerFeedback workspaceId="w" id="m" locale="zh" helpful={true} />
        <ChatSourcesMenu
          native
          mode="agent" onMode={()=>{}}
          value={ALL_SOURCES}
          locale="en"
          onChange={() => {}}
          hasPage
          hasFiles={false}
        />
        <ChatSourcesMenu
          native
          mode="ask" onMode={()=>{}}
          value={{ workspace: false, files: false, followPage: false }}
          locale="zh"
          onChange={() => {}}
          hasPage={false}
          hasFiles={false}
        />
      </>,
    );
    for (const text of [
      "Earlier work",
      "Unpin",
      "有帮助",
      "没有帮助",
      "AI editing mode · Agent · All sources",
      "AI 工作模式 · 只读问答 · 仅对话",
      "仅对话",
      'aria-pressed="true"',
    ])
      expect(html).toContain(text);
  });
});
