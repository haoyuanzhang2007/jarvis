// Only runs in the disposable benchmark workspace. No AI requests.
import assert from "node:assert/strict";
import { expect } from "@playwright/test";

async function settle(page) {
  // Flush layout and ResizeObserver, then wait for the moving surfaces only.
  // Descendant skeletons and the editor caret can animate indefinitely.
  await page.evaluate(async () => {
    const frame = () => new Promise(requestAnimationFrame);
    await frame();
    await frame();
    const surfaces = document.querySelectorAll(
      ".workspace-sidebar,.assistant-dock,.assistant-clip,.document-activity-card,.discussion-pane",
    );
    const animations = [...surfaces].flatMap((el) => el.getAnimations());
    await Promise.allSettled(animations.map((a) => a.finished));
    await frame();
    await frame();
  });
}

async function readingLine(page) {
  await settle(page);
  return page.locator(".workspace-main").evaluate((main) => {
    const rect = main.getBoundingClientRect();
    const y = rect.top + Math.min(160, rect.height / 4);
    const blocks = main.querySelector(".document-column .ProseMirror").children;
    const index = Array.from(blocks).findIndex((p) => p.getBoundingClientRect().bottom >= y);
    return { index, top: Math.round(blocks[index].getBoundingClientRect().top - rect.top) };
  });
}

// Logical rows, inert markers and mounted paragraphs must account for
// the same document even while most text is still in the database.
async function checkReport(root, timeout=15000) {
  const editor=root.locator('[data-editor-page="fieldlong"] .ProseMirror').first();
  await expect(editor).toBeVisible({timeout});
  await expect.poll(() => editor.evaluate(el=>el.editor?.state.doc.childCount),{timeout}).toBe(850);
  await expect(editor.locator(":scope > *")).toHaveCount(850);
  await expect(editor.locator(":scope > p:first-child")).toContainText("Begin here.");
  await expect(editor.locator(":scope > p:last-child")).toContainText("Line 849.");
  return editor;
}

