import assert from "node:assert/strict";
import { expect } from "@playwright/test";

// Exercise the production composer, including its stream reader. Never let a
// model request reach the local backend or any external host from this test.
export async function checkJarvis(browser, url) {
  const context = await browser.newContext({
    viewport: { width: 1360, height: 884 },
    deviceScaleFactor: 2,
    reducedMotion: "no-preference",
    locale: "en-US",
  });
  const errors = [];
  let escaped = 0;
  await context.route("**/*", (route) => {
    const target = new URL(route.request().url());
    if (target.pathname === "/api/desktop/codex-status" && route.request().headers()["x-jarvis-local"])
      return route.fulfill({ status: 204 });
    if (target.pathname === "/api/chat/stream") {
      escaped++;
      return route.abort();
    }
    return target.origin === url ? route.continue() : route.abort();
  });
  await context.addInitScript(() => {
    const request = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const target = new URL(input instanceof Request ? input.url : input, location.href);
      if (target.pathname !== "/api/chat/stream") return request(input, init);
      window.requestBody = JSON.parse(init.body).body;
      if (window.holdResponse) {
        // Cancellation before the server has acknowledged the message.
        return new Promise((_, reject) => {
          init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
        });
      }
      const encoder = new TextEncoder();
      const body = new ReadableStream({
        start(controller) {
          init.signal.addEventListener("abort", () => controller.error(init.signal.reason), { once: true });
          window.testReply = (frame) => {
            controller.enqueue(encoder.encode(JSON.stringify(frame) + "\n"));
            if (frame.type === "end") controller.close();
          };
        },
      });
      return new Response(body, { headers: { "content-type": "application/x-ndjson" } });
    };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.name));
  const fab = page.getByTestId("chat-fab");
  const panel = page.locator("#assistant-panel");
  const portrait = panel.locator(".assistant-bar [data-jarvis]");
  const field = panel.locator("textarea.assistant-input");
  const phase = (name) => expect(portrait).toHaveAttribute("data-jarvis", name);
  const animations = () => portrait.evaluate((node) =>
    node.getAnimations({ subtree: true }).map((a) => a.animationName));
  const readyButton = panel.locator("button.assistant-send:not([data-stop])");
  const send = async (prompt, hold = false) => {
    await page.evaluate((hold) => {
      delete window.testReply;
      delete window.requestBody;
      window.holdResponse = hold;
    }, hold);
    if (prompt) await field.fill(prompt);
    const expected = await field.inputValue();
    assert.ok(expected.trim());
    await readyButton.click();
    await page.waitForFunction(() => !!window.requestBody && (window.holdResponse || !!window.testReply));
    assert.equal(await page.evaluate(() => window.requestBody), expected);
    await phase("thinking");
  };
  const emit = frame => page.evaluate(frame => window.testReply(frame), frame);

  try {
    await page.goto(url + "/w/personal/fieldstart", { waitUntil: "networkidle" });
    assert.match(await page.title(), /Jarvis/);
    await expect(page.locator('meta[name="application-name"]')).toHaveAttribute("content", "Jarvis");
    await expect(fab.locator('[data-part="bow"]')).toBeVisible();
    const activeAnimations = async locator => locator.evaluate((node) =>
      node.getAnimations({ subtree: true }).filter(a => a.playState === "running").map(a => a.animationName));
    const fabAvatar = fab.locator(".agent-avatar");
    await expect.poll(() => activeAnimations(fabAvatar)).toEqual(
      expect.arrayContaining(["jarvis-breathe", "jarvis-survey", "jarvis-blink"]));
    // The workspace was created under the former name. Check the actual
    // mention picker and recipient without ever posting an agent job.
    const paragraph = page.locator('[data-editor-page="fieldstart"] .ProseMirror p').first();
    await paragraph.dblclick({ position: { x: 19, y: 12 } });
    await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+m" : "Control+Shift+m");
    const comment = page.locator(".floating-comment");
    const message = comment.getByRole("textbox");
    await message.pressSequentially("@jar");
    const option = page.locator('.disc-mentions [data-category="agent"]').filter({ hasText: "@jarvis" });
    await expect(option.locator("b")).toHaveText("Jarvis");
    await expect(option.locator("svg[data-jarvis]")).toBeVisible();
    await option.click();
    await expect(message).toHaveValue("@jarvis ");
    await expect(comment.locator(".disc-recipient")).toHaveAttribute("aria-pressed", "true");
    await expect(comment.locator(".disc-recipient")).toContainText("Jarvis");
    await expect(comment.locator(".disc-send")).toBeDisabled();
    await message.fill("@latent check this");
    await expect(comment.locator(".disc-recipient")).toHaveCount(0);
    await message.fill("");
    await message.press("Escape");
    await expect(comment).toBeHidden();
    await fab.click();
    await phase("idle");
    await expect(panel.locator(".assistant-bar button[title='Jarvis']")).toBeVisible();
    await expect(field).toHaveAttribute("placeholder", /Jarvis/);
    await expect.poll(() => activeAnimations(panel.locator(".assistant-intro .agent-avatar").first()))
      .toContain("jarvis-breathe");
    assert.ok((await animations()).includes("jarvis-survey"));
    await expect(panel).not.toContainText("Latent");
    await send("Explain the observations on this page.");
    assert.ok((await animations()).includes("jarvis-blink"));
    const timeline = page.getByTestId("chat-streaming").locator(".ai-timeline");
    await expect.poll(() => activeAnimations(timeline)).toContain("ai-signal-beat");
    await emit({ type: "stage", stage: { phase: "accepted", continued: true, connectionMs: 46 } });
    await expect(timeline.locator(".ai-live-action")).toContainText("Resumed chat");
    await emit({ type: "stage", stage: { phase: "thinking" } });
    await expect(timeline.locator(".ai-live-action")).toContainText("Thinking");
    await expect(timeline.locator("[data-summary]")).toHaveCount(0);
    await emit({ type: "model", decision: {
      model: "gpt-6.3-astra", effort: "low", task: "chat", origin: "default", reasons: [],
    } });
    const timer = timeline.locator(".ai-working-time");
    await expect(timer).toBeVisible();
    await timer.evaluate(node => { window.startTimer = node; });
    const note = (kind, text, replace = false) => emit({ type: "progress", event: { kind, id: kind + "-1", text, replace } });
    await note("update", "**Survey notes**\nChecking the observations.");
    await expect(timeline.locator(".ai-public-step h4")).toHaveText("Survey notes");
    assert.ok(await timer.evaluate(node => node === window.startTimer));
    await expect(timeline.locator("[data-summary]")).toHaveCount(0);
    await note("summary", "## Comparing");
    await note("summary", " sample dates");
    await note("summary", "## Comparing the counts\n### Tides\nThe dates match.", true);
    await expect(timeline.locator("[data-summary] h4")).toHaveText("Comparing the counts");
    await expect(timeline.locator("[data-summary] h5")).toHaveText("Tides");
    await expect(timeline.locator("[data-summary] p")).toHaveText("The dates match.");
    const activity = state => emit({ type: "activity", event: {
      name: "read_page", state, label: "Field notes", pageId: "fieldstart",
      ...(state === "done" ? { elapsedMs: 64, measure: { unit: "blocks", count: 5 } } : {}),
    } });
    await activity("started");
    await phase("tool");
    await expect.poll(() => activeAnimations(timeline)).toContain("ai-page-scan");
    assert.ok((await animations()).includes("jarvis-scan"));
    await expect(timeline.locator("[data-active] code")).toHaveText("read_page");
    await timeline.locator(".ai-timeline-toggle").click();
    await expect(timeline.locator(".ai-live-action")).toContainText("Reading page");
    await expect(timeline.locator(".ai-timeline-fold")).toHaveAttribute("inert", "");
    await timeline.locator(".ai-timeline-toggle").click();
    await panel.locator('button[title="Close chat"]').click();
    await expect(fab.locator("svg[data-jarvis]")).toHaveAttribute("data-jarvis", "tool");
    await expect.poll(() => activeAnimations(fabAvatar)).toContain("jarvis-read");
    await activity("done");
    await expect(fab.locator("svg[data-jarvis]")).toHaveAttribute("data-jarvis", "thinking");
    await fab.click();
    await expect(timeline.locator(".ai-tool-details")).toContainText("5 blocks");
    await expect(timeline.locator(".ai-tool-details")).toContainText("64 ms");
    await expect(timeline.locator(".ai-step-resource")).toHaveAttribute("href", "/w/personal/fieldstart");
    const toolEvent = (name, state, elapsedMs) => emit({
      type: "activity", event: { name, state, ...(elapsedMs !== undefined ? { elapsedMs } : {}) },
    });
    await timeline.evaluate(el => {
      window.toolAnimations = [];
      el.addEventListener("animationstart", e => window.toolAnimations.push(e.animationName));
    });
    // A very short local read may start and finish in a single paint.
    await toolEvent("read_page", "started");
    await toolEvent("read_page", "done", 7);
    await expect.poll(() => page.evaluate(() => window.toolAnimations)).toEqual(
      expect.arrayContaining(["ai-page-finish", "ai-draw-check"]));
    for (const [name, animation] of [
      ["search_pages", "ai-search"], ["query_database_rows", "ai-page-scan"], ["edit_page", "ai-write"],
    ]) {
      await toolEvent(name, "started");
      await expect.poll(() => activeAnimations(timeline.locator("[data-active]"))).toContain(animation);
      await toolEvent(name, "done", 514);
    }
    await expect(timeline.locator("[data-active]")).toHaveCount(0);
    await expect.poll(() => activeAnimations(timeline)).toEqual(["ai-signal-beat", "ai-signal-beat", "ai-signal-beat"]);
    await emit({ type: "text", delta: "The morning count" });
    await phase("replying");
    assert.ok((await animations()).includes("jarvis-smile"));
    await portrait.evaluate((node) => {
      window.firstTie = node.getAnimations({ subtree: true }).find(a => a.animationName === "jarvis-tie");
    });
    await emit({ type: "text", delta: " was taken at low tide." });
    await expect(page.getByTestId("chat-streaming")).toContainText("at low tide.");
    assert.ok(await portrait.evaluate(node =>
      !!window.firstTie && node.getAnimations({ subtree: true }).includes(window.firstTie)));
    await panel.locator('button[title="Close chat"]').click();
    await expect(fab.locator("svg[data-jarvis]")).toHaveAttribute("data-jarvis", "replying");
    await fab.click();
    await phase("replying");
    await emit({ type: "end" });
    await phase("done");
    assert.ok((await animations()).includes("jarvis-nod"));
    await phase("idle");
    assert.ok((await animations()).includes("jarvis-survey"));

    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(() => activeAnimations(panel.locator(".assistant-bar .agent-avatar"))).toEqual([]);
    // A cancelled request must release the composer even while the chat
    // history refresh is in flight. Reuse each draft as the next request.
    const unsent = "Cancel before connecting.";
    await send(unsent, true);
    await panel.locator("button[data-stop]").click();
    await phase("idle");
    await expect(field).toHaveValue(unsent);
    await expect(readyButton).toBeEnabled();
    for (let turn = 0; turn < 3; turn++) {
      await send();
      assert.deepEqual(await animations(), []);
      await activity("started");
      await phase("tool");
      assert.deepEqual(await activeAnimations(timeline), []);
      assert.deepEqual(await animations(), []);
      await activity("done");
      await emit({ type: "text", delta: "Stopped answer" });
      await phase("replying");
      assert.deepEqual(await animations(), []);
      await panel.locator("button[data-stop]").click();
      await phase("idle");
      const retry = "Keep this draft after stopping " + turn;
      await field.fill(retry);
      await expect(readyButton).toBeEnabled();
      await expect(field).toHaveValue(retry);
    }
    await send();
    await emit({ type: "error", error: "Test interruption" });
    await emit({ type: "end" });
    await phase("idle");
    await panel.getByRole("button", { name: "Conversation history" }).click();
    const history = page.locator(".agent-history");
    await history.getByRole("button", { name: "Search chats" }).click();
    await history.getByRole("combobox").fill("Field trip archive");
    await history.getByRole("option").filter({ hasText: "Field trip archive" }).click();
    const saved = panel.locator(".ai-timeline:not([data-live])");
    await expect(saved.locator(".ai-timeline-toggle")).toHaveAttribute("aria-expanded", "false");
    await expect(saved.locator(".ai-call-count")).toHaveText("2 tool calls");
    await saved.locator(".ai-timeline-toggle").click();
    await expect(saved.locator("h4")).toHaveText("Matching dates");
    await expect(saved.locator(".ai-tool-details").first()).toContainText("3 blocks");
    await expect(saved.locator("li[data-failed]")).toContainText("search_web");
    await expect(saved.locator(".ai-step-resource")).toHaveAttribute("href", "/w/personal/fieldstart");
    assert.ok(await saved.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    // An editor mention creates a block-anchored draft with the same
    // handle. Inserting it must not submit anything to the assistant.
    await panel.locator('button[title="Close chat"]').click();
    await paragraph.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" @jar");
    const editorOption = page.locator('.mention-option[data-entry="agent"][title="Jarvis"]');
    await expect(editorOption.locator("svg[data-jarvis]")).toBeVisible();
    await editorOption.click();
    await expect(message).toHaveValue("@jarvis ");
    await expect(comment.locator(".disc-recipient")).toHaveAttribute("aria-pressed", "true");
    await expect(comment.locator(".disc-send")).toBeDisabled();
    assert.equal(escaped, 0);
    assert.deepEqual(errors, []);
    return { idle: true, tools: true, toolMotion: true, fastRead: true, activityDetails: true, publicNotes: true, savedActivity: true, mention: true, editorMention: true, streaming: true, completion: true, collapsed: true, reducedMotion: true, cancelBeforeResponse: true, repeatedStop: true, error: true, modelCalls: escaped };
  } finally {
    await context.close();
  }
}
