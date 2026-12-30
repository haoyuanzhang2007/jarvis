import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { mockSpeech } from "./check-composer.mjs";

// Start on delivery of the actual input, excluding Playwright's actionability
// polling. Finish after a rendering opportunity with a real editor or control.
function arm({ event, target }) {
  window.__inputFrame = 0;
  window.addEventListener(event, () => {
    const start = performance.now();
    const observer = new MutationObserver(() => {
      const node = document.querySelector(target);
      if (!node) return;
      observer.disconnect();
      requestAnimationFrame(() => setTimeout(() => {
        if (node.isConnected && node.getClientRects().length) {
          window.__inputFrame = performance.now() - start;
        }
      }, 0));
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true,
      attributeFilter: ["data-editor-page", "contenteditable", "data-pane"] });
  }, { capture: true, once: true });
}

export async function checkNavigation(browser, url, rounds, summary) {
  const samples = {};
  const context = await browser.newContext({ locale: "en-US", viewport: { width: 1512, height: 872 }, deviceScaleFactor: 2 });
  await context.addInitScript(mockSpeech);
  await context.addInitScript(() => {
    localStorage.setItem("notion:recent-pages:wsbenchmark0001",
      JSON.stringify([{ pageId: "note1", visitedAt: Date.now() }]));
  });
  const page = await context.newPage();
  const errors = [];
  let stage = "launch";
  page.on("pageerror", error => {
    // The benchmark reporter keeps the first line of an assertion. Include
    // the operation and exception there, without dumping page data or URLs.
    errors.push(stage + " (" + error.name + ")");
  });
  const home = "/w/personal";
  const editor = ' .ProseMirror[contenteditable="true"]';
  const time = async (key, event, target, action) => {
    stage = key;
    await page.evaluate(arm, { event, target });
    await action();
    await expect.poll(() => page.evaluate(() => window.__inputFrame), { timeout: 12000 }).toBeGreaterThan(0);
    (samples[key] ??= []).push(await page.evaluate(() => window.__inputFrame));
    await page.waitForTimeout(240);
  };
  function visit(name, id, selector = ".workspace-sidebar a") {
    const link = page.locator(selector + '[href="' + home + '/' + id + '"]').first();
    return time(name, "click", 'main [data-editor-page="' + id + '"]' + editor, () => link.click());
  }
  try {
    let created;
    for (let round = 0; round < rounds; round++) {
      // Keep shell startup, an ordinary webview reload and returning to Home
      // in the live window separate. Always start a launch from a different
      // document, otherwise only the hash would change on a same-URL visit.
      for (const [name, selector] of [["homeCard50", "main a.home-page-card"], ["sidebar50", ".workspace-sidebar a"]]) {
        stage = name + "Launch";
        await page.goto(url + home + "#jarvis-launch", { waitUntil: "domcontentloaded" });
        const launch = page.locator("#jarvis-launch");
        await expect(launch).toHaveAttribute("data-step", "6", { timeout: 10000 });
        await expect(launch).toBeHidden();
        await visit(name + "AfterLaunch", "note1", selector);
        await page.locator("#sidebar-tab-home").click();
        await expect(page.locator("main .home-page")).toBeVisible();
        await page.waitForTimeout(160);
        await visit(name + "Repeat", "note1", selector);
      }
      stage = "homeReload";
      await page.goto(url + home, { waitUntil: "networkidle" });
      await visit("homeCard50", "note1", "main a.home-page-card");
      stage = "sidebarReload";
      await page.goto(url + home, { waitUntil: "networkidle" });
      await visit("sidebar50", "note1");
      await visit("short", "fieldstart");
      await visit("document50", "note1");
      await visit("document850", "fieldlong");
      await visit("shortReturn", "fieldstart");
      await time("newPage", "keydown", 'main [data-editor-page]:not([data-editor-page="fieldstart"])' + editor,
        () => page.keyboard.press("Meta+n"));
      created = page.url().split("?")[0];
      await time("settings", "latent:shell:settings", '.settings-content[data-pane="preferences"] [data-setting="theme"]',
        () => page.evaluate(() => window.dispatchEvent(new CustomEvent("latent:shell:settings"))));
      const links = page.locator(".settings-rail");
      for (const pane of ["sidebar", "notifications", "import"]) {
        await time(pane, "click", '.settings-content[data-pane="' + pane + '"] :is(button,input,select)',
          () => links.locator('a[href$="/' + pane + '"]').first().click());
      }
      await page.keyboard.press("Escape");
      await expect(page.locator(".settings-window")).toHaveCount(0);
    }
    // Switch before the save debounce expires and verify the actual server
    // HTML, independently of this browser's local draft recovery.
    stage = "saveBeforeSwitch";
    await expect(page).toHaveURL(created);
    const current = page.locator("main [data-editor-page]" + editor);
    await expect(current).toBeVisible();
    await current.click();
    const saved = page.waitForResponse(response =>
      response.request().method() === "POST" && response.url() === url + "/api/desktop/document" &&
      response.request().headers()["x-latent-page"] === created.split("/").at(-1) &&
      response.request().postData()?.includes("Before switching pages") && response.ok());
    await page.keyboard.insertText("Before switching pages. Field notebook 2");
    await page.locator('.workspace-sidebar a[href="/w/personal/fieldstart"]').first().click();
    await expect(page.locator('main [data-editor-page="fieldstart"]' + editor)).toBeVisible();
    const receipt = await (await saved).json();
    assert.equal(receipt.ok, true);
    assert.ok(Number.isFinite(Date.parse(receipt.updatedAt)));
    await expect.poll(async () => {
      const result = await page.request.get(created);
      const html = await result.text();
      await result.dispose();
      return html.includes("Before switching pages");
    }, { timeout: 8000 }).toBe(true);

    // A slow link graph must never hold up a document or its save. Go
    // back to the target after leaving to exercise real mention results.
    stage = "delayedReferences";
    await checkDelayedReferences(page, home, editor, created.split("/").at(-1));

    // Keep the gallery read pending while opening a recent page. It must
    // never queue ahead of navigation, trigger a POST, or force a reload.
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    stage = "pendingTemplates";
    const gallery = page.waitForRequest("**/api/desktop/templates");
    await page.route("**/api/desktop/templates", async route => {
      await pending;
      await route.abort().catch(() => {});
    });
    try {
      await page.goto(url + home, { waitUntil: "domcontentloaded" });
      assert.equal((await gallery).method(), "GET");
      const card = page.locator('main a.home-page-card[href="' + home + '/note1"]').first();
      await expect(card).toBeVisible();
      const loads = [];
      page.on("request", request => {
        const path = new URL(request.url()).pathname;
        if (path === home + "/note1" || (path === home && request.method() === "POST")) {
          loads.push([request.method(), request.isNavigationRequest()]);
        }
      });
      await card.click();
      await expect(page.locator('main [data-editor-page="note1"]' + editor)).toBeVisible();
      assert.deepEqual(loads, [["GET", false]]);
    } finally {
      release();
    }
    // The selected Home sidebar tab used to open its customization menu.
    // Exercise the actual button, keeping the active document tab alive.
    stage = "homeTabs";
    const house = page.locator("#sidebar-tab-home");
    const strip = page.locator('[data-testid="workspace-tabs"]');
    const savedTab = strip.locator('button[data-page-id="note1"]').first();
    await expect(savedTab).toBeVisible();
    const count = await strip.locator("[data-tab-id]").count();
    await time("returnHome", "click", "main .home-page .home-content", () => house.click());
    await expect(page).toHaveURL(url + home);
    await expect(savedTab).toBeVisible();
    await house.click();
    await expect(strip.locator("[data-tab-id]")).toHaveCount(count);
    await expect(page.getByRole("menu")).toHaveCount(0);
    stage = "restoreDocumentTab";
    await savedTab.click();
    await expect(page.locator('main [data-editor-page="note1"]' + editor)).toBeVisible();
    stage = "homeMenu";
    await house.click({ button: "right" });
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    stage = "chatToHome";
    await page.locator("#sidebar-tab-chat").click();
    await expect(house).toHaveAttribute("aria-selected", "false");
    await house.click();
    await expect(house).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("main .home-page")).toBeVisible();
    await expect(strip.locator("[data-tab-id]")).toHaveCount(count);
    assert.deepEqual(errors, [], "Browser errors during navigation: " + errors.join(", "));
    return Object.fromEntries(Object.entries(samples).map(([name, values]) => [name, summary(values)]));
  } finally {
    await context.close();
  }
}

