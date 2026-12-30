import { afterEach, describe, expect, it, vi } from "vitest";
import { readPasted } from "@/components/chat-import/reader";
import { conversationsFromHTML } from "./html";
import { displayRows } from "./share-stream";
import { MAX_TURNS } from "./transcript";

const visible = (text: string) => ({ frame: { role: "user", text } });
const answer = (markdown: string) => ({
  frame: { role: "assistant" },
  source: { markdown, status: "complete" },
});
const script = (rows: unknown[]) =>
  '<script type="application/json" id="octane-conversation-transcript">' +
  JSON.stringify({ rows }) + "</script>";
const list = `<ol data-conversation-transcript>
  <li data-message-role="user">
    <span data-message-attribution>Someone</span>
    <div data-user-file-attachments><div role="listitem">notes.png</div></div>
    <div data-user-message-copy>First<br>line</div>
  </li>
  <li data-message-role="assistant">
    <aside data-assistant-reasoning>Summary</aside>
    <div data-assistant-markdown-root><strong>Last</strong> reply
      <span data-cot-summary>Summary</span><div data-message-actions>Copy</div>
    </div>
  </li>
</ol>`;
const spacer = '<li data-transcript-spacer style="height:400px"></li>';
const partial = list.replace("</li>", "</li>" + spacer);
const full = (rows: unknown[]) =>
  "<!doctype html><title>ChatGPT - Lab</title>" + partial + script(rows);

describe("public conversation display rows", () => {
  it("imports the complete thread once even if the page rendered only its edges", () => {
    const rows = Array.from({ length: 246 }, (_, i) => i % 2 ? answer("A" + i) : visible("Q" + i));
    const [chat] = conversationsFromHTML(full(rows));
    expect(chat.title).toBe("Lab");
    expect(chat.turns).toHaveLength(246);
    expect(chat.turns[63]).toEqual({ role: "assistant", body: "A63" });
    expect(chat.turns.at(-1)?.body).toBe("A245");
    expect(JSON.stringify(chat)).not.toMatch(/First|Last|Copy/);
  });

  it("keeps only visible text, preserving formulas and approved source links", () => {
    const marker = "\uE200cite\uE202turn2search3\uE201";
    const reference = {
      type: "grouped_webpages", matched_text: marker,
      items: [{ title: "Lecture", url: "https://example.org/lesson", snippet: "private" }],
    };
    const rows = [
      visible("Compute."),
      { frame: { role: "tool", text: "private" } },
      { frame: { role: "user", text: "private", isUserSystemMessage: true } },
      { ...answer("private"), isVisuallyHiddenFromConversation: true },
      { ...answer("private"), frame: { role: "assistant", channel: "analysis" } },
      { ...answer("private"), source: { markdown: "private", metadata: { is_hidden: true } } },
      {
        frame: { role: "assistant", attribution: "private" },
        source: {
          markdown: "\\(x^2\\) " + marker, status: "complete",
          references: [
            { data: reference },
            { isHidden: true, data: { ...reference, items: [{ url: "https://example.org/private" }] } },
          ],
        },
      },
    ];
    const [chat] = conversationsFromHTML(full(rows));
    expect(chat.turns).toEqual([
      { role: "user", body: "Compute." },
      { role: "assistant", body: "\\(x^2\\) [Lecture](https://example.org/lesson)" },
    ]);
    expect(JSON.stringify(chat)).not.toContain("private");
  });

  it("preserves attachment-only turns in place without exposing file identifiers", () => {
    const rows = [
      { frame: { role: "user", text: "", attachments: [{ url: "blob:unused" }] } },
      { frame: { role: "user", text: "Question", fileAttachments: [{ name: "demo.zip" }] } },
      answer(""), answer("Result"),
    ];
    expect(displayRows({ rows }, "Files")).toEqual({
      title: "Files", missing: 3,
      turns: [
        { role: "user", body: "", unavailable: ["file"] },
        { role: "user", body: "Question", unavailable: ["file"] },
        { role: "assistant", body: "", unavailable: ["content"] },
        { role: "assistant", body: "Result" },
      ],
    });
    expect(displayRows({ rows: [answer("Only this reply")] }, "").turns).toHaveLength(1);
  });

  it("never treats a still streaming, malformed or truncated share as complete", () => {
    for (const tail of [
      null, { frame: {} }, { frame: { role: "assistant" } },
      { frame: { role: "user", text: "partial", isStreaming: true } },
      { ...answer("part"), source: { status: "pending", markdown: "part" } },
    ]) {
      expect(() => conversationsFromHTML(full([visible("Start"), tail]))).toThrow("incomplete");
    }
    expect(() => conversationsFromHTML(full([]).replace('{"rows":[]}', '{"rows":'))).toThrow("incomplete");
    expect(() => displayRows({ streaming: true, rows: [visible("a")] }, "")).toThrow("incomplete");
    expect(() => displayRows({ rows: Array(MAX_TURNS + 1).fill(answer("one")) }, "")).toThrow("large");
    expect(() => conversationsFromHTML(partial)).toThrow("incomplete");
    expect(() => conversationsFromHTML(spacer + list.replace("data-conversation-transcript", ""), true)).toThrow("incomplete");
  });

  it("reads explicitly pasted page source but ignores scripts in rich clipboard content", async () => {
    const doc = full([visible("Copied source"), answer("One")]);
    const copy = await readPasted("sample", doc, "<div>Source code</div>");
    expect(copy.turns[0].body).toEqual("Copied source");
    const chat = await readPasted("sample", "First", list + script([answer("Unselected")]));
    expect(chat.turns).toEqual([
      { role: "user", body: "First\nline" },
      { role: "assistant", body: "**Last** reply" },
    ]);
    expect(chat.missing).toBe(1);
    expect(JSON.stringify(chat)).not.toMatch(/Unselected|Copy|Summary|notes.png/);
  });
});

