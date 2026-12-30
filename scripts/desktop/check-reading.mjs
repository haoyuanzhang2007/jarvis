import assert from "node:assert/strict";
import { expect } from "@playwright/test";

export function readingNotes(note, paragraph, visualExample) {
  const formulas = Array.from({ length: 500 }, (_, i) => {
    const p = paragraph("eq_" + i, "Sample " + i + ". Evaluate ");
    p.content.push(
      { type: "inlineMath", attrs: { latex: "x_{" + i + "}^2+1" } },
      { type: "text", text: " for the recorded input." },
    );
    return p;
  });
  const charts = Array.from({ length: 10 }, (_, i) => [
    ...Array.from({ length: 35 }, (_, j) =>
      paragraph("note_" + i + "_" + j, "Field observation " + i + "." + j)),
    { type: "interactiveVisual", attrs: { id: "chart_" + i, ...visualExample("openui", false) } },
  ]).flat();
  charts.push(paragraph("tail", "End of notes."));
  const imported = Array.from({length: 420}, (_, i) => ({
    type: "paragraph", content: [{type:"text", text:"Imported row " + i}],
  }));
  imported.push({type:"heading",attrs:{level:2},content:[{type:"text",text:"Closing heading"}]});
  return [note("imported", "Imported notes", imported, 5.9), note("formulas", "Equations", formulas, 4.5), note("plots", "Plots", charts, 5.5)];
}

