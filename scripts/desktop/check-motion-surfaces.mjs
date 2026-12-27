// Sample the visible frame sequence, including the period after a trigger
// loses its pointer. CSS names and declared durations alone miss hidden
// ancestors, late tooltips, and elements removed before their exit runs.
import assert from "node:assert/strict";
import { expect } from "@playwright/test";

async function startFrames(page, selector) {
  await page.evaluate(query => {
    const probe = { samples: [], start: performance.now() };
    function tick() {
      const node = document.querySelector(query);
      if (node) {
        const style = getComputedStyle(node);
        const alpha = Number(style.opacity);
        const scale = new DOMMatrixReadOnly(style.transform === "none" ? undefined : style.transform).a;
        const visible = style.visibility !== "hidden" && node.getClientRects().length > 0;
        const time = Math.round(performance.now() - probe.start);
        probe.samples.push({
          time, opacity: visible ? Math.round(alpha * 1000) / 1000 : 0,
          scale: Math.round(scale * 1000) / 1000, pointer: style.pointerEvents,
          y: Math.round(node.getBoundingClientRect().top),
        });
      }
      probe.id = requestAnimationFrame(tick);
    }
    window.surfaceProbe = probe;
    tick();
  }, selector);
}

async function stopFrames(page) {
  return page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    const probe = window.surfaceProbe;
    cancelAnimationFrame(probe.id);
    delete window.surfaceProbe;
    return probe.samples;
  });
}

async function finishFrames(page, name, direction, { scales = false, inert = false } = {}) {
  const samples = await stopFrames(page);
  const motion = samples.filter(frame => frame.opacity > 0 && frame.opacity < 1);
  const label = name + " " + direction;
  assert.ok(motion.length >= 2, label + " had fewer than two visible intermediate frames");
  if (direction === "in") {
    assert.ok(motion.at(-1).opacity > motion[0].opacity, label + " should fade in");
    assert.equal(samples.at(-1).opacity, 1, label + " did not settle");
  } else {
    assert.ok(motion.at(-1).opacity < motion[0].opacity, label + " should fade out");
  }
  if (scales) assert.ok(motion.some(frame => frame.scale < 1), label + " did not scale");
  if (inert) assert.ok(motion.every(frame => frame.pointer === "none"), label + " still intercepted clicks");
  return { firstFrame: motion[0].time, lastFrame: motion.at(-1).time, frames: motion.length };
}