describe("macOS public preview", () => {
  const id = "12345678-1111-4444-aaaa-1234567890ab";
  const url = "https://chatgpt.com/share/" + id;
  const stub = (reply: unknown, authorized = id) => {
    const invoke = vi.fn().mockResolvedValue(reply);
    vi.stubGlobal("isTauri", true);
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    vi.stubGlobal("window", { isTauri: true, __TAURI_INTERNALS__: { invoke } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ id: authorized })));
    return invoke;
  };
  afterEach(() => vi.unstubAllGlobals());

  it("only passes the canonical authorized ID to the native reader", async () => {
    const invoke = stub(full([answer("Visible")]));
    const chat = await readPasted("space", url + "?tracking=ignored", "");
    expect(invoke).toHaveBeenCalledWith("read_chat_share", { id }, undefined);
    expect(chat.source).toBe(url);
    expect(chat.turns[0].body).toBe("Visible");
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("rejects a mismatched ID before opening the native reader", async () => {
    const invoke = stub("unused", "wrong");
    await expect(readPasted("space", url, "")).rejects.toThrow("denied");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("avoids retrying an unusable public response via a second network path", async () => {
    for (const result of ["<title>ChatGPT</title>", { issue: "unavailable" }, { issue: "large" }]) {
      stub(result);
      await expect(readPasted("space", url, "")).rejects.toThrow(
        typeof result === "string" ? "unavailable" : result.issue,
      );
      expect(fetch).toHaveBeenCalledOnce();
    }
  });

  it("discards a response when the dialog is closed while waiting", async () => {
    const controller = new AbortController();
    const invoke = stub(null);
    invoke.mockImplementation(() => {
      controller.abort();
      return full([answer("stale")]);
    });
    await expect(readPasted("space", url, "", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(fetch).toHaveBeenCalledOnce();
  });
});

describe("macOS authenticated ChatGPT import", () => {
  const privateLink = "https://chatgpt.com/g/g-p-1-one/c/12345678-1111-4444-aaaa-1234567890ab";
  const stub = (authorized=true) => {
    const invoke = vi.fn();
    vi.stubGlobal("isTauri", true);
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    vi.stubGlobal("window", { isTauri: true, __TAURI_INTERNALS__: { invoke } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ authorized })));
    return invoke;
  };
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the private URL out of the authorization request and strips extra parameters", async () => {
    const invoke=stub().mockResolvedValue(JSON.stringify({phase:"finish",title:"Test",rows:[
      {role:"user",html:"<p>A</p>",slots:[]},{role:"assistant",html:"<p>42</p>",slots:[]}
    ]}));
    const chat=await readPasted("w",privateLink+"?source=extra","");
    expect(chat.source).toBe(privateLink);
    expect(chat.turns.map(t=>t.body)).toEqual(["A","42"]);
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/chat/import",expect.objectContaining({body:JSON.stringify({workspaceId:"w",action:"private"})}));
    expect(invoke).toHaveBeenCalledWith("read_chat_conversation",{url:privateLink,request:expect.any(String),cancel:false},undefined);
  });

  it("never tries the public loader after private login fails",async()=>{
    const invoke=stub().mockResolvedValue({issue:"incomplete"});
    await expect(readPasted("w",privateLink,"")).rejects.toThrow("incomplete");
    expect(invoke).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
  });
  it("does not open a login without workspace edit access",async()=>{
    const invoke=stub(false);
    await expect(readPasted("w",privateLink,"")).rejects.toThrow("denied");
    expect(invoke).not.toHaveBeenCalled();
  });
  it("cancels only the active request on editor close",async()=>{
    const controller=new AbortController();
    const invoke=stub().mockImplementationOnce(()=>{controller.abort();return null});
    await expect(readPasted("w",privateLink,"",controller.signal)).rejects.toMatchObject({name:"AbortError"});
    expect(invoke.mock.calls[1][1]).toEqual({...invoke.mock.calls[0][1],cancel:true});
  });
});
