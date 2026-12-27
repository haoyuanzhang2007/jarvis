// Only used by the disposable desktop benchmark. No user connections.
import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { buildSearchSql } from "../../src/lib/fts.ts";

const parentId = "csearchjournal";
const count = 2208;

export async function seedSearch(client, scope, paragraph) {
  const { workspaceId } = scope;
  await client.page.create({
    data: { ...scope, id: parentId, title: "Lab journals", position: 2300 },
  });
  for (let offset = 0; offset < count; offset += 48) {
    const data = Array.from({ length: Math.min(48, count - offset) }, (_, index) => {
      const n = offset + index + 1;
      const id = "csearchentry" + String(n).padStart(6, "0");
      const title = "Journal entry " + n;
      const lines = Array.from({ length: 19 }, (_, j) =>
        `In group ${n}, compare the amplitude of acoustic wave ${j + 1} and its reflection. ` +
        "Use a mechanical oscillator to test the spring. Record the pressure, temperature and frequency. " +
        "无风条件下，观察波动频率及其与水深的关系。记录温度变化，比较振幅和压力。",
      );
      return {
        ...scope, id, title, parentId, position: n,
        searchText: [title, ...lines].join("\n"),
        content: { type: "doc", content: lines.map((line, j) => paragraph(id + "_" + j, line)) },
      };
    });
    await client.page.createMany({ data });
  }

  // Compare raw rank, snippets, ordering and the visible-id scope. The
  // alternative vector source must never change which records are readable.
  const first = "csearchentry000001";
  const second = "csearchentry000002";
  const request = async (storedVector, query, visiblePageIds) => {
    const { text, params } = buildSearchSql({
      storedVector, query, scope: { workspaceId, visiblePageIds }, limit: 5,
    });
    return client.$queryRawUnsafe(text, ...params);
  };
  const ids = [first, second];
  for (const term of ["wave", "acoustic wave", '"mechanical oscillator"', "中文", "amplit"]) {
    const legacy = await request(false, term, ids);
    assert.deepEqual(await request(true, term, ids), legacy);
  }
  assert.deepEqual((await request(true, "wave", [first])).map(row => row.id), [first]);
  assert.deepEqual(await request(true, "wave", []), []);
  const find = () => request(true, "heliometer", ids).then(rows => rows.map(row => row.id));
  const update = data => client.page.update({ where: { id: first }, data });
  const { searchText } = await client.page.findUniqueOrThrow({
    where: { id: first }, select: { searchText: true },
  });
  await update({ searchText: "Read the heliometer" });
  assert.deepEqual(await find(), [first]);
  await update({ deletedAt: new Date() });
  assert.deepEqual(await find(), []);
  await update({ deletedAt: null });
  assert.deepEqual(await find(), [first]);
  await update({ searchText });
  assert.deepEqual(await find(), []);
}

// Wait for the server-backed count, not the transient in-memory title
// matches. Include the input debounce and the next opportunity to paint.
async function measureTerm(input, term) {
  await input.evaluate(el => {
    const status = el.closest(".finder-inner").querySelector('[role="status"].sr-only');
    el.addEventListener("input", event => {
      const start = event.timeStamp;
      let pending = false;
      const observer = new MutationObserver(() => {
        if (!/^\d+ results$/.test(status.textContent)) pending = true;
        else if (pending) {
          observer.disconnect();
          requestAnimationFrame(() => setTimeout(() => {
            el.searchDuration = performance.now() - start;
          }, 0));
        }
      });
      el.searchDuration = undefined;
      observer.observe(status, { childList: true, characterData: true, subtree: true });
    }, { capture: true, once: true });
  });
  await input.fill(term);
  await expect.poll(() => input.evaluate(el => el.searchDuration), { timeout: 15000 })
    .toBeGreaterThan(0);
  return input.evaluate(el => el.searchDuration);
}

export async function checkSearch(browser, url, summary) {
  const context = await browser.newContext({ locale: "en-US", viewport: { width: 1440, height: 837 } });
  const errors = [];
  try {
    const page = await context.newPage();
    page.on("pageerror", err => errors.push(err.name));
    const searches = [];
    page.on("request", request => {
      if (request.method() !== "POST") return;
      const body = request.postData() ?? "";
      if (body.includes('"bodong"') || body.includes('"波动"')) searches.push(body.includes('"bodong"') ? "reading" : "text");
    });
    await page.goto(url + "/w/personal/fieldstart", { waitUntil: "networkidle" });
    const button = page.locator(".sidebar-search");
    await button.hover();
    await button.click();
    const input = page.locator(".finder-input input");
    const status = page.locator('.finder-inner > [role="status"].sr-only');
    await expect(input).toBeFocused();

    // Hold an IME composition for longer than both debounce windows.
    await input.dispatchEvent("compositionstart", { data: "" });
    await input.fill("bodong");
    await page.waitForTimeout(260);
    assert.deepEqual(searches, []);
    await input.fill("波动");
    await input.dispatchEvent("compositionend", { data: "波动" });
    await expect(status).toHaveText("50 results", { timeout: 15000 });
    assert.deepEqual(searches, ["text"]);
    const report = {};
    for (const [name, terms] of [
      ["fullText", ["wave", "amplitude", "mechanical", "spring", "pressure"]],
      ["substring", ["水深", "振幅", "温度", "频率", "波动"]],
    ]) {
      const times = [];
      for (const term of terms) {
        times.push(await measureTerm(input, term));
        await expect(status).toHaveText("50 results");
        await expect(page.locator("#quick-find-list")).toContainText("Journal entry");
      }
      report[name] = summary(times);
    }
    await measureTerm(input, "unmatchedheliometer");
    await expect(status).toHaveText("0 results");
    await input.press("Escape");
    await expect(input).toBeHidden();
    // Run after timing queries so opening a result cannot warm up search.
    report.sidebar = await checkSearchTree(page, url, summary);
    assert.deepEqual(errors, []);
    return { notes: count, ...report };
  } finally {
    await context.close();
  }
}