export async function checkActivity(browser, url) {
  const context = await browser.newContext({
    viewport: { width: 1375, height: 844 },
    locale: "en-US",
    reducedMotion: "no-preference",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  let phase = "document";
  // Preserve the failing step in the single-line report, without recording
  // document text, URLs, or server responses.
  page.on("pageerror", error => {
    const name = /^\w*Error$/.test(error.name) ? error.name : "exception";
    errors.push(phase + "/" + name);
  });
  const trigger = page.locator(".document-activity-trigger");
  const card = page.locator(".document-activity-card");
  const pane = page.locator(".discussion-pane[data-insights]");
  const tabs = pane.getByRole("tab");
  const close = async () => {
    await page.keyboard.press("Escape");
    await expect(pane).toHaveCount(0);
    await expect(trigger).toBeVisible();
  };
  try {
    // Cold navigation used to strand WebKit on Home after all chunks arrived.
    // Pointer and keyboard intent may warm code but must not read the document.
    const home = url + "/w/personal";
    const target = home + "/fieldlong";
    let documentReads = 0;
    page.on("request", request => {
      if (request.url().split("?")[0] === target) documentReads++;
    });
    await page.goto(home, { waitUntil: "networkidle" });
    const long = page.locator('.workspace-sidebar a[href="/w/personal/fieldlong"]').first();
    await long.hover();
    await long.focus();
    await page.waitForTimeout(125);
    assert.equal(documentReads, 0, "warming the editor must not fetch page content");
    await long.click();
    await checkReport(page, 10000);
    await expect(page).toHaveURL(target);
    assert.equal(documentReads, 1, "open the long document in one request");

    const response = await page.reload();
    expect(await response.text()).toMatch(/class="document-lead"[^>]*><p>Begin here\./);
    await checkReport(page);
    await expect(page.locator(".document-lead")).toHaveCount(0);
    await checkWarmReturn(page);
    await page.evaluate(() => document.fonts.ready);
    const wheel = await checkDocumentWheel(page);
    const report=await checkReport(page);
    // Locate the measured group first. An offscreen template has no box.
    await report.evaluate(el=>{
      let target=el.children[430];
      while(target?.tagName==="TEMPLATE")target=target.previousElementSibling;
      target.scrollIntoView({block:"center"});
    });
    const landing=report.locator(":scope > p[data-block-id=line_430]");
    await expect(landing).toBeVisible();
    await landing.evaluate(el=>el.scrollIntoView({block:"center"}));
    const start = await readingLine(page);
    assert.ok(start.index > 400 && start.index < 440);

    await trigger.evaluate((button) => {
      const host = button.parentElement;
      const metrics = { slide: [], exits: 0, clipped: 0 };
      button.activityMetrics = metrics;
      button.addEventListener("pointerenter", () => {
        const entered = performance.now();
        const preview = new MutationObserver(() => {
          if (!host.querySelector(".document-activity-card")) return;
          metrics.hover = Math.round(performance.now() - entered);
          preview.disconnect();
        });
        preview.observe(host, { childList: true });
      }, { once: true });
      document.addEventListener("transitionend", (event) => {
        if (event.target.matches(".discussion-pane") && event.propertyName === "transform")
          metrics.slide.push(Math.round(event.elapsedTime * 1000));
      });
      // Rewrapping may move scrollTop by thousands of pixels before a scroll
      // event. Inspect the first actual layout of the outgoing pane too.
      const main = button.closest("main");
      const column = main.querySelector(".document-column");
      new MutationObserver(() => {
        if (!document.querySelector(".discussion-pane[data-slide=leave]")) return;
        const check = new ResizeObserver(() => {
          check.disconnect();
          metrics.exits++;
          const rect = main.getBoundingClientRect();
          const x = rect.left + rect.width / 3;
          const hit = document.elementFromPoint(x, rect.top + 160);
          if (!column.contains(hit)) metrics.clipped++;
        });
        check.observe(column);
      }).observe(main.parentElement, { subtree: true, attributes: true, attributeFilter: ["data-slide"] });
    });
    // Locator.hover() and click() ask WebKit to scroll the target into view.
    // On a sticky bar that can move the reading line after pointerenter and
    // correctly dismiss the pending card. Hit-test the already visible button.
    const activityPoint = async () => {
      const box = await trigger.boundingBox();
      assert.ok(box, "Missing activity button");
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      assert.ok(await trigger.evaluate((el, { x, y }) =>
        el.contains(document.elementFromPoint(x, y)), point), "Activity button is covered");
      return point;
    };
    const enter = await activityPoint();
    const scrollTop = () => trigger.evaluate(el => el.closest("main").scrollTop);
    const originalTop = await scrollTop();
    await page.mouse.move(enter.x, enter.y);
    // A coalesced scroll event at the same offset is not a new gesture.
    // Exercise both the hover delay and the already mounted card.
    const repeatScroll = () => trigger.evaluate(el => el.closest("main").dispatchEvent(new Event("scroll")));
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await repeatScroll();
    await expect(card).toBeVisible();
    await expect(card.locator(".document-activity-row time")).toHaveCount(2);
    await repeatScroll();
    await settle(page);
    await expect(card).toHaveAttribute("aria-hidden", "false");
    assert.equal(await scrollTop(), originalTop, "Activity hover displaced the document");
    const bounds = await card.boundingBox();
    assert.equal(bounds.width, 300);
    assert.equal(bounds.height, 119);
    // Move across the real gap. Locator.hover() scrolls an absolutely
    // positioned descendant of a sticky element back into view in WebKit.
    await page.mouse.move(bounds.x + 150, bounds.y + 60, { steps: 10 });
    await page.waitForTimeout(350);
    await expect(card).toBeVisible();
    await page.mouse.move(610, 181);
    await expect(card).toHaveCount(0);
    assert.deepEqual(await readingLine(page), start, "Previewing activity scrolled the document");

    const checks = [];
    const verify = async (step) => {
      const line = await readingLine(page);
      const shift = Math.abs(line.top - start.top);
      assert.equal(line.index, start.index, step + " changed the reading paragraph");
      assert.ok(shift <= 2, step + " moved the reading line by " + shift + "px");
      checks.push(shift);
    };
    const open = await activityPoint();
    await page.mouse.click(open.x, open.y);
    await expect(pane).toBeVisible();
    await expect(card).toHaveCount(0);
    await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
    await expect(pane.locator(".insight-update").first()).toBeVisible({ timeout: 15000 });
    await expect(pane).not.toHaveAttribute("data-slide", /.+/);
    assert.equal((await pane.boundingBox()).width, 385);
    await verify("Updates");
    await tabs.last().click();
    await expect(pane.locator(".insight-analytics")).toBeVisible();
    await close();
    await verify("Close");
    const metrics = await trigger.evaluate((button) => button.activityMetrics);
    assert.ok(metrics.hover >= 180, "Activity opened without a hover delay");
    assert.deepEqual(metrics.slide, [200, 200]);
    assert.ok(metrics.exits > 0, "No outgoing pane was observed");
    assert.equal(metrics.clipped, 0, "Visible paragraphs were clipped during undock");

    const chat = process.platform === "darwin" ? "Meta+j" : "Control+j";
    const dock = page.locator(".assistant-dock");
    await page.keyboard.press(chat);
    await expect(dock).toHaveAttribute("data-open", "true");
    await verify("Chat");
    await page.keyboard.press(chat);
    await expect(dock).toHaveAttribute("data-open", "false");
    await verify("Close chat");
    await page.setViewportSize({ width: 1132, height: 844 });
    await verify("Narrow");
    await page.getByTestId("sidebar-hide").click();
    await page.mouse.move(620, 320);
    await expect(page.getByTestId("sidebar-show")).toBeVisible();
    await verify("Collapse sidebar");
    await page.getByTestId("sidebar-show").click();
    await page.mouse.move(620, 320);
    await expect(page.getByTestId("sidebar-hide")).toBeVisible();
    await verify("Pin sidebar");
    for (const width of [912, 1364, 1138, 1476, 777, 1375]) {
      await page.setViewportSize({ width, height: 844 });
      await verify("Resize to " + width);
    }

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.keyboard.press("Tab");
    await trigger.focus();
    // The scroll caused by the preceding Tab can arrive after focus. Replay
    // that event at the settled offset, then distinguish a real page scroll.
    await repeatScroll();
    await expect(card).toBeVisible();
    await trigger.evaluate(el => {
      const main = el.closest("main");
      main.scrollTop += main.scrollTop > 80 ? -80 : 80;
    });
    await expect(card).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await trigger.blur();
    await trigger.focus();
    await expect(card).toBeVisible();
    await trigger.press("Enter");
    await expect(tabs.first()).toBeFocused();
    await tabs.first().press("ArrowRight");
    await expect(tabs.last()).toBeFocused();
    await close();
    await expect(trigger).toBeFocused();
    await expect(card).toHaveCount(0);
    assert.deepEqual(await trigger.evaluate((button) => button.activityMetrics.slide), [200, 200]);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    phase = "blocks";
    const blocks = await checkLongBlockMotion(page);
    phase = "timeline";
    await checkTimelineResize(page, url);
    phase = "board";
    const board = await checkBoardScroll(page);
    phase = "collections";
    const collections = await checkCollectionWindows(page);
    phase = "editor";
    await checkEditorMotion(page, url);
    phase = "chart";
    await checkWarmChart(page);
    phase = "new document";
    await checkNewDocument(page, home);
    phase = "column divider";
    await checkColumnDivider(page, home);
    assert.deepEqual(errors, [], "Unexpected page errors in " + errors.join(", "));
    return { ...metrics, wheel, blocks, board, collections, checks: checks.length, paragraphIndex: start.index, maxDriftPx: Math.max(...checks) };
  } finally {
    await context.close();
  }
}

// Body separators must resize the same view as the header and must not
// turn the final click into a row peek, even after cancelling a drag.
async function checkColumnDivider(page, home) {
  const url = home + "/fielddb?v=fieldtable";
  await page.goto(url, { waitUntil: "networkidle" });
  const table = page.locator("table.db-grid").first();
  const widths = () => table.evaluate(t => Array.from(t.querySelectorAll("col"), c => c.style.width));
  const cell = table.locator("tbody tr[data-db-row] td[data-db-resize='1']").first();
  await expect(cell).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-latent-runtime", "desktop");
  // Hold the real Next action until after the keyboard shortcut. The
  // table may have been idle before the drag, so networkidle isn't a save.
  const released = Promise.withResolvers();
  const writes = [];
  const timeline = [];
  const complete = req => {
    if (writes.includes(req)) timeline.push("complete");
  };
  const response = res => {
    if (writes.includes(res.request())) timeline.push(res.status());
  };
  const navigation = req => {
    if (req.isNavigationRequest() && req.frame() === page.mainFrame()) timeline.push("reload");
  };
  page.on("response", response);
  page.on("requestfinished", complete);
  page.on("request", navigation);
  const delayWidth = async route => {
    const req = route.request();
    if (req.method() === "POST" && req.postData()?.includes("columnLayout")) {
      writes.push(req);
      await released.promise;
    }
    await route.continue();
  };
  const view = home + "/fielddb*";
  await page.route(view, delayWidth);
  const before = await widths();
  const after = before.slice();
  after[1] = (parseFloat(before[1]) + 23) + "px";
  after[2] = (parseFloat(before[2]) - 23) + "px";
  for (const cancel of [true, false]) {
    const rect = await cell.boundingBox();
    const x = rect.x + rect.width - 2;
    const y = rect.y + 11;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 23, y, { steps: 5 });
    await expect.poll(widths).toEqual(after);
    if (cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect.poll(widths).toEqual(cancel ? before : after);
    await expect(page.locator("tr[data-previewed=true]")).toHaveCount(0);
    await expect(page).toHaveURL(url);
    if (cancel) assert.equal(writes.length, 0);
  }
  await expect.poll(() => writes.length).toBe(1);
  async function refreshDuringSave() {
    try {
      await page.keyboard.press(process.platform === "darwin" ? "Meta+r" : "Control+r");
      await settle(page);
    } finally {
      timeline.push("release");
      released.resolve();
    }
  }
  await Promise.all([page.waitForEvent("domcontentloaded"), refreshDuringSave()]);
  await page.unroute(view, delayWidth);
  page.off("response", response);
  page.off("requestfinished", complete);
  page.off("request", navigation);
  assert.equal(writes.length, 1);
  // The layout acknowledgement is small and complete before navigation.
  // Waiting only for headers used to discard the pending workspace stream.
  assert.deepEqual(timeline, ["release", 200, "complete", "reload"]);
  await expect(cell).toBeVisible();
  await expect.poll(widths).toEqual(after);
  await page.locator('.db-tab[data-flip-id="fieldboard"] button').first().click();
  await expect(page.locator(".db-board").first()).toBeVisible();
  await page.locator('.db-tab[data-flip-id="fieldtable"] button').first().click();
  await expect(cell).toBeVisible();
  await expect.poll(widths).toEqual(after);
  const row = table.locator("tbody tr[data-db-row]").first();
  await row.hover();
  await row.locator(".db-open-row").first().click();
  await expect(row).toHaveAttribute("data-previewed", "true");
}

// Keep a held shortcut to one mutation and a single document read. Opening
// the editor alone is insufficient: the first typed text must survive reload.
async function checkNewDocument(page, home) {
  const initial = home + "/fieldstart";
  await page.goto(initial, { waitUntil: "networkidle" });
  await expect(page.locator('[data-editor-page="fieldstart"] .ProseMirror')).toBeVisible();
  const requests = [];
  const record = (req) => {
    if (req.url().startsWith(home + "/")) requests.push([req.method(), req.url().split("?")[0]]);
  };
  page.on("request", record);
  const modifier = process.platform === "darwin" ? "Meta" : "Control";
  await page.keyboard.down(modifier);
  await page.keyboard.down("n");
  await page.keyboard.down("n");
  await page.keyboard.up("n");
  await page.keyboard.up(modifier);
  const blank = page.locator('main [data-editor-page]:not([data-editor-page="fieldstart"]) .ProseMirror[contenteditable="true"]');
  await expect(blank).toBeVisible();
  await page.waitForLoadState("networkidle");
  await settle(page);
  page.off("request", record);
  const created = page.url().split("?")[0];
  assert.notEqual(created, initial);
  assert.deepEqual(requests, [["POST", initial], ["GET", created]]);
  const saved = page.waitForResponse((res) =>
    res.request().method() === "POST" && res.url() === new URL("/api/desktop/document", created).href &&
    res.request().headers()["x-latent-page"] === created.split("/").at(-1) &&
    res.request().postData()?.includes("First edit") && res.ok()
  );
  await blank.click();
  await page.keyboard.type("First edit");
  const receipt = await (await saved).json();
  assert.equal(receipt.ok, true);
  assert.ok(Number.isFinite(Date.parse(receipt.updatedAt)));
  await expect(page.getByTestId("page-title-bar")).toHaveAttribute("data-page-updated", receipt.updatedAt);
  await page.waitForLoadState("networkidle");
  await page.reload();
  await expect(blank).toContainText("First edit");
}

// Use real wheel input in the long document. Count work, not absolute
// frame times, so this regression check also runs on a busy build host.
async function checkDocumentWheel(page) {
  const main = page.locator("main.workspace-main");
  const viewport = await main.boundingBox();
  await page.mouse.move(viewport.x + viewport.width / 2, viewport.y + viewport.height / 2);
  await main.evaluate((el) => {
    el.scrollTop = 0;
    const box = el.getBoundingClientRect();
    const line = box.top + Math.min(160, box.height / 4);
    const original = document.elementFromPoint;
    const counts = { events: 0, samples: 0 };
    document.elementFromPoint = function (x, y) {
      if (Math.abs(y - line) < 1) counts.samples++;
      return original.call(this, x, y);
    };
    const moved = () => { counts.events++; };
    el.addEventListener("scroll", moved, { passive: true });
    el.finishWheelCheck = () => {
      document.elementFromPoint = original;
      el.removeEventListener("scroll", moved);
      delete el.finishWheelCheck;
      return counts;
    };
  });
  const offset = () => main.evaluate(el => el.scrollTop);
  // A single current-page button stays in the same place as the large
  // heading leaves the viewport. Only the bar's bottom border changes.
  const currentPage = main.locator(".document-bar nav [aria-current=page]");
  const titleMetrics = () => currentPage.evaluate(button => {
    const node = button.querySelector(".truncate");
    const { x, y, width, height } = node.getBoundingClientRect();
    const { fontSize, fontWeight, letterSpacing } = getComputedStyle(node);
    return { x, y, width, height, fontSize, fontWeight, letterSpacing };
  });
  let result;
  try {
    await expect(currentPage).toBeVisible();
    const top = await titleMetrics();
    for (let i = 0; i < 24; i++) await page.mouse.wheel(0, 90);
    await expect.poll(offset).toBeGreaterThan(1000);
    for (let i = 0; i < 14; i++) await page.mouse.wheel(0, -90);
    await expect.poll(offset).toBeLessThan(1400);
    await settle(page);
    await expect(currentPage).toBeVisible();
    assert.deepEqual(await titleMetrics(), top, "Scrolling changed the page path");
  } finally {
    result = await main.evaluate(el => el.finishWheelCheck());
  }
  assert.ok(result.events > 0);
  assert.ok(result.samples <= Math.max(3, result.events / 3),
    "The editor should not hit-test for a future resize on every scroll frame");
  return result;
}

// The first route has a streaming fallback on hard loads. Reintroducing
// that fallback on return briefly replaces both documents with a skeleton
// and can add a full Suspense reveal delay. Check actual DOM changes rather
// than a latency cutoff, which would depend on test-machine speed.
async function checkWarmReturn(page) {
  const main = page.locator("main.workspace-main");
  await main.evaluate((el) => {
    const state = el.warmReturn = { skeletons: 0 };
    state.watch = new MutationObserver(() => {
      if (el.querySelector(':scope > [aria-busy="true"] .notion-skeleton')) state.skeletons++;
    });
    state.watch.observe(el, { childList: true });
  });
  for (let round = 0; round < 2; round++) {
    await page.getByRole("link", { name: "Welcome", exact: true }).click();
    await expect(main.locator('[data-editor-page="fieldstart"] .ProseMirror')).toBeVisible();
    await page.getByRole("link", { name: "Long report", exact: true }).click();
    await checkReport(main);
  }
  const fallbacks = await main.evaluate((el) => {
    el.warmReturn.watch.disconnect();
    return el.warmReturn.skeletons;
  });
  assert.equal(fallbacks, 0, "returning to a warm document must not flash a first-load skeleton");
}

async function checkWarmChart(page) {
  const open = page.getByRole("link", { name: "Motion lab", exact: true });
  const selector = '[data-editor-page="fieldchart"] .visual-output[data-kind="openui"]';
  const chart = page.locator(selector);
  const slider = chart.locator("input[type=range]").first();
  await open.click();
  await expect(slider).toBeVisible();
  for (const reducedMotion of ["no-preference", "reduce"]) {
    await page.emulateMedia({ reducedMotion });
    await page.getByRole("link", { name: "Welcome", exact: true }).click();
    await expect(page.locator('[data-editor-page="fieldstart"] .ProseMirror')).toBeVisible();
    await expect(chart).toHaveCount(0);
    await page.evaluate(selector => {
      window.firstChartFrame = null;
      const observer = new MutationObserver(() => {
        const panel = document.querySelector(selector);
        if (!panel) return;
        observer.disconnect();
        requestAnimationFrame(() => {
          window.firstChartFrame = {
            placeholder: !!panel.querySelector(".visual-skeleton"),
            ready: !!panel.querySelector("input[type=range]"),
          };
        });
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }, selector);
    await open.click();
    await expect(slider).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.firstChartFrame)).toEqual({
      placeholder: false, ready: true,
    });
  }
}

async function checkLongBlockMotion(page) {
  const doc = page.locator(".document-column .ProseMirror").first();
  await doc.evaluate((el) => {
    el.beforeSplit = el.editor.getText();
    el.editor.commands.focus(6);
    el.children[0].scrollIntoView({ block: "center" });
  });
  await settle(page);
  const press = async (key, count) => {
    await doc.evaluate((el) => {
      el.addEventListener("keydown", () => {
        el.blockMotion = new Promise((resolve) => {
          requestAnimationFrame(async () => {
            await new Promise(requestAnimationFrame);
            const active = el.getAnimations({ subtree: true }).filter(
              (a) => a.effect?.target?.parentElement === el && a.effect.getTiming().iterations === 1,
            );
            const sample = {
              shifts: active.filter(a => a.effect.getKeyframes().some(f => f.transform)).length,
              inserts: active.filter(a => a.id === "latent-block-insert").length,
              removes: active.filter(a => a.id === "latent-block-remove").length,
            };
            await Promise.allSettled(active.map(a => a.finished));
            resolve(sample);
          });
        });
      }, { once: true });
    });
    await page.keyboard.press(key);
    await expect.poll(()=>doc.evaluate(el=>el.editor.state.doc.childCount)).toBe(count);
    await expect(doc.locator(":scope > *")).toHaveCount(count);
    return doc.evaluate(el => el.blockMotion);
  };
  const split = await press("Enter", 851);
  const join = await press("Backspace", 850);
  assert.equal(split.inserts, 1);
  assert.equal(join.removes, 1);
  for (const { shifts } of [split, join]) {
    assert.ok(shifts > 0 && shifts < 48, "Expected motion confined to nearby paragraphs, got " + shifts);
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  try {
    const still = { shifts: 0, inserts: 0, removes: 0 };
    assert.deepEqual(await press("Enter", 851), still);
    assert.deepEqual(await press("Backspace", 850), still);
  } finally {
    await page.emulateMedia({ reducedMotion: "no-preference" });
  }
  assert.ok(await doc.evaluate(el =>
    el.beforeSplit === el.editor.getText() && el.editor.state.selection.from === 6,
  ), "Splitting and rejoining should preserve text and caret");
  return { split, join };
}

async function checkTimelineResize(page, url) {
  await page.goto(url + "/w/personal/fielddb?v=fieldtimeline");
  const start = page.getByTestId("timeline-resize-start-cdesktoprecord0");
  const end = page.getByTestId("timeline-resize-end-cdesktoprecord0");
  const bar = page.locator('.db-time-track[data-flip-id="cdesktoprecord0"] .db-time-bar');
  await expect(end).toBeVisible({ timeout: 15000 });
  await bar.hover();
  const from = await start.getAttribute("aria-valuenow");
  const to = await end.getAttribute("aria-valuenow");
  assert.equal(Number(to) - Number(from), 1440);
  const day = (await bar.boundingBox()).width;
  const grip = await end.boundingBox();
  const x = grip.x + grip.width / 2;
  const y = grip.y + grip.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  try {
    await page.mouse.move(x + 2 * day, y, { steps: 12 });
    await expect.poll(async () => Math.round((await bar.boundingBox()).width / day)).toBe(3);
  } finally {
    await page.mouse.up();
  }
  await expect(start).toHaveAttribute("aria-valuenow", from);
  await expect(end).toHaveAttribute("aria-valuenow", String(Number(to) + 2 * 1440));
  await page.keyboard.press(process.platform === "darwin" ? "Meta+z" : "Control+z");
  await expect(start).toHaveAttribute("aria-valuenow", from);
  await expect(end).toHaveAttribute("aria-valuenow", to);
}

async function checkBoardScroll(page) {
  await page.locator('.db-tab[data-flip-id="fieldboard"] button').first().click();
  // Last is a pinned tab stop, never an excuse to paint the other 999.
  await expect(page.locator('[data-board-row="cdesktoprecord999"]')).toBeAttached({ timeout: 15000 });
  const result = await page.locator("main.workspace-main").evaluate(async main => {
    const board = main.querySelector(".db-board");
    const frame = () => new Promise(requestAnimationFrame);
    await frame();
    await frame();
    const height = main.scrollHeight - main.clientHeight;
    const viewport = main.getBoundingClientRect();
    let peak = 0;
    let gaps = 0;
    let deepest = 0;
    let maxJump = 0;
    const through = end => Array.from({ length: 18 }, (_, i) => Math.round(end * i / 17));
    for (const position of [...through(5800), height, height / 2, 6400, 0, height * 0.4]) {
      main.scrollTop = position;
      const assigned = main.scrollTop;
      await frame();
      maxJump = Math.max(maxJump, Math.abs(assigned - main.scrollTop));
      deepest = Math.max(deepest, main.scrollTop);
      peak = Math.max(peak, board.querySelectorAll("[data-board-row]").length);
      for (const gap of board.querySelectorAll("[data-board-gap]")) {
        const box = gap.getBoundingClientRect();
        if (box.top < viewport.bottom - 1 && box.bottom > viewport.top + 1) gaps++;
      }
    }
    return { deepest, peak, gaps, maxJump };
  });
  assert.ok(result.deepest > 20000, "The board should preserve its full scroll extent");
  assert.ok(result.peak > 0 && result.peak < 150, "Only windowed cards should be mounted");
  assert.equal(result.gaps, 0, "No board spacer should be visible");
  assert.ok(result.maxJump <= 1, "Recycling cards should not move the board after scrolling");
  const visible = page.locator('[data-column="todo"] [data-board-row]');
  const id = await visible.evaluateAll(cards =>
    cards.find(card => {
      const rect = card.getBoundingClientRect();
      return rect.top > 110 && rect.bottom < innerHeight - 80;
    })?.dataset.boardRow);
  assert.ok(id);
  const edit = page.locator('[data-board-row="' + id + '"] .db-board-edit');
  await edit.focus();
  await edit.press("Enter");
  await expect(page.locator(".db-board-fields")).toBeVisible();
  await expect(edit).toHaveAttribute("aria-expanded", "true");
  await page.locator("main.workspace-main").evaluate(main => { main.scrollTop = 0; });
  await expect(page.locator('[data-board-row="cdesktoprecord0"]')).toBeInViewport();
  await expect(page.locator(".db-board-fields")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(edit).toBeFocused();
  return result;
}

async function checkCollectionWindows(page) {
  const main = page.locator("main.workspace-main");
  const mounted = {};
  for (const name of ["list", "gallery"]) {
    await page.locator('.db-tab[data-flip-id="field' + name + '"] button').first().click();
    const view = page.locator(".db-" + name).first();
    await expect(view.locator("[data-row-card=cdesktoprecord999]")).toBeAttached();
    await expect(view.locator("[data-card-gap]").first()).toBeAttached();
    await main.evaluate(el => { el.scrollTop = (el.scrollHeight - el.clientHeight) * 0.45; });
    await expect.poll(() => view.evaluate(el => {
      return [...el.querySelectorAll("[data-row-card]")].some(card => {
        const box = card.getBoundingClientRect();
        return box.top > 108 && box.bottom < innerHeight;
      });
    })).toBe(true);
    mounted[name] = await view.locator("[data-row-card]").count();
    assert.ok(mounted[name] < 160);
    if (name === "gallery") {
      const before = await view.evaluate(el => {
        const first = [...el.querySelectorAll("[data-row-card]")]
          .find(card => card.getBoundingClientRect().bottom > 104);
        return { id: first.dataset.rowCard, y: first.getBoundingClientRect().top };
      });
      const item = view.locator('[data-row-card="' + before.id + '"]');
      for (const width of [829, 1720, 1375]) {
        await page.setViewportSize({ width, height: 844 });
        await settle(page);
        await expect.poll(async () => {
          const pos = await item.evaluateAll(cards => cards[0]?.getBoundingClientRect().top);
          return typeof pos === "number" ? Math.abs(pos - before.y) : Infinity;
        }).toBeLessThanOrEqual(2);
      }
    }
    await main.evaluate(el => { el.scrollTop = 0; });
  }
  return mounted;
}

async function checkEditorMotion(page, url) {
  await page.goto(url + "/w/personal/note0");
  const doc = page.locator(".document-column .ProseMirror").first();
  const toggle = doc.locator(".latent-toggle-chevron");
  const body = doc.getByText("Clear sky");
  const checkbox = doc.getByRole("checkbox");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(body).toBeHidden();
  await expect(checkbox).not.toBeChecked();
  // A class mutation on li used to remount the entire task and cancel
  // the transition. Check the DOM identity and actual end events.
  await doc.evaluate((el) => {
    el.motionBox = el.querySelector("input[type=checkbox]");
    el.ends = [];
    el.addEventListener("transitionend", event => {
      if (event.elapsedTime < 0.001) return;
      if (event.target === el.motionBox && event.propertyName === "opacity" ||
          event.target.matches(".latent-toggle-panel") && event.propertyName === "grid-template-rows" ||
          event.target.closest(".latent-toggle-chevron") && event.propertyName === "transform") {
        el.ends.push([event.propertyName, Math.round(event.elapsedTime * 1000)]);
      }
    });
  });
  for (const reduced of [false, true]) {
    await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
    for (const enabled of [true, false]) {
      await doc.evaluate(el => { el.ends = []; });
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", String(enabled));
      await expect(body).toBeVisible({ visible: enabled });
      await checkbox.click();
      await expect(checkbox).toBeChecked({ checked: enabled });
      await expect.poll(() => checkbox.evaluate(el => getComputedStyle(el, "::after").opacity))
        .toBe(enabled ? "1" : "0");
      const text = doc.getByText("Collect samples", { exact: true });
      await expect(text).toHaveCSS("text-decoration-line", enabled ? "line-through" : "none");
      await settle(page);
      await doc.locator(".latent-toggle-panel").evaluate(async (panel) => {
        await Promise.allSettled(panel.getAnimations().map(animation => animation.finished));
      });
      assert.equal(await doc.evaluate(el => el.motionBox.isConnected), true);
      // Independent clicks can overlap. A faster second click lets the
      // 120 ms tick finish before the 180 ms chevron.
      const ends = await doc.evaluate(el => el.ends);
      ends.sort(([a], [b]) => a.localeCompare(b));
      assert.deepEqual(ends, reduced ? [] : [
        ["grid-template-rows", 180], ["opacity", 120], ["transform", 180],
      ]);
    }
  }
}