export async function checkMotionSurfaces(browser, url) {
  const context = await browser.newContext({
    locale: "en-US", viewport: { width: 1440, height: 880 }, reducedMotion: "no-preference",
  });
  const errors = [];
  const result = {};
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", error => errors.push(error.name));
  await context.route("**/*", route => {
    const target = new URL(route.request().url());
    return target.origin === url && !/^\/api\/(?:ai|codex|agent)\//.test(target.pathname)
      ? route.continue() : route.abort();
  });
  const original = url + "/w/personal/fieldstart";
  const action = page.locator(".document-bar [data-actions-trigger]");
  const tip = page.locator(".page-action-tip");
  const panel = page.locator(".action-popover");
  const row = page.locator('[data-editor-page="fieldstart"] .ProseMirror > p').first();
  const grip = page.locator(".latent-row-chrome").first();
  const menu = page.locator(".block-action-menu");
  const handle = page.locator(".outline-handle");
  const outline = page.locator(".outline-pop");
  const escape = () => page.keyboard.press("Escape");
  const leave = () => page.mouse.move(950, 18);
  const settled = async surface => {
    await expect(surface).toBeVisible();
    await expect(surface).toHaveCSS("opacity", "1");
    await surface.evaluate(el => Promise.allSettled(el.getAnimations().map(a => a.finished)));
  };
  try {
    await page.goto(original, { waitUntil: "networkidle" });
    await expect(row).toBeVisible();
    await leave();
    await expect(outline.locator(".outline-list")).toHaveCount(0);
    await startFrames(page, ".outline-pop");
    await handle.hover();
    await settled(outline);
    result.outline = await finishFrames(page, "page outline", "in", { scales: true });
    await expect(outline.locator(".outline-list button")).toHaveText(["Overview", "Details"]);
    await outline.locator("button").first().hover();
    await startFrames(page, ".outline-pop");
    await leave();
    await expect(outline).toBeHidden();
    result.outlineExit = await finishFrames(page, "page outline", "out", { scales: true, inert: true });
    await expect(outline.locator(".outline-list")).toHaveCount(0);

    await startFrames(page, ".page-action-tip");
    await action.hover();
    await page.waitForTimeout(160);
    await expect(tip).toHaveCount(0);
    await settled(tip);
    await expect(tip).toHaveText("Page settings & actions");
    const rect = await tip.boundingBox();
    assert.ok(rect && rect.x + rect.width <= 1437, "The right edge must stay inside the viewport");
    result.hint = await finishFrames(page, "page hint", "in");
    await startFrames(page, ".page-action-tip");
    await leave();
    await expect(tip).toHaveCount(0);
    result.hintExit = await finishFrames(page, "page hint", "out", { inert: true });

    await startFrames(page, ".action-popover");
    await action.click();
    await settled(panel);
    await expect(panel.locator(".action-search input")).toBeFocused();
    result.actions = await finishFrames(page, "actions", "in", { scales: true });
    await startFrames(page, ".action-popover");
    await escape();
    await expect(panel).toHaveCount(0);
    await expect(action).toBeFocused();
    result.actionsExit = await finishFrames(page, "actions", "out", { scales: true, inert: true });

    await startFrames(page, ".latent-row-chrome");
    await row.hover();
    await settled(grip);
    result.row = await finishFrames(page, "row controls", "in");
    await startFrames(page, ".latent-row-chrome");
    await leave();
    await expect(grip).toHaveCSS("opacity", "0");
    await expect(grip).toBeHidden();
    result.rowExit = await finishFrames(page, "row controls", "out", { inert: true });

    // Approaching either row from the empty margins must move the same
    // clickable handle as hovering its text, without focusing the editor.
    const bounds = await row.boundingBox();
    const second = await row.locator("..").locator(":scope > p").nth(1).boundingBox();
    await page.mouse.move(bounds.x - 116, bounds.y + 12);
    await settled(grip);
    const firstHandle = await grip.boundingBox();
    assert.ok(Math.abs(firstHandle.y - bounds.y) < 8);
    await startFrames(page, ".latent-row-chrome .latent-drag-handle svg");
    await page.mouse.move(second.x + second.width + 90, second.y + 12);
    await expect.poll(async () => {
      const box = await grip.boundingBox();
      return box && Math.abs(box.y - second.y) < 8;
    }).toBe(true);
    await settled(grip.locator(".latent-drag-handle svg"));
    const movement = await stopFrames(page);
    const shifts = new Set(movement.map(frame => frame.y));
    assert.ok(shifts.size >= 4, "Block grip skipped intermediate positions");
    assert.ok(movement.at(-1).y > movement[0].y, "Grip did not follow the new row");
    result.gripPositions = shifts.size;
    await page.mouse.move(bounds.x - 96, bounds.y + 12);
    await expect.poll(async () => {
      const box = await grip.boundingBox();
      return box && Math.abs(box.y - firstHandle.y) < 1;
    }).toBe(true);
    await settled(grip);
    await startFrames(page, ".block-action-menu");
    await grip.locator(".latent-drag-handle").click();
    await settled(menu);
    result.block = await finishFrames(page, "block menu", "in", { scales: true });
    // A pending tooltip used to steal the first Escape in WebKit.
    await page.waitForTimeout(410);
    await expect(page.locator(".row-action-tip")).toHaveCount(0);
    await startFrames(page, ".block-action-menu");
    await escape();
    await expect(menu).toHaveCount(0);
    result.blockExit = await finishFrames(page, "block menu", "out");

    // The thin edge mark and the six dots share a single, stationary
    // button. The mark fades on exit but must stop accepting input at once.
    const table = row.locator("..").locator("table").first();
    const rowGrip = page.locator("[data-table-grip=row]");
    await leave();
    await table.scrollIntoViewIfNeeded();
    await startFrames(page, "[data-table-grip=row]");
    await table.locator("th").first().hover();
    await settled(rowGrip);
    result.table = await finishFrames(page, "table grip", "in");
    for (const axis of ["row", "column"]) {
      const selector = "[data-table-grip=" + axis + "]";
      const button = page.locator(selector);
      await startFrames(page, selector + " svg");
      await button.hover();
      await settled(button.locator("svg"));
      await finishFrames(page, "table dots", "in");
    }
    await startFrames(page, "[data-table-grip=row]");
    await leave();
    await expect(rowGrip).toHaveCount(0);
    result.tableExit = await finishFrames(page, "table grip", "out", { inert: true });

    await table.locator("th").first().hover();
    await settled(grip);
    await grip.locator(".latent-drag-handle").click();
    await page.locator(".block-action-menu").getByRole("menuitem", { name: /Fit to width|适应页面宽度/ }).click();
    const widths = () => table.evaluate(t => Array.from(t.rows[0].cells, cell => cell.offsetWidth));
    await expect.poll(async () => {
      const [era, period, development, nature] = await widths();
      return era < period && period < Math.min(development, nature);
    }).toBe(true);
    result.fitted = await widths();
    assert.ok(await table.evaluate(t => Math.abs(t.offsetWidth - t.parentElement.clientWidth) <= 1));
    await leave();

    const end = row.locator("..").locator(":scope > p").last();
    await end.click({ position: { x: 490, y: 10 } });
    await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowRight" : "End");
    await page.keyboard.press("Enter");
    await startFrames(page, ".slash-palette");
    await page.keyboard.type("/");
    const slash = page.locator(".slash-palette");
    await settled(slash);
    result.slash = await finishFrames(page, "slash commands", "in", { scales: true });
    await escape();
    await expect(slash).toHaveCount(0);
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");

    const finder = page.locator(".desktop-finder");
    await page.locator(".sidebar-search").click();
    await expect(finder.locator(".finder-input input")).toBeFocused();
    await expect(finder).toHaveCSS("animation-name", "none");
    await escape();
    await expect(finder).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("latent:shell:settings")));
    const settings = page.locator(".settings-window");
    await expect(settings.locator(".settings-search input")).toBeFocused();
    await expect(settings).toHaveCSS("animation-name", "none");
    await escape();
    await expect(settings).toHaveCount(0);
    await expect(page).toHaveURL(original);
    result.instant = ["search", "settings"];

    await page.emulateMedia({ reducedMotion: "reduce" });
    await handle.hover();
    await settled(outline);
    assert.equal(await outline.evaluate(el => el.getAnimations().length), 0);
    await escape();
    await expect(outline).toBeHidden();
    await leave();
    await action.hover();
    await settled(tip);
    await expect(tip).toHaveCSS("opacity", "1");
    assert.equal(await tip.evaluate(el => el.getAnimations().some(a => a.playState === "running")), false);
    await action.click();
    await expect(panel).toBeVisible();
    await escape();
    await expect(panel).toHaveCount(0);
    await expect(tip).toHaveCount(0);
    assert.deepEqual(errors, []);
    result.reducedMotion = true;

    const stored = () => row.locator("..").evaluate(el => {
      const table = el.editor.getJSON().content.find(n => n.type === "table");
      return table.content.map(r => r.content.flatMap(c => c.attrs.colwidth));
    });
    assert.ok((await stored()).every(r => r.join() === result.fitted.join()));
    // Drop local recovery data so the reload also exercises persisted JSON.
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: "networkidle" });
    await expect(table).toBeVisible();
    await expect.poll(widths).toEqual(result.fitted);
    assert.ok((await stored()).every(r => r.join() === result.fitted.join()));
    // A divider can be grabbed in the body, not just on a header. Test
    // cancelled, previewed, committed, history and fresh mounts separately.
    const drag = async (dx, cancel) => {
      const cell = table.locator("tr").nth(1).locator("td").nth(2);
      await cell.scrollIntoViewIfNeeded();
      const r = await cell.boundingBox();
      const x = r.x + r.width - 2, y = r.y + 12;
      await page.mouse.move(x - 14, y);
      await page.mouse.move(x, y, { steps: 3 });
      await expect(table.locator(".column-resize-handle").first()).toBeVisible();
      await page.mouse.down();
      await page.mouse.move(x + dx, y, { steps: 6 });
      const preview = result.fitted.map((w, i) => i === 2 ? w + dx : i === 3 ? w - dx : w);
      await expect.poll(widths).toEqual(preview);
      assert.ok((await stored()).every(r => r.join() === result.fitted.join()));
      if (cancel) await escape();
      await page.mouse.up();
      return cancel ? result.fitted : preview;
    };
    await drag(24, true);
    await expect.poll(widths).toEqual(result.fitted);
    const beforeResize = await page.getByTestId("page-title-bar").getAttribute("data-page-updated");
    result.resized = await drag(-32, false);
    assert.deepEqual(await widths(), result.resized);
    await page.locator('.workspace-sidebar a[href="/w/personal/note1"]').first().click();
    await expect(page.locator('main [data-editor-page="note1"] .ProseMirror').first()).toBeVisible();
    await page.goBack();
    await expect(table).toBeVisible();
    await expect.poll(widths).toEqual(result.resized);
    const updated = page.getByTestId("page-title-bar");
    await expect(updated).not.toHaveAttribute("data-page-updated", beforeResize);
    const resizedAt = await updated.getAttribute("data-page-updated");
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
    await page.reload({ waitUntil: "networkidle" });
    await expect(table).toBeVisible();
    await expect.poll(widths).toEqual(result.resized);
    await expect(updated).toHaveAttribute("data-page-updated", resizedAt);
    assert.ok((await stored()).every(r => r.join() === result.resized.join()));
    assert.deepEqual(errors, []);
    return result;
  } finally {
    await context.close();
  }
}