// Trigger the same navigation a sidebar click would. Time the real editable
// model, its first visible text or equation and one paint opportunity.
// Verify distant content separately after scrolling to it.
async function turn(page, id, count, math = false) {
  const selector = 'main [data-editor-page="' + id + '"] .ProseMirror[contenteditable="true"]';
  await page.evaluate(({ selector, count, math }) => {
    window.__readingTime = 0;
    window.addEventListener("click", () => {
      const start = performance.now();
      const observer = new MutationObserver(() => {
        const editor = document.querySelector(selector);
        if (editor?.editor?.state.doc.childCount !== count || !editor.firstElementChild?.textContent) return;
        if (math && !editor.firstElementChild.querySelector('[data-equation-state="ready"] .katex-html')) return;
        observer.disconnect();
        requestAnimationFrame(() => setTimeout(() => {
          if (editor.getClientRects().length) window.__readingTime = performance.now() - start;
        }, 0));
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }, { once: true, capture: true });
  }, { selector, count, math });
  await page.locator('.workspace-sidebar a[href="/w/personal/' + id + '"]').first().click();
  await page.waitForFunction(() => window.__readingTime > 0);
  await page.waitForTimeout(100);
  return page.evaluate(() => window.__readingTime);
}

async function scrollReport(page, summary) {
  await page.waitForFunction(() => {
    const editor = document.querySelector("main .ProseMirror");
    return editor && (!editor.dataset.windowRows || editor.dataset.windowMeasured);
  });
  const sample = await page.evaluate(async () => {
    const main = document.querySelector("main.workspace-main");
    const editor = main.querySelector(".ProseMirror");
    const { left, width } = editor.getBoundingClientRect();
    const { top, height } = main.getBoundingClientRect();
    const end = main.scrollHeight - main.clientHeight;
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const frames = [];
    let missed = 0, blank = 0;
    const indices = new Set();
    let before = await frame();
    for (let i = 1; i <= 100; i++) {
      main.scrollTop = end * (1 - Math.abs(i - 50) / 50);
      const after = await frame();
      frames.push(after - before);
      before = after;
      const hit = document.elementFromPoint(left + width / 2, top + height / 2);
      if (!editor.contains(hit)) missed++;
      const id = hit?.closest("[data-block-id]")?.dataset.blockId;
      if (id) indices.add(id);
      for (const gap of editor.querySelectorAll("[data-page-gap]")) {
        const rect = gap.getBoundingClientRect();
        if (rect.bottom > top + 44 && rect.top < top + height) blank++;
      }
    }
    return { frames, missed, end, blank, distinct: indices.size };
  });
  assert.ok(sample.end > 10000);
  assert.equal(sample.blank, 0);
  assert.ok(sample.distinct > 10);
  assert.equal(sample.missed, 0);
  return { frames: summary(sample.frames), missed: sample.missed, distance: sample.end };
}

export async function checkReading(browser, url, rounds, summary) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "en-US" });
  const errors = [];
  page.setDefaultTimeout(20000);
  page.on("pageerror", error => errors.push(error.name));
  page.on("response", response => { if (response.status() >= 500) errors.push(response.status()); });
  const long = [], short = [], math = [], leaveMath = [];
  try {
    await page.goto(url + "/w/personal/fieldstart", { waitUntil: "networkidle" });
    assert.equal(await page.locator("html").getAttribute("data-latent-runtime"), "desktop");
    await expect(page.locator("main .ProseMirror > p")).toHaveCount(2);
    const scroll = {};
    for (let i = 0; i < rounds; i++) {
      long.push(await turn(page, "fieldlong", 850));
      const report = page.locator("main .ProseMirror");
      await expect(report.locator(":scope > p:first-child")).toContainText("Begin here.");
      await expect(report.locator(":scope > p:last-child")).toContainText("Line 849.");
      if (!i) scroll.text = await scrollReport(page, summary);
      short.push(await turn(page, "fieldstart", 2));
      math.push(await turn(page, "formulas", 500, true));
      if (!i) {
        scroll.math = await scrollReport(page, summary);
        await expect(page.locator("main .ProseMirror > p:last-child .katex-html")).toHaveCount(1);
      }
      leaveMath.push(await turn(page, "fieldstart", 2));
    }
    await turn(page, "plots", 361);
    const charts = page.locator('main .visual-output[data-kind="openui"]');
    await expect(charts).toHaveCount(10);
    await page.waitForTimeout(900);
    const buffer = await charts.evaluateAll(nodes => {
      const bottom = document.querySelector("main").getBoundingClientRect().bottom;
      return nodes.map(node => ({
        distance: Math.round(node.getBoundingClientRect().top - bottom),
        ready: !!node.querySelector('input[type="range"], [role="slider"]'),
      }));
    });
    const last = charts.last();
    await last.evaluate(node => node.scrollIntoView({ block: "center" }));
    await expect(last.getByRole("slider").first()).toBeVisible();
    const loaded = await charts.filter({ has: page.getByRole("slider") }).count();
    assert.ok(loaded < 10, "a jump must not render every skipped chart");
    // Warm navigation can create every portal in the first commit. A
    // detached chart must not fall back to the non-document viewport.
    await turn(page, "fieldstart", 2);
    await turn(page, "plots", 361);
    await expect(charts).toHaveCount(10);
    const resumed = charts.filter({ has: page.getByRole("slider") });
    await expect.poll(() => resumed.count()).toBeGreaterThanOrEqual(2);
    const readyOnReturn = await resumed.count();
    assert.ok(readyOnReturn < 10, "reopening must not mount every chart");
    // Source mode uses the live document for its diff, not getJSON().
    // On a cold page the middle of the body is still a directory of slots.
    await page.goto(url + "/w/personal/fieldlong", { waitUntil: "networkidle" });
    const editor = page.locator("main .ProseMirror");
    await expect(editor.locator("[data-page-gap]").first()).toBeAttached();
    await editor.evaluate(el => {
      el.editor.commands.focus("start");
      window.dispatchEvent(new CustomEvent("latent:open-page-source", {detail: {pageId:"fieldlong"}}));
    });
    const input = page.getByTestId("page-source-input");
    await expect(input).toBeVisible();
    await expect(input).toHaveValue(/Line 647\./);
    const text = await input.inputValue();
    await input.fill(text.replace("Line 647.", "Edit from source."));
    const save = page.waitForResponse(r => r.request().method() === "POST" &&
      new URL(r.url()).pathname === "/api/desktop/document");
    await page.getByTestId("page-source-apply").click();
    const response = await save;
    assert.equal(response.status(), 200);
    const saved = response.request().postDataJSON().content;
    assert.equal(saved.length, 850);
    assert.ok(saved.every(row => row.content?.length));
    await page.reload({ waitUntil: "networkidle" });
    await expect(editor).toBeVisible();
    const restored = await editor.evaluate(el => el.editor.getJSON().content.map(row => row.content[0].text));
    assert.equal(restored.length, 850);
    assert.match(restored[647], /Edit from source\./);
    assert.match(restored[648], /Line 648\./);
    const changes = [];
    page.on("request", req => {
      if (req.method() === "POST" && new URL(req.url()).pathname === "/api/desktop/document")
        changes.push(req.postDataJSON());
    });
    await page.goto(url + "/w/personal/imported", {waitUntil:"networkidle"});
    await expect(editor.locator("[data-page-gap]").first()).toBeAttached();
    await editor.evaluate(el => { const main = el.closest("main"); main.scrollTop = main.scrollHeight * .72; });
    await page.waitForTimeout(1250);
    assert.equal(changes.length, 0, "opening a legacy import should not save it");
    const visible = editor.locator(":scope > p[data-block-id]").filter({hasText:"Imported row 300"});
    await expect(visible).toBeAttached();
    await visible.click();
    await page.keyboard.insertText("updated");
    await expect.poll(() => changes.length, {timeout:9000}).toBe(1);
    await expect(page.locator("span.sr-only").filter({hasText:/^Saved$/}).first()).toBeAttached();
    await page.reload({waitUntil:"networkidle"});
    await expect(editor).toBeVisible();
    const reloaded = await editor.evaluate(el => el.editor.getJSON().content);
    for (let i = 0; i < 420; i++) {
      const text = reloaded[i].content.map(t => t.text).join("");
      assert.equal(text.replace("updated", ""), "Imported row " + i);
      assert.equal(text.includes("updated"), i === 300);
    }
    assert.equal(reloaded[420].content[0].text, "Closing heading");
    assert.deepEqual(errors, []);
    return {
      readyOnReturn,
      text: summary(long), short: summary(short), math: summary(math), leaveMath: summary(leaveMath),
      firstMath: math[0], scroll, buffer, loadedAfterJump: loaded,
    };
  } finally {
    await page.close();
  }
}