async function checkDelayedReferences(page, home, editor, sourceId) {
  const path = "/api/desktop/references";
  const note = page.locator('main [data-editor-page="note1"]' + editor);
  const open = id => page.locator('.workspace-sidebar a[href="' + home + '/' + id + '"]').first().click();
  const target = req => new URL(req.url()).pathname === path && req.headers()["x-latent-page"] === "note1";
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const hold = async route => {
    if (!target(route.request())) return route.continue();
    await pending;
    await route.abort().catch(() => {});
  };
  await page.route("**" + path, hold);
  try {
    const request = page.waitForRequest(target);
    await open("note1");
    await expect(note).toBeVisible();
    assert.equal((await request).method(), "GET");
    // Restoring a page from the back/forward cache should restart an
    // interrupted lookup even though React never remounted the document.
    const resumed = page.waitForRequest(target);
    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    assert.equal((await resumed).method(), "GET");
    const save = page.waitForResponse(response => response.url().endsWith("/api/desktop/document") &&
      response.request().method() === "POST" && response.request().headers()["x-latent-page"] === "note1" &&
      response.request().postData()?.includes("Editing with pending references"));
    await note.locator("p").first().click();
    await page.keyboard.insertText("Editing with pending references");
    await open("fieldstart");
    await expect(page.locator('main [data-editor-page="fieldstart"]' + editor)).toBeVisible();
    assert.equal((await (await save).json()).ok, true);
  } finally {
    release();
    await page.unroute("**" + path, hold);
  }
  const loadReferences = async () => {
    const references = page.waitForResponse(response => target(response.request()) && response.ok());
    await open("note1");
    await expect(note).toContainText("Editing with pending references");
    const data = await (await references).json();
    assert.deepEqual(data.unlinked, []);
    return data.linked;
  };
  // A plain-text title alone must never create a reference (J-051).
  assert.equal((await loadReferences()).some(item => item.id === sourceId), false);
  await page.goto(new URL(home + "/" + sourceId, page.url()).href, { waitUntil: "domcontentloaded" });
  const source = page.locator('main [data-editor-page="' + sourceId + '"]' + editor);
  await expect(source).toContainText("Before switching pages. Field notebook 2");
  await source.locator("p").first().click();
  await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowRight" : "End");
  await page.keyboard.insertText(" [[Field notebook 2");
  const entry = page.locator('.mention-palette [data-entry="page"]').filter({ hasText: /Field notebook 2(?!\d)/ });
  await expect(entry).toHaveCount(1);
  const linked = page.waitForResponse(response => response.url().endsWith("/api/desktop/document") &&
    response.request().method() === "POST" && response.request().headers()["x-latent-page"] === sourceId &&
    response.request().postData()?.includes('"note1"'));
  await entry.click();
  assert.equal((await (await linked).json()).ok, true);
  assert.equal((await loadReferences()).filter(item => item.id === sourceId).length, 1);
  const trigger = page.locator("main .document-backlinks");
  await expect(trigger).toBeAttached();
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator('.reference-popover a[href$="/' + sourceId + '"]')).toBeVisible();
  await page.keyboard.press("Escape");
}
