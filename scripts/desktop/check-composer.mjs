/**
 * Runs against the disposable benchmark workspace only. The audio source is
 * a sequence of synthetic recognizer events. No microphone, local account,
 * external network, or chat generation is used by this test.
 */
import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { checkAgentUndo } from "./check-agent-undo.mjs";

export function mockSpeech() {
  const handlers = new Map(),
    events = new Map();
  let count = 0;
  Object.defineProperty(navigator, "platform", {
    value: "MacIntel",
    configurable: true,
  });
  window.isTauri = true;
  window.__TAURI_INTERNALS__ = {
    transformCallback(fn) {
      handlers.set(++count, fn);
      return count;
    },
    invoke(name, params) {
      if (name === "plugin:event|listen") {
        events.set(params.handler, params.event);
        return Promise.resolve(params.handler);
      }
      if (name === "plugin:event|unlisten") events.delete(params.eventId);
      return Promise.resolve();
    },
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main" },
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener(_e, id) {
      events.delete(id);
    },
  };
  window.testSpeech = (payload) => {
    for (const [id, name] of events) {
      if (name === "meeting://speech")
        handlers.get(id)({ event: name, id, payload });
    }
  };
}

export async function checkComposer(browser, url) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 928 },
    locale: "en-US",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const commands = [],
    errors = [];
  let attempts = 0;
  const chat = page.locator("aside#assistant-panel");
  const box = chat.locator("textarea.assistant-input");
  const mic = chat.getByRole("button", { name: "Dictate", exact: true });
  const preview = chat.locator(".chat-dictation");
  const app = url + "/w/personal/cdesktopnotemargin001";
  const speech = async (kind, id, text = "", at = 0) =>
    page.evaluate((event) => window.testSpeech(event), {
      kind,
      id,
      text,
      source: "mic",
      at,
    });
  const command = async (count, action) => {
    await expect.poll(() => commands.length).toBe(count);
    const [kind, id, language, locale, mode] = commands.at(-1);
    assert.equal(kind, action);
    assert.equal(mode, "manual");
    assert.ok(language === "auto" || language === "en-US");
    assert.equal(locale, "en");
    return id;
  };
  page.on("pageerror", (error) => errors.push(error.name));
  try {
    await context.route("**/*", (route) => {
      const address = new URL(route.request().url());
      if (address.origin !== url) return route.abort();
      if (address.pathname === "/api/desktop/codex-status" && route.request().headers()["x-jarvis-local"])
        return route.fulfill({ status: 204 });
      if (address.pathname.startsWith("/api/chat/stream")) {
        attempts++;
        return route.abort();
      }
      if (address.pathname.startsWith("/_latent/meeting/")) {
        commands.push(address.pathname.split("/").slice(3));
        return browser.browserType().name() === "chromium"
          ? route.abort("aborted")
          : route.fulfill({ status: 204 });
      }
      return route.continue();
    });
    await page.addInitScript(mockSpeech);
    await page.goto(app, { waitUntil: "networkidle" });
    await page.getByTestId("chat-fab").click();
    await box.waitFor();
    const visibleModel = chat
      .locator("[data-testid=chat-model-trigger] span:visible")
      .first();
    await expect(visibleModel).toContainText("Astra");
    await expect(visibleModel).toContainText("Light");
    assert.ok(
      await visibleModel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      "Model label is clipped",
    );
    await checkChatLayouts(page, chat, box);
    await chat
      .getByRole("button", { name: "Create HTML", exact: true })
      .click();
    await expect(box).toHaveValue(/interactive HTML/);
    await box.fill("");
    await chat.getByRole("button", { name: "Add page context" }).click();
    await page.getByRole("menuitem", { name: /Skills and prompts/ }).click();
    await expect(
      page.locator(".chat-skill-picker input").first(),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator(".chat-skill-picker")).toHaveCount(0);
    await box.focus();
    await page.keyboard.insertText("/");
    await page.locator(".chat-skill-picker").waitFor();
    await page.keyboard.press("Escape");
    await box.fill("");
    await page.keyboard.insertText("@");
    await page.keyboard.insertText("Tide log");
    await page
      .locator(".assistant-picker [role=option]")
      .filter({ hasText: "Long report" })
      .click();
    await expect(box).toBeFocused();
    await page.keyboard.insertText("please check.");
    await expect(box).toHaveValue("@Tide log please check.");
    // The independent web switch is on for new installations. The advanced
    // source selector appears only after changing local scope or edit mode.
    const web = chat.getByRole("button", { name: "Web search", exact: true });
    await expect(web).toHaveAttribute("aria-pressed", "true");
    await web.click();
    await expect(web).toHaveAttribute("aria-pressed", "false");
    await expect(box).toHaveValue("@Tide log please check.");
    await expect(chat.locator(".agent-sources-trigger")).toHaveCount(0);
    await chat.getByRole("button", { name: "Add page context" }).click();
    await page.getByRole("menuitem", { name: /AI editing mode/ }).hover();
    const webOption = page.getByRole("menuitemcheckbox", { name: "Web search", exact: true });
    await expect(webOption).toHaveAttribute("aria-checked", "false");
    await webOption.click();
    await expect(webOption).toHaveAttribute("aria-checked", "true");
    await page.getByRole("menuitem", { name: /Suggest edits/ }).click();
    await expect(web).toHaveAttribute("aria-pressed", "true");
    await expect(chat.locator(".agent-sources-trigger")).toHaveAttribute(
      "aria-label",
      /Suggest edits/,
    );
    // The native delegate consumes these commands without committing
    // a document. Wait for the intercepted command and verify its id.
    const previous = "Review the field notes.";
    await box.fill(previous);
    await box.evaluate((el) => el.setSelectionRange(11, 16));
    await mic.click({ noWaitAfter: true });
    const id = await command(1, "dictate");
    await speech("confirm", id);
    await speech("preparing", id);
    await speech("recording", id);
    await speech("final", id, "island");
    await speech("partial", "other-session", "unrelated");
    await expect(preview).not.toContainText("unrelated");
    await speech("partial", id, "under");
    await expect(preview).toContainText("island under");
    await expect(box).toHaveValue(previous);
    await preview
      .getByRole("button", { name: "Finish and insert in draft" })
      .click({ noWaitAfter: true });
    assert.equal(await command(2, "stop"), id);
    await speech("final", id, "survey");
    await speech("complete", id);
    await expect(box).toBeFocused();
    await expect(box).toHaveValue("Review the island survey notes.");
    await page.keyboard.insertText(" draft");
    const updated = "Review the island survey draft notes.";
    await expect(box).toHaveValue(updated);
    await mic.click({ noWaitAfter: true });
    const discard = await command(3, "dictate");
    await speech("recording", discard);
    await speech("final", discard, "Discard this.");
    await page.keyboard.press("Escape");
    assert.equal(await command(4, "stop"), discard);
    await speech("final", discard, "Late words.");
    await speech("complete", discard);
    await expect(mic).toBeVisible();
    await mic.click({ noWaitAfter: true });
    await speech("cancelled", await command(5, "dictate"));
    await expect(mic).toBeVisible();
    await mic.click({ noWaitAfter: true });
    await speech("error", await command(6, "dictate"), "busy");
    await expect(mic).toBeVisible();
    await expect(box).toHaveValue(updated);
    await checkReplyStream(page, chat, box);
    await chat.locator('button[title="Close chat"]').click();
    await expect(page.getByTestId("chat-fab")).toBeVisible();
    const transcript = await checkChatHistory(page, chat);
    await checkDesktopChrome(page);
    await checkHtmlBlock(page, app);
    // The server authorizes local Codex actions only on macOS.
    const agentUndo = process.platform === "darwin"
      ? await checkAgentUndo(context, url) : undefined;
    assert.equal(attempts, 0);
    assert.deepEqual(errors, []);
    return {
      agentUndo,
      sidebarPreview: true,
      sidebarMotion: true,
      chatLayouts: ["Sidebar", "Floating", "Full screen"],
      chatDraftPreserved: true,
      transcript,
      chatHistory: ["body search", "rename", "cancel", "archive", "undo"],
      sliders: ["stream", "insert", "drag", "undo"],
      chatResizeAndDrag: true,
      chatReducedMotion: true,
      replyStream: "simulated start, activity, text, finish and cancel",
      htmlBlock: true,
      presentation: true,
      turnInto: ["Block equation", "Page in", "Undo and redo"],
      htmlRequest: "intercepted",
      quickPrompt: true,
      skills: true,
      mentions: true,
      editMode: true,
      dictation: "simulated",
      sent: attempts,
    };
  } finally {
    await context.close();
  }
}

