// A new local workspace with an untouched pre-id guide. Only the real
// comment action runs. Intercept the resulting job before any model work.
import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { mockSpeech } from "./check-composer.mjs";

export const draftPageId = "cdesktopdraftslegacy01";

export async function checkDrafts(browser, url) {
  const context = await browser.newContext({
    locale: "zh-CN", viewport: { width: 1512, height: 872 },
  });
  const page = await context.newPage();
  const jobs = [];
  const errors = [];
  let sends = 0;
  page.setDefaultTimeout(10000);
  page.on("pageerror", error =>
    errors.push(/^\w*Error$/.test(error.name) ? error.name : "exception"));
  await page.addInitScript(mockSpeech);
  let pendingDiscussion;
  let interrupted = false;
  let counts = 0;
  let reloads = 0;
  await context.route("**/*", async (route) => {
    const path = new URL(route.request().url());
    if (path.origin !== url) return route.abort();
    if (path.pathname === "/api/chat/discussion") {
      jobs.push(route.request().postDataJSON());
      return route.fulfill({ status: 409, json: { error: "Test stopped before generation." } });
    }
    if (path.pathname === "/api/chat/stream") {
      sends++;
      return route.abort();
    }
    // The comment itself has been saved. Keep the following read in flight
    // until a real reload interrupts it. A stale fallback used to navigate
    // again and trigger WebKit errors in the departing document.
    const req = route.request();
    if (path.pathname === "/api/inbox/count") counts++;
    if (jobs.length && req.isNavigationRequest()) reloads++;
    if (pendingDiscussion && req.isNavigationRequest()) {
      const read = pendingDiscussion;
      pendingDiscussion = undefined;
      interrupted = true;
      await read.abort("aborted");
    }
    if (jobs.length && !interrupted && !pendingDiscussion && req.headers()["next-action"] &&
        req.postData() === JSON.stringify([draftPageId])) {
      pendingDiscussion = route;
      return;
    }
    return route.continue();
  });

  try {
    await page.goto(url + "/w/personal/" + draftPageId, { waitUntil: "networkidle" });
    const article = page.locator("[data-editor-page] .ProseMirror").first();
    const line = article.locator("p").nth(1);
    await expect(line).toContainText("在空行输入");
    const before = await article.textContent();
    assert.equal(await line.getAttribute("data-block-id"), null);
    await line.evaluate((p) => {
      p.closest(".ProseMirror").focus();
      getSelection().setBaseAndExtent(p.firstChild, 5, p.firstChild, 0);
    });
    await expect(page.locator("[data-bubble-toolbar]")).toBeVisible();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+m" : "Control+Shift+m");
    const composer = page.locator(".floating-comment .disc-compose");
    const field = composer.locator("textarea").first();
    await expect(field).toBeFocused();
    await expect(line.locator("[data-comment-draft]")).toHaveText("在空行输入");
    const id = await line.getAttribute("data-block-id");
    assert.ok(id);
    await field.fill("@jarvis 解释一下");
    await composer.locator(".disc-send").click();
    await expect.poll(() => jobs.length).toBe(1);
    assert.equal(jobs[0].action, "run");
    await expect(page.getByText(/Invalid input: expected string/)).toHaveCount(0);
    await expect(line.locator("[data-comment-id]")).toHaveAttribute("data-comment-id", jobs[0].commentId);
    await expect.poll(() => !!pendingDiscussion).toBe(true);
    await expect.poll(() => counts).toBe(1);
    await page.reload({ waitUntil: "networkidle" });
    assert.ok(interrupted);
    await expect(line).toHaveAttribute("data-block-id", id);
    await expect(line.locator("[data-comment-id]")).toHaveText("在空行输入");
    assert.equal(await article.textContent(), before);
    assert.equal(jobs.length, 1);

    await page.getByTestId("chat-fab").click();
    const panel = page.locator("#assistant-panel");
    const box = panel.locator("textarea.assistant-input");
    const trigger = panel.getByTestId("chat-model-trigger");
    await expect(trigger).toBeInViewport();
    // Complete model discovery between pointerdown and pointerup. The menu
    // opens upwards, so growing below Auto used to move the target mid-click.
    const preflights = [];
    const discovery = Promise.withResolvers();
    await page.route("**/api/desktop/codex-status*", async route => {
      if (route.request().headers()["x-jarvis-local"]) {
        preflights.push({ action: route.request().headers()["x-jarvis-local"], body: route.request().postData() });
        return route.fulfill({ status: 204 });
      }
      await discovery.promise;
      const models = Array.from({ length: 6 }, (_, index) => ({
        id: "local-" + index, label: "Local " + index, efforts: ["low"],
      }));
      await route.fulfill({ json: { ok: true, status: { available: true, windows: [], models } } });
    });
    await trigger.click();
    const auto = page.locator(".agent-auto-model");
    await auto.hover();
    const start = await auto.boundingBox();
    await page.mouse.down();
    discovery.resolve();
    await expect(page.locator(".agent-model-options [role=menuitem]")).toHaveCount(6);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const end = await auto.boundingBox();
    await page.mouse.up();
    assert.ok(Math.abs(start.y - end.y) < 1, "Auto moved while pressed");
    await expect(trigger).toContainText("Auto");
    await box.focus();
    await page.evaluate(() => document.fonts.ready);
    await box.evaluate((el) => {
      const card = el.closest(".assistant-composer");
      const send = card.querySelector(".assistant-send");
      const frames = window.inputFrames = [];
      const track = () => {
        if (!window.inputFrames || !el.isConnected) return;
        frames.push([el.getBoundingClientRect().top, card.offsetHeight, send.getBoundingClientRect().top]);
        requestAnimationFrame(track);
      };
      track();
    });
    const preview = panel.locator(".ai-draft-preview");
    const begin = async () => box.dispatchEvent("compositionstart", { data: "" });
    const commit = async (value) => {
      await box.fill(value);
      await box.dispatchEvent("compositionend", { data: value });
    };
    await begin();
    await box.fill("pin");
    await page.waitForTimeout(260);
    await expect(preview).toHaveCount(0);
    assert.deepEqual(preflights, [], "opening, focus and preedit stay local");
    await commit("拼音");
    await expect.poll(() => preflights.length).toBe(1);
    await expect(preview).toBeVisible();
    const previous = await preview.innerText();
    const badge = await preview.elementHandle();
    await begin();
    for (const value of ["拼音j", "拼音jie", "拼音jieshi"]) {
      await box.fill(value);
      await page.waitForTimeout(215);
      assert.equal(await preview.innerText(), previous);
    }
    // Confirming a candidate can send an Enter without isComposing on WebKit.
    // Dispatch just the event the input method hands to React. A physical
    // Enter without an active OS IME would also add a literal newline.
    await box.dispatchEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, isComposing: false });
    await expect(box).toHaveValue("拼音jieshi");
    assert.equal(sends, 0);
    await commit("拼音解释一下");
    for (const value of ["A", "A short", "A short question", "分析并重写整篇报告"]) {
      await box.fill(value);
      assert.ok(await badge.evaluate((el) => el.isConnected), "Do not remount the badge between keystrokes");
      await page.waitForTimeout(220);
      await expect(preview).toBeVisible();
    }
    assert.deepEqual(preflights, [{ action: "prepare", body: null }], "never send draft text or poll on input");
    await box.fill("");
    await expect(preview).toHaveCount(0);
    if (browser.browserType().name() === "chromium") {
      // Exercise the engine's native pre-edit and commit path as well.
      const cdp = await context.newCDPSession(page);
      try {
        for (const text of ["n", "ni", "nihao"]) {
          await cdp.send("Input.imeSetComposition", {
            text, selectionStart: text.length, selectionEnd: text.length,
          });
          await page.waitForTimeout(185);
          await expect(preview).toHaveCount(0);
        }
        await cdp.send("Input.insertText", { text: "你好" });
        await expect(box).toHaveValue("你好");
        await expect(preview).toBeVisible();
      } finally {
        await cdp.detach();
      }
      await box.fill("");
    }
    await box.pressSequentially("hello", { delay: 45 });
    await expect(preview).toBeVisible();
    await expect(box).toBeFocused();
    const samples = await page.evaluate(() => {
      const frames = window.inputFrames;
      delete window.inputFrames;
      return frames;
    });
    const drift = samples[0].map((_, i) => {
      const axis = samples.map((frame) => frame[i]);
      return Math.max(...axis) - Math.min(...axis);
    });
    assert.ok(samples.length > 10);
    assert.deepEqual(drift, [0, 0, 0], "Auto moved the input, the card, or the send button");
    await box.fill("第一行\n第二行\n第三行\n第四行");
    await expect.poll(() => box.evaluate((el) => el.clientHeight)).toBeGreaterThan(56);
    await box.fill("");
    await trigger.click();
    await page.locator(".agent-model-menu").getByRole("menuitem", { name: /Use workspace settings|遵循工作区设置/ }).click();
    await expect(trigger).toContainText("Astra");
    await expect(panel.locator(".ai-draft-slot")).toHaveCount(0);
    assert.equal(sends, 0);
    assert.equal(reloads, 1, "An interrupted comment read must not reload the note again");
    assert.equal(counts, 1);
    assert.deepEqual(errors, []);
    return { anchored: true, reopened: true, interceptedAssignments: jobs.length,
      ime: true, samples: samples.length, drift, modelRequests: sends, counts, reloads };
  } finally {
    await context.close();
  }
}
