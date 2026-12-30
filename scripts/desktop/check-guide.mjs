import { strict as assert } from "node:assert";
import { expect } from "@playwright/test";

// For benchmark.mjs --guide only. The runner creates a new empty PGlite
// database, no credentials and no other workspaces. All writes are disposable.
export async function checkGuide(browser, url) {
  const errors = [];
  const syncActions = [];
  const desktop = ["darwin", "win32"].includes(process.platform);
  const fixture = /^OneDrive-Fixture(?: · [a-f0-9]{12})?$/;
  let modelCalls = 0;
  const context = await browser.newContext({
    viewport: { width: 1240, height: 780 },
    locale: "zh-CN",
    reducedMotion: "no-preference",
  });
  await context.route("**/*", (route) => {
    const target = new URL(route.request().url());
    if (target.origin === url && target.pathname === "/api/desktop/onedrive") {
      const { action, mount } = route.request().postDataJSON();
      syncActions.push(action);
      if (action === "connect" && !fixture.test(mount)) return route.abort();
    }
    if (target.pathname === "/api/chat/stream") {
      modelCalls++;
      return route.abort();
    }
    return target.origin === url ? route.continue() : route.abort();
  });
  await context.addInitScript(() => {
    window.guideMotion = [];
    document.addEventListener("animationstart", (e) => {
      if (e.target.closest("[data-local-guide]") && window.guideMotion.length < 120)
        window.guideMotion.push(e.animationName);
    });
  });
  const page = await context.newPage();
  // A same-document navigation updates the URL before the new view and
  // stylesheet have arrived. A forced reload at that point cancels WebKit's
  // active requests. Check the destination and wait for network quiescence.
  const pending = new Set();
  let lastRequest = 0;
  function settled(request) {
    pending.delete(request);
    lastRequest = performance.now();
  }
  page.on("request", (request) => pending.add(request));
  page.on("requestfinished", settled);
  page.on("requestfailed", settled);
  const ready = async () => {
    await expect
      .poll(() => pending.size === 0 && performance.now() - lastRequest >= 500, {
        timeout: 15000,
        intervals: [100, 150, 250],
      })
      .toBe(true);
  };
  page.on("pageerror", (e) => errors.push(e.name));
  page.on("console", (event) => {
    if (event.text().includes("Encountered two children with the same key")) errors.push("duplicate key");
  });
  const sheet = page.locator("[data-local-guide]");
  const primary = sheet.locator(".guide-primary");
  const step = async (value) => {
    await expect(sheet).toHaveCount(1);
    await expect(sheet).toHaveAttribute("data-local-guide", value);
    await expect(sheet).toBeVisible();
  };
  const replay = async () => {
    await page.locator("#sidebar-help").click();
    await page.getByRole("menuitem", { name: /^(新手引导|Setup and tour)$/ }).click();
    await step("profile");
  };
  const advance = async (name) => {
    await primary.click();
    await step(name);
  };
  const visit = async () => {
    await ready();
    await page.goto(url, { waitUntil: "networkidle" });
    await expect(page.locator("#sidebar-help")).toBeVisible();
  };
  const choose = async (value) => {
    await replay();
    for (const next of ["editor", "assistant", "start"]) await advance(next);
    await sheet
      .locator(".guide-choices label")
      .filter({ has: page.locator('input[value="' + value + '"]') })
      .click();
    if (value === "onedrive") {
      await expect(sheet.locator(".guide-drive")).toContainText("recovery code");
      await expect(primary).toHaveText("Open sync settings");
      await expect(primary).toBeInViewport();
    }
    await primary.click();
    await expect(sheet).toHaveCount(0);
  };
  try {
    await visit();
    await step("profile");
    await expect(sheet.getByRole("heading")).toHaveText("欢迎使用 Jarvis");
    if (desktop) await expect(sheet).toContainText("OneDrive");
    await expect.poll(() => page.evaluate(() => window.guideMotion.includes("guide-steam"))).toBe(true);
    await sheet.locator("input[name=name]").fill("  ");
    await primary.click();
    await expect(sheet.getByRole("alert")).toBeVisible();
    await sheet.locator("input[name=name]").fill("Robin");
    await sheet.locator("input[name=workspace]").fill("Study notes");
    await sheet.locator("select").selectOption("en");
    await sheet.getByRole("button", { name: "Dark", exact: true }).click();
    await expect(sheet.locator(".guide-portrait")).toHaveAttribute("data-ink", "dark");
    await advance("editor");
    await expect(page.locator("html")).toHaveClass(/dark/);
    await ready();
    await page.reload({ waitUntil: "networkidle" });
    await step("editor");
    await expect(sheet.getByRole("heading", { level: 2 })).toHaveText("Start with a block");
    await expect(page.locator("#sidebar-switcher")).toContainText("Study notes");
    await expect(page.locator(".sidebar-view")).toContainText("Getting started");
    const input = sheet.getByRole("combobox");
    await input.fill("/");
    await input.press("Escape");
    await step("editor");
    await expect(sheet.getByRole("listbox")).toHaveCount(0);
    await input.fill("/");
    await input.press("ArrowDown");
    await input.press("Enter");
    await expect(input).toHaveValue("Key concepts");
    await sheet.getByRole("button", { name: "Reset" }).click();
    await sheet.locator(".guide-slash").click();
    await sheet.getByRole("option", { name: "To-do list" }).click();
    await sheet.getByRole("checkbox").check();

    const handles = sheet.locator(".guide-grip");
    const a = await handles.first().boundingBox();
    const b = await handles.last().boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(sheet.locator(".guide-block[data-grabbed]")).toHaveCount(0);
    await expect.poll(async () => (await handles.last().boundingBox()).y).toBeLessThan(b.y - 20);
    await handles.last().press("ArrowDown");
    await expect(sheet.locator(".guide-blocks")).not.toHaveAttribute("data-reverse", "true");
    await advance("assistant");
    await expect(sheet.getByText("@jarvis", { exact: true })).toBeVisible();
    const before = await sheet.locator(".guide-passage").innerText();
    await sheet.getByRole("button", { name: "Try rewrite" }).click();
    await expect(sheet.locator(".guide-comment [data-jarvis]")).toHaveAttribute("data-jarvis", "done");
    assert.notEqual(await sheet.locator(".guide-passage").innerText(), before);
    await sheet.getByRole("button", { name: "Undo" }).click();
    await expect(sheet.locator(".guide-passage")).toHaveText(before);
    await advance("start");
    await advance("tour");

    const anchors = [];
    for (let i = 0; i < 9; ++i) {
      const callout = sheet.locator(".guide-callout");
      await expect(callout).toHaveAttribute("data-anchor", /.+/);
      const anchor = await callout.getAttribute("data-anchor");
      anchors.push(anchor);
      await expect(page.locator(anchor).first()).toBeVisible();
      await expect(sheet.locator(".guide-spot")).toHaveCSS("clip-path", /path/);
      if (i === 2) await page.setViewportSize({ width: 940, height: 620 });
      await expect(callout).toBeInViewport({ ratio: 0.99 });
      const last = (await primary.innerText()) === "Done";
      await primary.click();
      if (last) break;
    }
    assert.ok(anchors.includes("#sidebar-new") && anchors.includes(".sidebar-search"));
    assert.ok(anchors.some((name) => name.includes("chat-fab")) && anchors.includes("#sidebar-help"));
    await expect(sheet).toHaveCount(0);
    await visit();
    await expect(sheet).toHaveCount(0);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await replay();
    await expect(sheet.locator("[name=name]")).toHaveValue("Robin");
    await expect(sheet.locator(".guide-steam").first()).toHaveCSS("animation-name", "none");
    await sheet.locator("[name=name]").fill("Not saved");
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(page.locator("#sidebar-help")).toBeFocused();
    await replay();
    await expect(sheet.locator("[name=name]")).toHaveValue("Robin");
    await sheet.getByRole("button", { name: "Skip tour" }).click();
    await expect(sheet).toHaveCount(0);
    await visit();
    await expect(sheet).toHaveCount(0);
    if (desktop) {
      await choose("onedrive");
      await expect(page).toHaveURL(/\/settings\?section=onedrive$/);
      const panel = page.locator('[data-pane="onedrive"]');
      await expect(panel.getByRole("combobox")).toHaveValue(fixture);
      assert.ok(syncActions.every(action => ["status", "accounts"].includes(action)));
      await panel.getByRole("button", { name: "Set up sync" }).click();
      const enable = panel.getByRole("button", { name: "Enable sync" });
      await expect(enable).toBeDisabled();
      await panel.getByRole("checkbox").check();
      await enable.click();
      await expect(panel.getByText("Saved to OneDrive folder", { exact: true })).toBeVisible({timeout: 15000});
      await ready();
      await page.reload({ waitUntil: "networkidle" });
      await expect(panel.getByText("Saved to OneDrive folder", { exact: true })).toBeVisible();
      await panel.getByRole("button", { name: "Disconnect", exact: true }).click();
      await panel.getByRole("button", { name: "Confirm disconnect" }).click();
      await expect(panel.getByRole("button", { name: "Set up sync" })).toBeVisible();
      await visit();
    } else {
      await replay();
      for (const next of ["editor", "assistant", "start"]) await advance(next);
      await expect(sheet.locator('input[value="onedrive"]')).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0);
    }
    await choose("import");
    await expect(page).toHaveURL(/\/settings\/import$/);
    await expect(page.locator(".imports-page")).toBeVisible();
    await visit();
    await choose("meetings");
    await expect(page).toHaveURL(/\/meetings$/);
    await expect(page.locator(".meeting-center")).toBeVisible();
    await visit();
    await choose("page");
    await expect(page).toHaveURL(/\/w\/personal\/[a-z0-9]{18,}$/);
    await expect(page.locator(".ProseMirror").first()).toBeVisible();
    await ready();
    assert.equal(modelCalls, 0);
    assert.deepEqual(errors, []);
    return {
      firstLaunch: true,
      resume: true,
      replay: true,
      locale: true,
      theme: true,
      practice: true,
      drag: true,
      undo: true,
      tourStops: anchors.length,
      reducedMotion: true,
      destinations: [...(desktop ? ["onedrive"] : []), "import", "meetings", "page"],
      modelCalls,
    };
  } finally {
    await context.close();
  }
}
