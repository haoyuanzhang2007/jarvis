// Disposable workspace only. No generation, live audio or changes to account limits.
import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { discussionId } from "./check-discussions.mjs";

export async function checkSettings(browser, url) {
  const context = await browser.newContext({
    viewport: { width: 1375, height: 784 },
    locale: "en-US",
  });
  const page = await context.newPage();
  const errors = [];
  const times = [];
  let attempts = 0;
  let checks = 0;
  let releaseStatus;
  const pendingStatus = new Promise(resolve => { releaseStatus = resolve; });
  await context.route("**/*", (route) => {
    const address = new URL(route.request().url());
    if (address.origin !== url) return route.abort();
    if (address.pathname === "/api/desktop/codex-status") {
      assert.equal(route.request().method(), "GET");
      checks++;
      // Keep the helper pending until after the next pane is usable. Never
      // start an actual Codex session during a disposable shell benchmark.
      return pendingStatus.then(() => route.fulfill({
        json: { ok: false, error: "Offline fixture" },
      })).catch(() => {});
    }
    if (
      address.pathname.startsWith("/api/chat/") ||
      address.pathname.startsWith("/_latent/meeting/")
    ) {
      attempts++;
      return route.abort();
    }
    return route.continue();
  });
  page.on("pageerror", (error) => errors.push(error.name + ": " + error.message));
  page.setDefaultTimeout(15000);
  const original = url + "/w/personal/" + discussionId;
  const settings = page.locator(".settings-window");
  const search = settings.locator(".settings-search input");
  const rail = settings.locator(".settings-rail");
  const choice = (key) => settings.locator('[data-setting="' + key + '"]');
  const meetingPreferences = async () => {
    // A search result jumps directly to its control. Opening Meeting notes
    // from the rail or a fresh URL starts on the workspace tab.
    const tab = (id) => settings.locator('[data-meeting-pane="' + id + '"]');
    await expect(tab("workspace")).toHaveAttribute("aria-pressed", "true");
    await expect(choice("recording").getByRole("switch")).toBeVisible();
    await tab("filing").click();
    await expect(choice("filing")).toBeVisible();
    await tab("preferences").click();
    await expect(tab("preferences")).toHaveAttribute("aria-pressed", "true");
    await expect(choice("speech").locator("select")).toHaveValue("zh-HK");
    await expect(choice("format").locator("select")).toHaveValue("interview");
    await expect(choice("summarize").getByRole("switch")).not.toBeChecked();
  };
  const open = async () => {
    const start = performance.now();
    await page.evaluate(() =>
      window.dispatchEvent(new CustomEvent("latent:shell:settings")),
    );
    await expect(search).toBeFocused({ timeout: 15000 });
    await expect(choice("theme")).toBeVisible();
    times.push(Math.round(performance.now() - start));
    await expect(settings).toHaveCount(1);
  };
  const close = async () => {
    await page.keyboard.press("Escape");
    await expect(settings).toHaveCount(0, { timeout: 10000 });
    await expect(page).toHaveURL(original, { timeout: 10000 });
  };
  try {
    // The desktop scrolls the document and the sidebar independently. The
    // settings backdrop must cover both, even above a raised editor tool.
    const long = url + "/w/personal/fieldlong";
    await page.goto(long, { waitUntil: "networkidle" });
    const main = page.locator("main.workspace-main");
    await expect(page.locator('[data-editor-page="fieldlong"] .ProseMirror').first()).toBeVisible();
    await main.evaluate(node => { node.scrollTop = 320; });
    await open();
    const scrim = page.locator(".settings-scrim[data-fixed-workspace]");
    await expect(scrim).toBeVisible();
    await expect(settings).toHaveAttribute("aria-modal", "true");
    const behind = await main.evaluate(node => node.scrollTop);
    assert.ok(behind > 0);
    const corners = await scrim.evaluate(node =>
      [[3, 3], [innerWidth - 3, 3], [3, innerHeight - 3], [innerWidth - 3, innerHeight - 3]]
        .every(([x, y]) => document.elementFromPoint(x, y) === node),
    );
    assert.ok(corners, "Settings must cover all four corners");
    for (const key of ["Shift+Tab", "Shift+Tab", "Tab", "Tab"]) {
      await page.keyboard.press(key);
      assert.ok(await settings.evaluate(node => node.contains(document.activeElement)));
    }
    await page.mouse.move(1350, 380);
    await page.mouse.wheel(0, 380);
    const body = settings.locator(".settings-body");
    await body.hover();
    await page.mouse.wheel(0, 430);
    await expect.poll(() => body.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    assert.equal(await main.evaluate(node => node.scrollTop), behind);
    await page.mouse.click(15, 380);
    await expect(settings).toHaveCount(0);
    await expect(scrim).toHaveCount(0);
    await expect(page).toHaveURL(long);
    assert.equal(await main.evaluate(node => node.scrollTop), behind);
    await page.setViewportSize({ width: 640, height: 700 });
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("latent:shell:settings")));
    await expect(body).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);
    await expect(page).toHaveURL(long);
    await page.setViewportSize({ width: 1375, height: 784 });
    await page.goto(original, { waitUntil: "networkidle" });
    await open();
    const geometry = await settings.evaluate((w) => ({
      width: w.clientWidth,
      height: w.clientHeight,
      rail: w.querySelector("nav").clientWidth,
      article: w.querySelector(".settings-content").clientWidth,
    }));
    assert.ok(Math.abs(geometry.width - 1238) <= 1);
    assert.ok(Math.abs(geometry.height - 648) <= 1);
    assert.equal(geometry.rail, 240);
    assert.equal(geometry.article, 800);
    await search.fill("theme");
    await expect(rail.getByRole("option")).toHaveCount(2);
    await search.press("Escape");
    await expect(search).toHaveValue("");
    await search.fill("回车");
    await search.press("Enter");
    const newline = choice("newline").getByRole("switch");
    await expect(newline).toBeFocused();
    await newline.check();
    const contrast = choice("contrast").locator("select");
    await contrast.selectOption("1");
    await expect(page.locator("html")).toHaveClass(/high-contrast/);
    await contrast.selectOption("system");
    await expect(page.locator("html")).not.toHaveClass(/high-contrast/);
    await search.fill("转写");
    await search.press("Enter");
    await expect(choice("speech").locator("select")).toBeFocused();
    await choice("speech").locator("select").selectOption("zh-HK");
    await choice("format").locator("select").selectOption("interview");
    await choice("summarize").getByRole("switch").uncheck();
    if (process.platform === "darwin") {
      await settings.locator(".settings-internal-link").click();
      await expect(choice("task-meeting")).toBeVisible();
      await expect(settings).toHaveCount(1);
      await search.fill("auto");
      await expect(rail.locator(".settings-result").first()).toContainText(
        "Auto",
      );
      await search.press("Enter");
      await expect(choice("auto")).toBeInViewport();
      await expect.poll(() => checks).toBeGreaterThan(0);
      const labels = [];
      const countRead = request => {
        const target = new URL(request.url());
        if (request.method() === "GET" && target.searchParams.get("section") === "labels")
          labels.push(target.pathname);
      };
      page.on("request", countRead);
      await rail.locator('a[href$="?section=labels"]').click();
      await expect(settings.locator('[data-pane="labels"]')).toBeVisible();
      releaseStatus();
      await page.waitForLoadState("networkidle");
      page.off("request", countRead);
      assert.ok(labels.length <= 1, "status lookup must not replay the labels navigation");
    }
    await close();
    await open();
    await expect(newline).toBeChecked();
    await rail
      .getByRole("link", { name: "Meeting notes", exact: true })
      .click();
    await meetingPreferences();
    await page.reload({ waitUntil: "networkidle" });
    await expect(settings).toHaveCount(1);
    await meetingPreferences();
    await rail.getByRole("link", { name: "General", exact: true }).click();
    await expect(rail.locator("[aria-current]")).toHaveText("General");
    const reads = [];
    const onRequest = req => {
      if (req.method() === "GET" && req.url().startsWith(url + "/w/personal/settings")) {
        reads.push(req.url());
      }
    };
    page.on("request", onRequest);
    await rail.getByRole("link", { name: "Sidebar", exact: true }).click();
    await expect(rail.locator("[aria-current]")).toHaveText("Sidebar", {
      timeout: 15000,
    });
    await expect(settings).toHaveCount(1);
    await expect(settings.locator('[data-pane="sidebar"] [data-preset]').first()).toBeVisible();
    for (const panel of ["notifications", "import"]) {
      await rail.locator('a[href$="/' + panel + '"]').click();
      await expect(settings.locator('[data-pane="' + panel + '"] :is(button,input,select)').first()).toBeAttached();
    }
    await rail.getByRole("link", { name: "Preferences", exact: true }).click();
    page.off("request", onRequest);
    assert.deepEqual(reads, [], "device settings should switch in place");
    await expect(newline).toBeChecked({ timeout: 15000 });
    await expect(settings).toHaveCount(1);
    await close();

    const lines = page.locator(
      '[data-editor-page="' + discussionId + '"] .ProseMirror p',
    );
    await lines.first().dblclick({ position: { x: 19, y: 12 } });
    await page.keyboard.press(
      process.platform === "darwin" ? "Meta+Shift+m" : "Control+Shift+m",
    );
    const comment = page.locator(".floating-comment textarea");
    await comment.fill("First line");
    await comment.press("Enter");
    await expect(comment).toHaveValue("First line\n");
    await page.keyboard.insertText("Second line");
    await comment.press(
      process.platform === "darwin" ? "Meta+Enter" : "Control+Enter",
    );
    await expect(comment).toHaveCount(0, { timeout: 15000 });
    await page.locator(".margin-comment").click();
    const posted = page.locator(".floating-comment .disc-body, .disc-open .disc-body");
    await expect(posted).toHaveText("First line\nSecond line");
    await page.keyboard.press("Escape");
    await expect(posted).toHaveCount(0);
    await page.getByTestId("chat-fab").click();
    const chat = page.locator("aside#assistant-panel textarea.assistant-input");
    await chat.fill("Keep this draft");
    await chat.press("Enter");
    await expect(chat).toHaveValue("Keep this draft\n");
    await chat.fill("");
    assert.equal(attempts, 0);
    assert.deepEqual(errors, [], errors.join(" / "));
    return {
      geometry,
      openMs: times,
      modelRequests: attempts,
      checks: [
        "search",
        "focus",
        "backdrop",
        "scroll isolation",
        "narrow keyboard",
        "defaults",
        "navigation",
        "reload",
        "comment",
        "chat",
      ],
    };
  } finally {
    releaseStatus();
    await context.close();
  }
}
