import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { join } from "node:path";
import { mockSpeech } from "./check-composer.mjs";

// The shell has a different origin from the workspace. Intercept it locally
// and drive the actual compiled bootstrap with the same IPC message shapes
// the native server emits, including a Ready event delivered before render.
function shellBridge({ shell, url, immediate }) {
  if (location.origin !== shell) return;
  let stage = "preparing";
  let notify;
  let ready = immediate;
  window.__TAURI_INTERNALS__ = {
    transformCallback(handler) { notify = payload => handler({ payload }); return 1; },
    async invoke(name) {
      if (name === "plugin:event|listen") return 1;
      if (name === "restart_server") { stage = "preparing"; return; }
      if (name === "desktop_info") return { ready, api_base: url, launch_stage: stage, theme: "dark" };
      throw Error("Unexpected command " + name);
    },
  };
  window.progress = next => {
    stage = next;
    ready = next === "ready";
    notify({ kind: ready || next === "failed" ? next : "progress", stage });
  };
}

export async function checkLaunch(browser, url) {
  const shell = url === "http://127.0.0.1:28180" ? "http://127.0.0.1:28181" : "http://127.0.0.1:28180";
  const results = [];
  for (const scenario of ["home", "last", "slow", "skip"]) {
    const last = scenario === "last";
    const context = await browser.newContext({
      viewport: { width: 1120, height: 710 }, locale: "zh-CN",
      reducedMotion: last ? "reduce" : "no-preference",
      serviceWorkers: "block",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    // Check a fully loaded document before reloading it. The separate
    // navigation test covers switching with this request held open.
    let referencesLoaded = false;
    let waiting = false;
    const gate = Promise.withResolvers();
    page.on("response", async response => {
      if (response.url() === url + "/api/desktop/references" && response.ok() &&
          response.request().headers()["x-latent-page"] === "note1") {
        referencesLoaded = (await response.finished()) === null;
      }
    });
    try {
      await page.route("**/*", async route => {
        const request = new URL(route.request().url());
        if (scenario === "slow" && request.origin === url && route.request().headers()["next-action"]) {
          waiting = true;
          await gate.promise;
        }
        if (request.origin === url) return route.continue();
        if (request.origin !== shell) return route.abort();
        if (!["/index.html", "/index.js", "/index.css", "/launch.css"].includes(request.pathname)) {
          return route.fulfill({ status: 404 });
        }
        return route.fulfill({ path: join(process.cwd(), "src-tauri/dist", request.pathname) });
      });
      await page.addInitScript(shellBridge, { shell, url, immediate: last });
      await page.addInitScript({
        content: `if (location.origin === ${JSON.stringify(url)}) (${mockSpeech.toString()})();`,
      });
      await page.addInitScript(({ url, last }) => {
        if (location.origin !== url || window !== top) return;
        if (last) {
          localStorage.setItem("notion:recent-pages:wsbenchmark0001", JSON.stringify([{ pageId: "note1", visitedAt: Date.now() }]));
          localStorage.setItem("latent:desktop-tab-settings", JSON.stringify({ startup: "last" }));
        }
        const states = window.launchFrames = [];
        const times = window.finishFrames = [];
        function record() {
          const overlay = document.getElementById("jarvis-launch");
          if (overlay && getComputedStyle(overlay).display === "grid") {
            if (overlay.dataset.visible === "done") times.push(performance.now());
            states.push([overlay.dataset.step, parseFloat(getComputedStyle(overlay.querySelector(".launch-face")).width),
              !!overlay.querySelector(".launch-note")?.getClientRects().length]);
          }
          if (performance.now() < 5000) requestAnimationFrame(record);
        }
        requestAnimationFrame(record);
      }, { url, last });
      const meter = page.locator("#jarvis-launch [role=progressbar]");
      await page.goto(shell + "/index.html", { waitUntil: "commit" });
      if (!last) {
        await expect(meter).toHaveAttribute("aria-valuenow", "0");
        await expect(page.locator("html")).toHaveAttribute("data-painted", "1");
        if (scenario === "home") {
          const widths = await meter.locator("div").evaluate(async fill => {
            const stops = new Set();
            window.progress("database");
            const start = performance.now();
            while (performance.now() - start < 400) {
              await new Promise(requestAnimationFrame);
              stops.add(Math.round(fill.getBoundingClientRect().width));
            }
            return stops.size;
          });
          assert.ok(widths > 2, "The first stage should interpolate between frames.");
        }
        for (const [stage, value] of [["database", "1"], ["checking", "2"], ["database", "2"], ["server", "3"]]) {
          await page.evaluate(s => window.progress(s), stage);
          await expect(meter).toHaveAttribute("aria-valuenow", value);
        }
        await expect(page.locator("#launch-label")).toHaveText("正在启动本地服务");
        const face = page.locator(".launch-face");
        assert.equal((await face.boundingBox()).width, 152);
        assert.ok(await face.evaluate(el => el.getAnimations({ subtree: true }).length > 0));
        await page.evaluate(() => window.progress("failed"));
        await page.locator("#retry").click();
        await expect(meter).toHaveAttribute("aria-valuenow", "0");
        await page.evaluate(() => window.progress("ready"));
      }
      const home = url + "/w/personal";
      await expect(page).toHaveURL(last ? home + "/note1" : home);
      await expect(page.locator(last ? "main [data-editor-page=note1] .ProseMirror" : "main .home-page")).toBeVisible();
      if (scenario === "slow") {
        await expect.poll(() => waiting).toBe(true);
        // Cross the old 650 ms deadline while holding the actual warm-up action.
        await page.waitForTimeout(950);
        await expect(meter).toBeVisible();
        assert.equal(await meter.getAttribute("aria-valuenow"), "5");
        assert.equal(await page.evaluate(() => window.finishFrames.length), 0);
        gate.resolve();
      }
      await expect(meter).toHaveAttribute("aria-valuenow", "6");
      if (scenario === "skip") {
        // Interrupt the ending while the paper is on screen.
        const skipped = await page.evaluate(() => {
          const splash = document.getElementById("jarvis-launch");
          const shown = splash.dataset.visible === "done" && splash.querySelector(".launch-note").getClientRects().length;
          document.body.dispatchEvent(new KeyboardEvent("keydown", {
            key: "Escape", code: "Escape", bubbles: true, cancelable: true,
          }));
          return Boolean(shown && !splash.getClientRects().length);
        });
        assert.ok(skipped);
      }
      await expect(page.locator("#jarvis-launch")).toBeHidden();
      const ticks = await page.evaluate(() => window.finishFrames);
      const frames = await page.evaluate(() => window.launchFrames.splice(0));
      assert.ok(frames.length && frames.every(([step, width]) => Number(step) >= 4 && width === 152));
      if (scenario !== "skip") assert.equal(frames.some(([, , note]) => note), !last);
      assert.ok(frames.every(([step, , note]) => !note || step === "6"));
      await expect(page.locator("html")).toHaveClass(/\bdark\b/);
      if (!last) {
        await page.locator('.workspace-sidebar a[href="/w/personal/note1"]').first().click();
        await expect(page.locator("main [data-editor-page=note1] .ProseMirror")).toBeVisible();
      }
      await expect.poll(() => referencesLoaded).toBe(true);
      if (!last) {
        await page.locator("#sidebar-tab-home").click();
        await expect(page.locator("main .home-page")).toBeVisible();
      }
      assert.deepEqual(await page.evaluate(() => window.launchFrames), []);
      await page.reload({ waitUntil: "networkidle" });
      await expect(page.locator(".workspace-root")).toBeVisible();
      assert.deepEqual(await page.evaluate(() => window.launchFrames), []);
      assert.deepEqual(errors, []);
      const gaps = ticks.slice(1).map((time, i) => time - ticks[i]).sort((a, b) => a - b);
      results.push({
        scenario, frames: frames.length, replayed: false,
        finishFrames: ticks.length, finishP95ms: Math.round(gaps[Math.floor(gaps.length * .95)] ?? 0),
      });
    } finally {
      gate.resolve();
      await context.close();
    }
  }
  return results;
}
