import assert from "node:assert/strict";
import { expect } from "@playwright/test";

// Fresh browser storage for every navigation, one running standalone server.
// The target is the actual document, first row or home content. A frame
// followed by a posted task approximates a paint opportunity in the webview.
function observeOpening(target) {
  if (window !== window.top) return;
  performance.setResourceTimingBufferSize(1000);
  const times = (window.__opening = {});
  function mark(label) {
    times[label + "Dom"] = performance.now();
    requestAnimationFrame(() => {
      setTimeout(() => { times[label + "Frame"] = performance.now(); }, 0);
    });
  }
  const observer = new MutationObserver(() => {
    if (times.leadDom === undefined && document.querySelector("main .document-lead")) {
      mark("lead");
    }
    if (document.querySelector(target)) {
      mark("target");
      observer.disconnect();
    }
  });
  observer.observe(document, { childList: true, subtree: true });
}

function sample() {
  const navigation = performance.getEntriesByType("navigation")[0];
  const scripts = performance.getEntriesByType("resource").filter(
    entry => new URL(entry.name).pathname.endsWith(".js"),
  );
  const total = key => scripts.reduce((sum, entry) => sum + entry[key], 0) / 1024;
  return {
    ...window.__opening,
    firstByte: navigation.responseStart,
    htmlReceived: navigation.responseEnd,
    scriptDecodedKiB: total("decodedBodySize"),
    scriptEncodedKiB: total("encodedBodySize"),
  };
}

async function visit(browser, url, { path, target, paragraphs }) {
  const context = await browser.newContext({
    locale: "en-US",
    viewport: { width: 1440, height: 837 },
    colorScheme: "light",
  });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    page.on("response", response => {
      if (response.status() >= 500) errors.push(response.status());
    });
    await page.addInitScript(observeOpening, target);
    const response = await page.goto(url + "/w/personal" + path, { waitUntil: "commit" });
    assert.ok(response?.ok(), "Expected a workspace document");
    await page.locator(target).first().waitFor({ timeout: 15000 });
    await expect.poll(() => page.evaluate(() => window.__opening.targetFrame))
      .toBeGreaterThan(0);
    await page.waitForLoadState("networkidle");
    if (paragraphs) {
      const counts = await page.locator(target).evaluate(el => ({
        rows: el.editor.state.doc.childCount,
        shown: el.querySelectorAll(":scope > p:not([data-page-gap])").length,
        text: el.firstElementChild.innerText.length,
      }));
      assert.equal(counts.rows, paragraphs);
      assert.ok(counts.shown > 0 && counts.text > 0);
      await expect(page.locator("main .document-lead")).toHaveCount(0);
    }
    const result = await page.evaluate(sample);
    assert.deepEqual(errors, []);
    if (paragraphs) {
      // The stream can contain the lead and still commit directly to
      // the editor in the first frame. Check the HTML independently and
      // only count a separate preview when the browser exposed one.
      assert.match(await response.text(), /class="document-lead"[^>]*><p>/);
      if (result.leadDom !== undefined) {
        assert.ok(result.leadDom <= result.targetDom);
        assert.ok(result.leadFrame > 0, "Missing preview frame");
      }
      result.contentFrame = Math.min(result.leadFrame ?? Infinity, result.targetFrame);
    }
    assert.ok(result.scriptDecodedKiB > 0, "Missing script timing entries");
    return result;
  } finally {
    await context.close();
  }
}

export async function checkOpening(browser, url, rounds, summary) {
  const editor = 'main [data-editor-page] .ProseMirror[contenteditable="true"]';
  const routes = [
    { name: "home", path: "", target: ".home-page" },
    { name: "short", path: "/fieldstart", target: editor, paragraphs: 2 },
    { name: "long", path: "/fieldlong", target: editor, paragraphs: 850 },
    { name: "table", path: "/fielddb?v=fieldtable", target: "tr[data-db-row]" },
  ];
  const results = {};
  for (let i = 0; i < rounds; i++) {
    for (const route of i % 2 ? [...routes].reverse() : routes) {
      const timings = await visit(browser, url, route);
      const rows = results[route.name] ??= {};
      for (const [metric, value] of Object.entries(timings)) {
        assert.ok(Number.isFinite(value), metric + " has no sample");
        (rows[metric] ??= []).push(value);
      }
    }
  }
  return Object.fromEntries(Object.entries(results).map(([route, metrics]) => [
    route,
    Object.fromEntries(Object.entries(metrics).map(([key, values]) => [key, summary(values)])),
  ]));
}