/** Verify the selected page block with a local interception. No provider
 * request is ever allowed to leave Playwright. */
async function checkHtmlBlock(page, app) {
  const pageId = app.split("/").at(-1);
  const article = page
    .locator(`[data-editor-page="${pageId}"] .ProseMirror`)
    .first();
  const slot = article.locator(".html-placeholder");
  const add = page.locator(".html-create");
  const menu = page.locator(".slash-palette");
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  const line = article.locator(":scope > p").last();
  await expect(line).toHaveText("Another passage.");
  await line.click({ position: { x: 240, y: 12 } });
  await expect
    .poll(() => line.evaluate((el) => el.contains(getSelection()?.anchorNode)))
    .toBe(true);
  await page.keyboard.press(
    process.platform === "darwin" ? "Meta+ArrowRight" : "End",
  );
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  await expect(line).toHaveText("/");
  await expect(menu).toBeVisible();
  const options = menu.locator("[role=option]");
  await expect(options.nth(0)).toHaveAttribute("aria-label", "Notetaker");
  await expect(options.nth(1)).toHaveAttribute("aria-label", "HTML");
  await expect(page.locator(".slash-typing")).toContainText("Type to search");
  await expect.poll(async () => (await menu.boundingBox())?.width).toBe(324);
  const box = await menu.boundingBox();
  assert.ok(box.height <= 301);
  const list = menu.getByRole("listbox");
  const selected = menu.locator('[role="option"][aria-selected="true"]');
  const totalHeight = await list.evaluate(el => el.scrollHeight);
  assert.ok(totalHeight > 3000 && await options.count() < 48);
  await page.keyboard.press("End");
  await expect(selected).toBeInViewport();
  const last = await selected.getAttribute("data-command");
  assert.ok(last && last !== "Notetaker");
  assert.equal(await selected.getAttribute("aria-posinset"), await selected.getAttribute("aria-setsize"));
  await page.keyboard.press("Home");
  await expect(selected).toHaveAttribute("aria-label", "Notetaker");
  await expect(selected).toBeInViewport();
  await page.keyboard.press("ArrowUp");
  await expect(selected).toHaveAttribute("data-command", last);
  await expect(selected).toBeInViewport();
  await page.keyboard.type("table");
  await expect(options).toHaveCount(3);
  await expect(options.first()).toHaveAttribute("aria-label", "Table");
  await menu.getByRole("button", { name: /Close menu/ }).click();
  await expect(menu).toHaveCount(0);
  await expect(line).toHaveText("/table");
  await expect(page.locator(".slash-typing")).toHaveCount(0);
  for (let i = 0; i < 6; i++) await page.keyboard.press("Backspace");
  await page.keyboard.type("/html");
  await expect(options.first()).toHaveAttribute("aria-label", "HTML");
  await page.keyboard.press("Enter");
  await expect(add).toBeVisible();
  await expect(add.locator(".html-presets button")).toHaveCount(6);
  await expect(slot).toBeVisible();
  await expect.poll(async () => (await add.boundingBox())?.width).toBe(540);
  await page.keyboard.press("Escape");
  await expect(add).toHaveCount(0);
  await expect(slot).toBeVisible();
  await slot.click();
  await add.getByRole("button", { name: "Examples" }).click();
  await expect(add.getByRole("button", { name: "Wave" })).toBeVisible();
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await add.locator(".html-upload").evaluate((el) => {
    const transfer = new DataTransfer();
    transfer.items.add(
      new File(
        [
          '<h1>Waves</h1><input aria-label="Range" type="range" value="10"><button onclick="this.innerText=7">Test</button>',
        ],
        "field.htm",
        { type: "text/html" },
      ),
    );
    for (const name of ["dragover", "drop"])
      el.dispatchEvent(
        new DragEvent(name, {
          dataTransfer: transfer,
          bubbles: true,
          cancelable: true,
        }),
      );
  });
  const frame = article.locator(".visual-viewport iframe");
  await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
  await frame.contentFrame().getByText("Test").click();
  await expect(frame.contentFrame().getByRole("button")).toHaveText("7");
  await article.locator(":scope > p").last().click();
  await page.keyboard.press(mod + "+z");
  await expect(slot).toBeVisible();
  await expect(add).toHaveCount(0);
  await page.keyboard.press(mod + "+Shift+z");
  await expect(frame.contentFrame().getByText("Waves")).toBeVisible();
  await page.keyboard.press(mod + "+z");
  await expect(slot).toBeVisible();
  const intercepted = [];
  await page.route("**/api/chat/stream", async (route) => {
    intercepted.push(route.request().postDataJSON());
    return route.fulfill({
      status: 400,
      json: { error: "Synthetic end of request" },
    });
  });
  const index = await slot.evaluate((el) => {
    const editor = el.closest(".ProseMirror");
    return Array.from(editor.children).findIndex((child) => child.contains(el));
  });
  assert.equal(index, 5);
  await slot.click();
  const idea = add.getByRole("textbox", { name: "Describe your idea" });
  await idea.fill("Sunrise at high tide");
  const finish = page.waitForResponse("**/api/chat/stream");
  await idea.press("Enter");
  await expect.poll(() => intercepted.length, { timeout: 15000 }).toBe(1);
  const [intent] = intercepted;
  assert.equal(intent.pageId, pageId);
  assert.deepEqual(intent.selection?.range, {
    kind: "blocks",
    first: index,
    last: index,
  });
  assert.match(intent.body, /Sunrise at high tide/);
  assert.match(intent.body, /html-live/);
  assert.match(intent.body, /edit_selection/);
  await (await finish).finished();
  await expect(page.getByTestId("chat-streaming")).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  // The handoff flushed the real placeholder. It must not reopen on reload.
  await page.reload({ waitUntil: "networkidle" });
  await expect(slot).toBeVisible();
  await expect(add).toHaveCount(0);
  await expect(article).not.toContainText("Type to search");
  await slot.click();
  await slot
    .locator("..")
    .locator("input[type=file]")
    .setInputFiles({
      name: "coast.html",
      mimeType: "text/html",
      buffer: Buffer.from(
        '<h1>Coast</h1><input type="range" aria-label="Tide" value="10" style="width:320px">',
      ),
    });
  await expect(frame.contentFrame().getByText("Coast")).toBeVisible();
  await checkPresentation(page, article, frame);
  await checkTurnInto(page, article, mod);
  assert.equal(intercepted.length, 1);
}