// Opening a result must not expand thousands of sibling rows. Once expanded
// explicitly, check each painted frame before a later commit can hide gaps.
async function checkSearchTree(page, url, summary) {
  await page.goto(url + "/w/personal/csearchentry001050", { waitUntil: "networkidle" });
  const tree = page.locator("[data-sidebar-tree]").first();
  await expect(page.locator('main [data-editor-page="csearchentry001050"] .ProseMirror')).toBeVisible();
  const parent = tree.locator('[data-page-id="' + parentId + '"]');
  const toggle = parent.locator("button[aria-expanded]:not([aria-haspopup])");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(tree.locator('[data-page-id^="csearchentry"]')).toHaveCount(0);
  assert.ok(await tree.evaluate(el => el.scrollHeight) < count * 24);
  const first = tree.locator("[data-page-row] a[href]").first();
  await first.focus();
  const focused = () => tree.evaluate(el => {
    const row = document.activeElement?.closest("[data-page-row]");
    return row && el.contains(row) ? row.dataset.pageId : null;
  });
  const start = await focused();
  assert.ok(start);
  // Opening this branch crosses the virtualization threshold. Its parent
  // changes DOM nodes, but must stay in place and keep keyboard focus.
  await parent.locator("a[href]").focus();
  await expect.poll(focused).toBe(parentId);
  const position = () => parent.evaluate(el => el.getBoundingClientRect().top);
  const before = await position();
  await page.keyboard.press("ArrowRight");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect.poll(focused).toBe(parentId);
  const drift = await parent.evaluate(async (el, initial) => {
    let max = 0;
    for (let i = 0; i < 15; i++) {
      await new Promise(requestAnimationFrame);
      max = Math.max(max, Math.abs(el.getBoundingClientRect().top - initial));
    }
    return max;
  }, before);
  assert.ok(drift <= 1, "Expanding the journal moved the parent row");
  await expect.poll(() => tree.evaluate(el => el.scrollHeight)).toBeGreaterThan(count * 24);
  await page.keyboard.press("ArrowLeft");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect.poll(focused).toBe(parentId);
  assert.ok(Math.abs(await position() - before) <= 1, "Collapsing the journal moved the parent row");
  await page.keyboard.press("ArrowRight");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowRight");
  await expect.poll(focused).toBe("csearchentry000001");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(focused).toBe(parentId);
  await page.keyboard.press("End");
  await expect.poll(focused).toBe("csearchentry" + String(count).padStart(6, "0"));
  await page.keyboard.press("Home");
  await expect.poll(focused).toBe(start);

  const results = {};
  for (const [name, step] of [["fine", 48], ["fast", 240], ["page", 720], ["seek", 0]]) {
    const { frames, gaps, drift, peak } = await tree.evaluate(async (el, increment) => {
      const frame = () => new Promise(requestAnimationFrame);
      const max = el.scrollHeight - el.clientHeight;
      const seeks = [0.9, 0.13, 0.35, 0.75, 0.99, 0.52, 0.2, 0.98, 0.11, 0.86];
      const frames = [];
      let gaps = 0, drift = 0, peak = 0;
      el.scrollTop = 0;
      await frame();
      let last = await frame();
      for (let n = 0; n < (increment ? 72 : 30); n++) {
        const y = increment ? increment * (n + 1) : Math.round(max * seeks[n % seeks.length]);
        el.scrollTop = y;
        const now = await frame();
        const list = el.querySelector("[data-flip-id]")?.parentElement;
        const view = el.getBoundingClientRect();
        const start = list?.firstElementChild?.getBoundingClientRect();
        const end = list?.lastElementChild?.getBoundingClientRect();
        if (!start || !end || start.top > view.top + 1 || end.bottom < view.bottom - 1) gaps++;
        drift = Math.max(drift, Math.abs(y - el.scrollTop));
        peak = Math.max(peak, list?.childElementCount ?? 0);
        frames.push(now - last);
        last = now;
      }
      return { frames, gaps, drift, peak };
    }, step);
    assert.equal(gaps, 0, name + " scroll exposed an unrendered part of the tree");
    assert.ok(drift <= 1 && peak > 0 && peak < 60, name + " scroll moved or mounted excess rows");
    results[name] = { frames: summary(frames), gaps, drift, peak };
  }
  return results;
}