async function checkChatHistory(page, chat) {
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  const editor = page.locator('[data-editor-page="cdesktopnotemargin001"] .ProseMirror').first();
  // Click actual text. The center of this short paragraph is empty space.
  // Three quick clicks in the same spot can select the entire paragraph.
  const paragraphs = editor.locator(":scope > p");
  await paragraphs.first().dblclick({ position: { x: 22, y: 12 } });
  await expect.poll(() => editor.evaluate(el => el.editor.state.selection.empty)).toBe(false);
  await page.keyboard.press(mod + "+j");
  const writer = page.locator('[data-writing="true"]');
  await expect(writer).toBeVisible();
  await expect(page.locator(".inline-writer textarea")).toBeFocused();
  await expect(chat).not.toBeVisible();
  await page.keyboard.press("Escape");
  await expect(writer).toHaveCount(0);
  await expect(editor).toBeFocused();
  await paragraphs.nth(1).click({ position: { x: 16, y: 12 } });
  await expect.poll(() => editor.evaluate(el => el.editor.state.selection.empty)).toBe(true);
  await page.keyboard.press(mod + "+j");
  const history = page.locator(".agent-history");
  await chat.getByRole("button", { name: "Conversation history" }).click();
  await history.getByRole("button", { name: "Search chats" }).click();
  await history.getByRole("combobox").fill("plover");
  const row = history.getByRole("option");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Autumn visit");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(chat.locator(".assistant-scroll")).toContainText("plover count");
  const title = chat.locator(".assistant-title");
  const edit = page.locator(".assistant-rename input");
  await title.click();
  await edit.fill("Cancelled title");
  await page.keyboard.press("Escape");
  await expect(title).toHaveText("Autumn visit");
  const menu = async (name) => {
    await chat.getByRole("button", { name: "Chat actions" }).click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  await menu("Rename");
  await edit.fill("Autumn record");
  await edit.press("Enter");
  await expect(title).toHaveText("Autumn record");
  await menu("Archive");
  await page.locator("[data-sonner-toast]").filter({ hasText: "Chat archived" })
    .getByRole("button", { name: "Undo" }).click();
  await chat.getByRole("button", { name: "Conversation history" }).click();
  await expect(history.getByRole("option").filter({ hasText: "Autumn record" })).toHaveCount(1);
  await history.getByRole("option").filter({ hasText: "Wave motion notes" }).click();
  const transcript = await checkTranscript(page, chat);
  await chat.locator('button[title="Close chat"]').click();
  await expect(page.getByTestId("chat-fab")).toBeVisible();
  return transcript;
}

// Check the reading position across two prepends, including removal of
// the load button, then measure editing a draft without sending a prompt.
async function checkTranscript(page, chat) {
  const list = chat.locator(".assistant-scroll");
  const messages = list.locator("[data-message-role]");
  await expect(messages).toHaveCount(50);
  let maxDriftPx = 0;
  for (const size of [100, 150]) {
    await list.evaluate(el => { el.scrollTop = 0; });
    const more = list.getByRole("button", { name: "Show earlier messages" });
    await expect(more).toBeInViewport();
    const original = await messages.first().elementHandle();
    const offset = () => original.evaluate(node =>
      node.getBoundingClientRect().top - node.closest(".assistant-scroll").getBoundingClientRect().top,
    );
    const before = await offset();
    await more.click();
    await expect(messages).toHaveCount(size);
    await page.evaluate(() => new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    ));
    maxDriftPx = Math.max(maxDriftPx, Math.abs(await offset() - before));
    await original.dispose();
    assert.ok(maxDriftPx <= 2, "Earlier messages moved the reading position by " + maxDriftPx + "px");
  }

  const box = chat.locator("textarea.assistant-input");
  await box.fill("");
  await box.evaluate(input => {
    const times = [];
    let start;
    const begin = () => { start = performance.now(); };
    const end = event => {
      if (event.target !== input) return;
      input.getBoundingClientRect();
      times.push(performance.now() - start);
    };
    input.addEventListener("input", begin);
    window.addEventListener("input", end);
    window.endTranscriptSample = () => {
      window.removeEventListener("input", end);
      input.removeEventListener("input", begin);
      delete window.endTranscriptSample;
      return times.sort((a, b) => a - b);
    };
  });
  const text = "Trace the standing wave";
  await box.pressSequentially(text, { delay: 24 });
  await expect(box).toHaveValue(text);
  const events = await page.evaluate(() => window.endTranscriptSample());
  assert.equal(events.length, text.length);
  const last = messages.last();
  await last.getByRole("button", { name: "Answer actions" }).click();
  await expect(page.getByRole("menu").last()).toBeVisible();
  await page.keyboard.press("Escape");
  const helpful = last.getByRole("button", { name: "Good response" });
  await helpful.click();
  await expect(helpful).toBeEnabled();
  await expect(helpful).toHaveAttribute("aria-pressed", "true");
  await expect(box).toHaveValue(text);
  await box.fill("");
  return {
    messages: await messages.count(), maxDriftPx,
    inputMs: { samples: events.length, median: events[Math.floor(events.length / 2)], p95: events[Math.ceil(events.length * 0.95) - 1] },
  };
}

async function checkDesktopChrome(page) {
  const side = page.getByTestId("workspace-sidebar");
  const cap = page.locator(".sidebar-cap");
  const hide = page.getByTestId("sidebar-hide");
  const show = page.getByTestId("sidebar-show");
  const bar = page.locator(".workspace-bar");
  await expect(hide).toBeVisible();
  await expect.poll(async () => (await cap.boundingBox())?.height).toBe(36);
  const start = await bar.boundingBox();
  const x = (await hide.boundingBox()).x;
  // Inspect a middle frame, not just the two end states. The resize
  // panel used to finish its transform much earlier than the main column.
  await side.evaluate((host) => {
    const view = host.querySelector(".sidebar-view");
    const bar = document.querySelector(".workspace-bar");
    host.addEventListener("transitionrun", function sample(event) {
      if (event.target !== host || event.propertyName !== "width") return;
      host.removeEventListener("transitionrun", sample);
      const motion = host
        .getAnimations({ subtree: true })
        .filter(
          (animation) =>
            (animation.effect.target === host &&
              animation.transitionProperty === "width") ||
            (animation.effect.target === view &&
              animation.transitionProperty === "transform"),
        );
      const width = motion.find((a) => a.transitionProperty === "width");
      if (!width) return;
      const duration = width.effect.getTiming().duration;
      for (const animation of motion) {
        animation.pause();
        animation.currentTime = duration * 0.3;
      }
      try {
        host.midSlide = {
          duration,
          edge: view.getBoundingClientRect().right,
          column: bar.getBoundingClientRect().left,
        };
      } finally {
        for (const animation of motion) animation.play();
      }
    });
  });
  await hide.click();
  await expect.poll(async () => (await bar.boundingBox())?.x).toBe(0);
  const mid = await side.evaluate((host) => host.midSlide);
  assert.ok(
    mid && mid.duration === 200 && mid.column > 0 && mid.column < start.x,
  );
  assert.ok(
    Math.abs(mid.edge - mid.column) <= 1,
    "Sidebar separated from the document during the slide.",
  );
  await expect(cap).toHaveCount(1);
  await expect(cap.getByRole("link", { name: "Inbox" })).toBeVisible();
  assert.ok(Math.abs((await show.boundingBox()).x - x) <= 1);
  await cap.getByRole("button", { name: "New", exact: true }).click();
  await expect(page.getByRole("menuitem").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.mouse.move(740, 350);
  await show.hover();
  await expect(side).toHaveAttribute("data-preview", "true");
  await side.locator(".sidebar-search").hover();
  // Wait past the time the button's leave handler closes a missed preview.
  await page.waitForTimeout(350);
  await expect(side).toHaveAttribute("data-preview", "true");
  await expect(bar).toBeVisible();
  assert.equal((await bar.boundingBox()).x, 0);
  await show.click();
  await expect.poll(async () => (await bar.boundingBox())?.x).toBe(start.x);
  await expect(hide).toBeVisible();
}

async function checkPresentation(page, article, source) {
  const original = await article.innerText();
  const entry = article.locator(":scope > p").first();
  await entry.click({ button: "right" });
  const menu = page.locator(".block-action-menu");
  await expect(menu.locator(".block-action-meta time")).toHaveCount(1);
  await expect(menu.locator(".block-action-meta :is(button,[role=menuitem])")).toHaveCount(0);
  const commands = menu.locator(".block-action-search input");
  for (const term of ["copy markdown", "move up", "sync", "writing tools", "translate page"]) {
    await commands.fill(term);
    await expect(menu.locator(".block-action-results [role=menuitem]").first()).toBeVisible();
  }
  await commands.fill("");
  await menu.locator("[data-command=present]").click();
  const stage = page.locator(".presentation-stage");
  await expect(stage.locator(".latent-doc-renderer")).toBeVisible();
  const slider = stage
    .frameLocator("iframe")
    .getByRole("slider", { name: "Tide" });
  await expect(slider).toHaveValue("10");
  await slider.scrollIntoViewIfNeeded();
  await expect(slider).toBeInViewport();
  const rect = await slider.boundingBox();
  const y = rect.y + rect.height / 2;
  await page.mouse.move(rect.x + rect.width * 0.12, y);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width * 0.8, y, { steps: 18 });
  await page.mouse.up();
  await expect
    .poll(async () => Number(await slider.inputValue()))
    .toBeGreaterThan(50);
  const value = await slider.inputValue();
  await stage.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(stage.locator(".presentation-cover")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveValue(value);
  // Escape leaves native fullscreen first. A windowed presentation can
  // close immediately, including on hosts without the Fullscreen API.
  if (await stage.evaluate(el => el.hasAttribute("data-fullscreen"))) {
    await page.keyboard.press("Escape");
    await expect(stage).not.toHaveAttribute("data-fullscreen", "true");
    await expect(slider).toHaveValue(value);
  }
  await page.keyboard.press("Escape");
  await expect(stage).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => !!document.fullscreenElement))
    .toBe(false);
  await expect(source.contentFrame().getByRole("slider")).toHaveValue("10");
  assert.equal(await article.innerText(), original);
  await entry.click();
  await page.keyboard.press("Meta+Alt+p");
  await expect(stage.locator(".presentation-cover")).toBeVisible();
  await stage.getByRole("button", { name: "Exit presentation" }).click();
  await expect(stage).toHaveCount(0);
}

async function checkTurnInto(page, article, mod) {
  const entry = article.locator(":scope > p").first();
  const menu = page.locator(".block-action-menu");
  const types = page.locator(".selection-turn:visible");
  const text = "Report the total.";
  const open = async () => {
    await expect(entry).toHaveText(text);
    await entry.click({ button: "right" });
    await menu
      .getByRole("menuitem", { name: "Turn into", exact: true })
      .hover();
    await expect(types).toBeVisible();
  };
  const history = async (key) => {
    await expect(article).toHaveAttribute("contenteditable", "true");
    await article.focus();
    await page.keyboard.press(mod + "+" + key);
  };
  await open();
  await types.locator("[data-command=block-equation]").click();
  const dialog = page
    .getByRole("dialog")
    .filter({ has: page.getByTestId("equation-live-preview") });
  await expect(dialog.locator("textarea")).toHaveValue(text);
  const latex = "f(x) = x^2 + 1";
  await dialog.locator("textarea").fill(latex);
  await expect(dialog.locator(".katex").first()).toBeVisible();
  await dialog.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(article.locator(".latent-math-block-view")).toHaveAttribute(
    "data-latex",
    latex,
  );
  await expect(article).not.toContainText(text);
  await history("z");
  await open();
  await types.locator("[data-command=page-in]").hover();
  const picker = page.locator(".turn-page-picker");
  const input = picker.getByRole("combobox");
  await expect(input).toBeFocused();
  await input.fill("Long report");
  // A left-opening picker overlaps the main context menu. This must be a
  // real pointer action to catch a disappearing target on pointerleave.
  await picker
    .getByRole("menuitem")
    .filter({ hasText: "Long report" })
    .first()
    .click();
  const link = article.locator("a.latent-mention").filter({ hasText: text });
  await expect(link).toBeVisible();
  const href = await link.getAttribute("href");
  assert.ok(href && !href.endsWith("/fieldlong"));
  await history("z");
  await expect(entry).toHaveText(text);
  await expect(link).toHaveCount(0);
  await history("Shift+z");
  await expect(link).toHaveAttribute("href", href);
  await history("z");
  await expect(entry).toHaveText(text);
  await expect(link).toHaveCount(0);
  await expect(article).toHaveAttribute("contenteditable", "true");
  await page.reload({ waitUntil: "networkidle" });
  await expect(entry).toHaveText(text);
  await expect(article.locator("iframe")).toHaveCount(1);
}

/** Exercise the same conversation in each presentation. An in-flight input
 * must keep its DOM node, selection and contents when the layout changes. */
async function checkChatLayouts(page, chat, box) {
  const dock = page.locator(".assistant-dock");
  const action = chat.getByRole("button", { name: "Chat actions" });
  const composer = chat.locator(".assistant-composer");
  const add = chat.getByRole("button", { name: "Add page context" });
  const bar = chat.locator(".assistant-bar");
  const clip = dock.locator(".assistant-clip");
  const side = dock.locator(".assistant-resizer");
  const top = dock.locator(".agent-resize-height");
  const drag = async (target, dx, dy) => {
    const rect = await target.boundingBox();
    const x = rect.x + rect.width / 2,
      y = rect.y + rect.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 6 });
    await page.mouse.up();
  };
  await expect(dock).toHaveCSS("width", "360px");
  await expect(chat.locator(".assistant-bar")).toHaveCSS("height", "44px");
  await expect(chat.locator(".assistant-prompts button")).toHaveCount(4);
  await expect(composer).toHaveCSS("width", "328px");
  // This fixture has a Codex model. Its execution target reserves a row
  // even when the draft is empty, so typing never shifts the controls.
  const checkEmpty = async () => {
    await expect(box).toHaveValue("");
    await expect(box).toHaveCSS("height", "40px");
    await expect(composer.locator(".chat-execution-row")).toHaveCSS("height", "24px");
    await expect(composer).toHaveCSS("height", "120px");
  };
  await checkEmpty();
  // Desktop WebKit zoom can widen the placeholder in an empty, focused
  // textarea. Check both its overflow policy and the actual wrapping area.
  const checkWidth = async () => {
    await expect(box).toHaveCSS("overflow-x", "hidden");
    await expect(box).toHaveAttribute("wrap", "soft");
    await expect.poll(() => box.evaluate(field => {
      const parent = field.parentElement;
      const style = getComputedStyle(parent);
      const inner = parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return Math.abs(inner - field.offsetWidth) <= 1 && field.scrollWidth <= field.clientWidth + 1;
    })).toBe(true);
  };
  await box.focus();
  await checkWidth();
  const urlDraft = "课堂笔记\nhttps://example.invalid/" + "x".repeat(113);
  await box.fill(urlDraft);
  await expect.poll(() => box.evaluate(el => el.clientHeight)).toBeGreaterThan(60);
  await checkWidth();
  await expect(box).toHaveValue(urlDraft);
  await box.fill("请保留完整文字".repeat(110));
  await expect.poll(() => box.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await checkWidth();
  await box.fill("");
  await checkEmpty();
  await expect(chat.locator(".agent-current-page")).toHaveCount(0);
  await expect(chat.locator(".agent-sources-trigger")).toHaveCount(0);
  await expect(clip).toHaveCSS("transition-duration", "0.2s");
  await expect(clip).toHaveCSS("transform", "none");
  await drag(side, -74, 0);
  await expect(dock).toHaveCSS("width", "434px");
  await side.dblclick();
  await expect(dock).toHaveCSS("width", "360px");
  await add.click();
  await page.getByRole("menuitem", { name: /Add a page/ }).click();
  const picker = page.locator(".assistant-picker");
  await expect(picker.locator("input")).toBeFocused();
  await picker.locator("input").fill("Tide log");
  await picker.getByRole("option").filter({ hasText: "Long report" }).click();
  await expect(box).toBeFocused();
  const picked = chat.getByRole("button", { name: /Remove Tide log/ });
  await expect(picked).toBeVisible();
  const draft =
    "Keep my place. " + "Use my notes to explain this figure. ".repeat(4);
  await box.fill(draft);
  await box.evaluate((node) => {
    node.setSelectionRange(5, 13);
    window.__originalDraftNode = node;
  });
  const check = async () => {
    await checkWidth();
    await expect(box).toBeFocused();
    await expect(box).toHaveValue(draft);
    await expect(picked).toBeVisible();
    assert.deepEqual(
      await box.evaluate((node) => [
        node === window.__originalDraftNode,
        node.selectionStart,
        node.selectionEnd,
      ]),
      [true, 5, 13],
    );
  };
  const setLayout = async (name) => {
    await action.click();
    await page.getByRole("menuitem", { name, exact: true }).click();
    await check();
  };
  const draftHeight = (await box.boundingBox()).height;
  assert.ok(draftHeight > 40 && draftHeight <= 160);
  await setLayout("Floating");
  await expect(dock).toHaveAttribute("data-floating", "true");
  await expect(dock).toHaveCSS("width", "450px");
  await expect(dock).toHaveCSS("height", "500px");
  await expect(dock).toHaveCSS("transform", "none");
  const before = await dock.boundingBox();
  await drag(bar, -105, -33);
  await expect
    .poll(async () => (await dock.boundingBox()).x)
    .toBe(before.x - 105);
  await expect
    .poll(async () => (await dock.boundingBox()).y)
    .toBe(before.y - 33);
  await drag(top, 0, -59);
  await expect(dock).toHaveCSS("height", "559px");
  await top.dblclick();
  await expect(dock).toHaveCSS("height", "500px");
  await expect.poll(async () => (await dock.boundingBox()).x).toBe(before.x);
  await setLayout("Full screen");
  await expect
    .poll(async () => (await box.boundingBox()).height)
    .toBeLessThan(draftHeight);
  await expect(dock).toHaveAttribute("data-full", "true");
  await expect(page.locator("#main")).toHaveJSProperty("inert", true);
  await expect(dock.locator(".assistant-resizer")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(dock).toHaveAttribute("data-floating", "true");
  await check();
  await setLayout("Sidebar");
  await expect(page.locator("#main")).toHaveJSProperty("inert", false);
  await expect(dock).toHaveCSS("width", "360px");
  // A compact desktop switches to an overlay. Resizing or reopening must
  // keep the draft, release the document on close and honor system motion.
  const initial = page.viewportSize();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(clip).toHaveCSS("transition-duration", "0s");
  // Desktop zoom can leave fewer than 768 CSS pixels on an 800px window.
  for (const width of [880, 709]) {
    await page.setViewportSize({ width, height: 545 });
    await expect(dock).toHaveAttribute("data-overlay", "true");
    await expect(page.locator("#main")).toHaveJSProperty("inert", true);
    await expect.poll(async () => {
      const panel = await dock.boundingBox();
      const input = await composer.boundingBox();
      return panel && input && Math.abs(panel.x + panel.width - width) <= 1 &&
        input.x >= panel.x && input.x + input.width <= width;
    }).toBe(true);
    await check();
  }
  const toggle =
    process.platform === "darwin" ? "Meta+Shift+i" : "Control+Shift+i";
  await page.keyboard.press(toggle);
  await expect(dock).toHaveCSS("visibility", "hidden");
  await expect(page.locator("#main")).toHaveJSProperty("inert", false);
  await page.setViewportSize(initial);
  await expect(dock).toHaveCSS("width", "0px");
  await page.keyboard.press(toggle);
  await expect(dock).toHaveCSS("width", "360px");
  await check();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(clip).toHaveCSS("transition-duration", "0.2s");
  await picked.click();
  await box.fill("");
  await checkEmpty();
  await box.evaluate(() => {
    delete window.__originalDraftNode;
  });
}

/** Intercept the browser's fetch before it can reach the server. Deliver
 * provider-public fields one at a time so the intermediate states are tested.
 * The explicit insert and undo below affect the disposable document only.
 * No account access, model turns or remote tool calls occur. */
async function checkReplyStream(page, chat, box) {
  await chat.locator(".agent-sources-trigger").click();
  await page.getByRole("menuitem", { name: /^Agent/ }).click();
  await expect(chat.locator(".agent-sources-trigger")).toHaveCount(0);
  await page.evaluate(() => {
    const fetchReal = window.fetch;
    window.fetch = (url, options) => {
      if (url !== "/api/chat/stream") return fetchReal(url, options);
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(control) {
          window.streamProbe = {
            request: JSON.parse(options.body),
            write(frame) {
              control.enqueue(encoder.encode(JSON.stringify(frame) + "\n"));
            },
            close() {
              this.write({ type: "end" });
              control.close();
            },
            aborted: false,
          };
          options.signal.addEventListener("abort", () => {
            window.streamProbe.aborted = true;
            control.error(new DOMException("Aborted", "AbortError"));
          });
        },
      });
      return Promise.resolve(
        new Response(stream, {
          headers: { "content-type": "application/x-ndjson" },
        }),
      );
    };
    window.endProbe = () => {
      window.fetch = fetchReal;
      delete window.streamProbe;
      delete window.endProbe;
    };
  });
  const stream = chat.getByTestId("chat-streaming");
  const send = chat.getByRole("button", { name: "Send message" });
  const frame = (event) =>
    page.evaluate((data) => window.streamProbe.write(data), event);
  const ask = async (prompt) => {
    await box.fill(prompt);
    await send.click();
    await page.waitForFunction(
      (text) => window.streamProbe?.request.body === text,
      prompt,
    );
    await expect(stream).toBeVisible();
  };
  const decision = {
    model: "gpt-6.3-astra",
    effort: "low",
    task: "chat",
    origin: "default",
    reasons: [],
  };
  try {
    await ask("Explain the observations.");
    const request = await page.evaluate(() => window.streamProbe.request);
    assert.equal(request.pageId, "cdesktopnotemargin001");
    assert.equal(request.sources.web, true);
    assert.equal(request.sources.workspace, true);
    assert.equal(request.sources.followPage, true);
    assert.equal(request.readOnly, false);
    assert.equal(request.suggestEdits, undefined);
    await frame({ type: "model", decision });
    await expect(stream.locator(".ai-model-badge")).toContainText(
      "Astra · Light",
    );
    const activity = {
      name: "read_page",
      label: "Survey notes",
      pageId: request.pageId,
    };
    await frame({ type: "activity", event: { ...activity, state: "started" } });
    await expect(stream.locator("li[data-active]")).toContainText(
      "Survey notes",
    );
    await frame({ type: "activity", event: { ...activity, state: "done" } });
    await expect(stream.locator("li[data-active]")).toHaveCount(0);
    await expect(stream.locator(".ai-step-resource")).toHaveAttribute(
      "href",
      /cdesktopnotemargin001$/,
    );
    await frame({
      type: "progress",
      event: {
        kind: "update",
        id: "step",
        text: "Comparing the observations.",
      },
    });
    await expect(stream).toContainText("Comparing the observations.");
    await frame({ type: "web", results: [
      { title: "Public reference", url: "https://www.iana.org/help/example-domains" },
      { title: "Ignored", url: "file:///not-a-source" },
    ] });
    const links = stream.locator(".chat-web-results");
    await links.locator("summary").click();
    await expect(links.locator("a")).toHaveCount(1);
    await expect(links.locator("a")).toHaveAttribute("href", "https://www.iana.org/help/example-domains");
    await links.locator("summary").click();
    await frame({ type: "text", delta: "The first reading " });
    await expect(stream.locator(".notion-markdown")).toContainText(
      "first reading",
    );
    await frame({ type: "text", delta: "was **higher**." });
    await expect(stream.locator("strong")).toHaveText("higher");
    // A completed binding is interactive even before the reply is finished.
    await frame({
      type: "text",
      delta: [
        "",
        "",
        "```openui",
        "root = Col([control, drawing, value])",
        "$t = 2",
        'control = Slider($t, 0, 4, 1, "Time")',
        'drawing = Svg([Circle(12 + 25 * $t, 24, 7, "#2672d8")], "0 0 140 48", "Position over time")',
        'value = Text("Distance = " + ($t * $t))',
        "",
      ].join("\n"),
    });
    const slider = stream.locator('input[type="range"]');
    await expect(slider).toHaveValue("2");
    const dot = stream.getByRole("img", { name: "Position over time" }).locator("circle");
    await expect(dot).toHaveAttribute("cx", "62");
    await frame({ type: "text", delta: "```\n\n" });
    await slider.press("ArrowRight");
    await expect(dot).toHaveAttribute("cx", "87");
    await expect(stream).toContainText("Distance = 9");
    await frame({ type: "text", delta: "Try changing the time." });
    await expect(stream).toContainText("Try changing the time.");
    await expect(slider).toHaveValue("3");
    const editor = page
      .locator('[data-editor-page="cdesktopnotemargin001"] .ProseMirror')
      .first();
    const inserted = editor.locator('.latent-openui input[type="range"]');
    await expect(inserted).toHaveCount(0);
    await chat.getByRole("button", { name: "Chat actions" }).click();
    await page
      .getByRole("menuitem", { name: "Full screen", exact: true })
      .click();
    await expect(page.locator("#main")).toHaveJSProperty("inert", true);
    await stream
      .getByRole("button", { name: "Insert into page", exact: true })
      .click();
    await expect(editor).toBeFocused();
    await expect(inserted).toHaveValue("3");
    await expect(inserted).toBeInViewport({ ratio: 0.95 });
    const toast = page.locator("[data-sonner-toast]").last();
    if (await toast.isVisible()) {
      const note = await toast.boundingBox();
      const composer = await chat.locator(".assistant-composer").boundingBox();
      if (composer && note) assert.ok(
        note.x + note.width <= composer.x || note.x >= composer.x + composer.width ||
        note.y + note.height <= composer.y || note.y >= composer.y + composer.height,
        "an inserted figure must not block the composer",
      );
    }
    const range = await inserted.boundingBox();
    await page.evaluate(() => {
      window.blockDragStarts = 0;
      document.addEventListener("dragstart", () => window.blockDragStarts++, { capture: true, once: true });
    });
    await page.mouse.move(range.x + range.width * 0.75, range.y + range.height / 2);
    await page.mouse.down();
    await page.mouse.move(range.x + range.width * 0.25, range.y + range.height / 2, { steps: 23 });
    await page.mouse.up();
    await expect(inserted).toHaveValue("1");
    assert.equal(await page.evaluate(() => window.blockDragStarts), 0);
    await expect(editor).toContainText("Distance = 1");
    // Restore focus to the page for Undo. A slider change must not add a
    // text editing step or affect the original slider in chat.
    await editor.focus();
    await page.keyboard.press(
      process.platform === "darwin" ? "Meta+z" : "Control+z",
    );
    await expect(inserted).toHaveCount(0);
    await expect(slider).toHaveValue("3");
    await stream.locator(".ai-timeline-toggle").click();
    await expect(stream.locator(".ai-timeline-fold")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    await page.evaluate(() => window.streamProbe.close());
    await expect(stream).toHaveCount(0);
    await chat.getByRole("button", { name: "Web search", exact: true }).click();
    await ask("Check the other reading.");
    assert.equal(await page.evaluate(() => window.streamProbe.request.sources.web), false);
    await expect(stream.locator(".chat-web-results")).toHaveCount(0);
    await frame({ type: "model", decision });
    await chat.getByRole("button", { name: "Stop", exact: true }).click();
    await expect
      .poll(() => page.evaluate(() => window.streamProbe.aborted))
      .toBe(true);
    await expect(stream).toHaveCount(0);
    await expect(box).toHaveValue("");
    await expect(chat.getByTestId("chat-error")).toHaveCount(0);
  } finally {
    await page.evaluate(() => window.endProbe());
  }
}
