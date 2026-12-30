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
          y: Math.round(node.getBoundingClientRect().top), height: node.offsetHeight,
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

async function finishFrames(page, name, direction, { scales = false, inert = false, stable = false } = {}) {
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
  if (stable) assert.equal(new Set(samples.map(frame => frame.height)).size, 1, label + " moved its buttons while loading");
  return { firstFrame: motion[0].time, lastFrame: motion.at(-1).time, frames: motion.length };
}

// Replay the two native WebKit input events on a blank toggle. A browser's
// insertText alone skips deletion of the marked syllables and their wrapper.
async function checkNestedComposition(page, panelOnly) {
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  const editor = page.locator("main .ProseMirror[contenteditable=true]").first();
  await expect(editor).toBeFocused();
  await page.keyboard.press(mod + "+Alt+7");
  const lines = editor.locator(".latent-toggle-panel p");
  await expect(lines).toHaveText([""]);
  const saved = page.locator("main span.sr-only").filter({ hasText: /^Saved$/ });
  await expect(saved).toHaveCount(1);
  await editor.evaluate(root => root.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })));
  await page.keyboard.insertText("mei'tuan");
  await expect(lines).toHaveText(["mei'tuan"]);
  await expect(saved).toHaveCount(0);
  await lines.first().evaluate(async (line, panelOnly) => {
    const root = line.closest(".ProseMirror");
    const host = line.closest(".react-renderer");
    const text = line.firstChild;
    const target = new StaticRange({ startContainer: text, startOffset: 0, endContainer: text, endOffset: text.length });
    const options = { bubbles: true, isComposing: true, inputType: "deleteCompositionText" };
    const before = new InputEvent("beforeinput", { ...options, targetRanges: [target] });
    // Synthetic events may omit platform-only input types and target ranges.
    const after = new InputEvent("input", options);
    for (const event of [before, after]) {
      if (!event.inputType) Object.defineProperty(event, "inputType", { value: options.inputType });
    }
    if (!before.getTargetRanges().length) Object.defineProperty(before, "getTargetRanges", { value: () => [target] });
    root.dispatchEvent(before);
    const panel = line.closest(".latent-toggle-panel");
    const header = panel.previousElementSibling;
    const prompt = panel.nextElementSibling;
    const br = document.createElement("br");
    if (panelOnly) {
      // The installed macOS build kept both controls but replaced the
      // intervening panel. The editor could show Chinese yet save pinyin.
      panel.remove();
      header.after(br);
      getSelection().collapse(header.parentNode, 1);
    } else {
      host.replaceChildren(br);
      getSelection().collapse(host, 0);
    }
    // A real WKWebView runs DOM observers between the destructive change
    // and input. A same-stack simulation missed a thrown NodeViewWrapper
    // exception and a stale pinyin draft on redo.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (!root.contains(line) || !line.contains(getSelection().anchorNode)) throw Error("IME lost the line before input");
    root.dispatchEvent(after);
    if (!root.contains(line) || !line.contains(getSelection().anchorNode)) throw Error("IME lost the original line");
    if (!header || !prompt || !root.contains(header) || !root.contains(prompt) ||
        header.nextElementSibling !== panel || panel.nextElementSibling !== prompt) throw Error("IME replaced the controls");
  }, panelOnly);
  await page.keyboard.insertText("美团");
  await editor.evaluate(root => root.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "美团" })));
  await expect(lines).toHaveText(["美团"]);
  await expect.poll(() => editor.evaluate(root => root.editor.state.doc.textContent)).toBe("美团");
  await page.keyboard.press(mod + "+z");
  await expect(lines).toHaveText([""]);
  await page.keyboard.press(mod + "+Shift+z");
  await expect(lines).toHaveText(["美团"]);
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("你好");
  await expect(lines).toHaveText(["美团", "你好"]);
  await expect(saved).toHaveCount(1);
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.reload({ waitUntil: "networkidle" });
  await expect(lines).toHaveText(["美团", "你好"]);
}

async function checkTitleNavigation(page, title) {
  const editor = page.locator("main .ProseMirror[contenteditable=true]").first();
  await editor.evaluate(root => root.editor.chain()
    .setContent("<p>1234</p><p>1234</p><p>1234</p>").focus(3).run());
  await expect(editor).toBeFocused();
  const cursor = () => editor.evaluate(root => root.editor.state.selection.head);
  await expect.poll(cursor).toBe(3);
  if (process.platform === "darwin") {
    await page.keyboard.press("Meta+ArrowDown");
    await expect.poll(cursor).toBe(9);
    await page.keyboard.press("Meta+ArrowUp");
    await expect.poll(cursor).toBe(3);
  }
  await page.keyboard.press("ArrowUp");
  await expect(title).toBeFocused();
  await expect(title).toHaveValue("AB");
  await page.keyboard.press("ArrowDown");
  await expect(editor).toBeFocused();
  await expect.poll(cursor).toBe(1);
  await expect(editor.locator(":scope > p")).toHaveText(["1234", "1234", "1234"]);
}

async function checkTaskFeedback(page) {
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  const editor = page.locator("main .ProseMirror[contenteditable=true]").first();
  await editor.evaluate(root => root.editor.chain().setContent("<p>Check</p>").focus("end").run());
  await expect(editor).toBeFocused();
  await page.keyboard.press(mod + "+Alt+4");
  const box = editor.getByRole("checkbox", { name: "To-do Check" });
  await expect(box).not.toBeChecked();
  // Reverse before the first tick ends. Capture both frames in one task
  // to avoid counting normal progress between two separate browser calls.
  const frames = await box.evaluate(input => {
    const tick = el => el.getAnimations().filter(a => a.id === "latent-block-task");
    const text = input.closest("li").querySelector("p");
    const frame = () => [getComputedStyle(input).transform, tick(input).length, tick(text).length];
    input.click();
    const first = tick(input)[0];
    first.currentTime = first.effect.getTiming().duration / 3;
    const before = frame();
    input.click();
    return [before, frame()];
  });
  assert.deepEqual(frames[0].slice(1), [1, 1]);
  assert.deepEqual(frames[1], frames[0]);
  for (const checked of [true, false]) {
    await page.keyboard.press(mod + "+z");
    await expect(box).toBeChecked({ checked });
  }
  await page.keyboard.press(mod + "+z");
  await expect(editor.getByRole("checkbox")).toHaveCount(0);
  await expect(editor).toHaveText("Check");
  await page.keyboard.press(mod + "+Shift+z");
  await expect(box).not.toBeChecked();
  // Sample synchronously at the end of keyboard dispatch. The tick can
  // finish before Playwright receives a second response on a busy machine.
  for (const reduced of [false, true]) {
    await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
    await editor.evaluate(root => {
      function capture(event) {
        if (event.key !== "Enter") return;
        root.removeEventListener("keydown", capture);
        root.ticks = root.getAnimations({ subtree: true }).filter(a => a.id === "latent-block-task").length;
      }
      root.addEventListener("keydown", capture);
    });
    await page.keyboard.press(mod + "+Enter");
    await expect(box).toBeChecked({ checked: !reduced });
    assert.equal(await editor.evaluate(root => root.ticks), reduced ? 0 : 2);
  }
}

async function checkSlashComposition(page) {
  const editor = page.locator("main .ProseMirror[contenteditable=true]").first();
  const commands = page.getByTestId("slash-menu");
  await editor.evaluate(root => root.editor.chain().setContent("<p></p>").focus("end").run());
  await expect(editor).toBeFocused();
  await page.keyboard.insertText("/");
  await expect(commands).toBeVisible();
  await editor.evaluate(root => {
    root.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    root.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true, data: "shu'qian" }));
  });
  await expect(editor).not.toHaveAttribute("aria-activedescendant", /.+/);
  await page.keyboard.insertText(" 书签");
  await editor.evaluate(root => root.dispatchEvent(
    new CompositionEvent("compositionend", { bubbles: true, data: " 书签" })));
  await expect(editor).toHaveAttribute("aria-activedescendant", /.+/);
  await expect(commands.locator('[data-command="Bookmark"][aria-selected=true]')).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.locator('input[type="url"]:visible')).toBeFocused();
  assert.equal(await editor.evaluate(root => root.editor.state.doc.textContent.includes("书签")), false);
  await page.keyboard.press("Escape");
  await expect(editor).toBeFocused();
}

async function checkInlineMenus(page) {
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  const editor = page.locator("main .ProseMirror[contenteditable=true]").first();
  const reset = async () => {
    await editor.evaluate(root => root.editor.chain().setContent("<p></p>").focus("end").run());
    await expect(editor).toBeFocused();
  };
  const body = () => editor.evaluate(root => root.editor.state.doc.textContent);
  await page.mouse.move(48, 32);
  for (const [head, tail, selector] of [
    ["/tab", "le", "[data-testid=slash-menu]"],
    ["@To", "day", ".mention-palette"],
    ["[[note", "s", ".mention-palette"],
    ["+no", "te", ".mention-palette"],
    [":smi", "le:", ".article-emoji-picker"],
  ]) {
    await reset();
    await page.keyboard.insertText(head);
    const panel = page.locator(selector);
    await expect(panel.getByRole("option").first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await page.keyboard.type(tail);
    assert.equal(await body(), head + tail);
    await expect(panel).toHaveCount(0);
    await expect(editor).not.toHaveAttribute("aria-activedescendant", /.+/);
  }

  // The same marker at the same position works again after replacement.
  await reset();
  const mentions = page.locator(".mention-palette");
  await page.keyboard.insertText("@");
  const hint = page.locator(".slash-typing");
  await expect(hint).toHaveText("Today");
  await editor.evaluate(root => {
    root.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    root.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true, data: "ming'tian" }));
  });
  await expect(hint).toHaveCount(0);
  await expect(editor).not.toHaveAttribute("aria-activedescendant", /.+/);
  const date = mentions.locator('[data-entry="date"]').first();
  await expect(date).toHaveAttribute("aria-disabled", "true");
  await date.evaluate(button => button.click());
  assert.equal(await body(), "@");
  await page.keyboard.insertText("明天");
  await editor.evaluate(root => root.dispatchEvent(
    new CompositionEvent("compositionend", { bubbles: true, data: "明天" })));
  await expect(date).toHaveAttribute("aria-selected", "true");
  await expect(editor).toHaveAttribute("aria-activedescendant", await date.getAttribute("id"));
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("9");
  await expect(mentions).toHaveCount(0);
  const converted = () => editor.evaluate(root => root.editor.state.doc.firstChild.firstChild?.attrs.type);
  assert.equal(await converted(), "date");
  await page.keyboard.press(mod + "+z");
  assert.equal(await converted(), "date");
  assert.ok(!(await body()).includes("9"));
  await page.keyboard.press(mod + "+z");
  assert.equal(await body(), "@明天");
  await expect(mentions).toHaveCount(0);
  await page.keyboard.press(mod + "+Shift+z");
  assert.equal(await converted(), "date");
}

async function checkTableKeys(page) {
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  const editor = page.locator("main .ProseMirror[contenteditable=true]").first();
  const table = editor.locator(".tableWrapper");
  const selected = editor.locator(".tableWrapper.latent-block-selected");
  const press = async (...keys) => {
    for (const key of keys) await page.keyboard.press(key);
  };
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await editor.evaluate(root => root.editor.chain().setContent("<p>Before</p><p></p>").focus("end").run());
  await expect(editor).toBeFocused();
  await page.keyboard.type("/tab");
  await expect(page.locator('[data-command="Table"][aria-selected=true]')).toHaveCount(1);
  for (const [key, command] of [["", "Table"], ["ArrowDown", "Table view"], ["ArrowUp", "Table"]]) {
    if (key) await press(key);
    await expect(editor).toBeFocused();
    assert.equal(await editor.evaluate(root => {
      const list = root.ownerDocument.getElementById(root.getAttribute("aria-controls"));
      const row = root.ownerDocument.getElementById(root.getAttribute("aria-activedescendant"));
      return list?.contains(row) && row?.getAttribute("aria-selected") === "true" && row.dataset.command;
    }), command);
  }
  await press("Enter");
  await expect(selected).toHaveCount(1);
  assert.equal(await editor.evaluate(root => root.hasAttribute("aria-activedescendant") ||
    root.hasAttribute("aria-controls")), false);
  await press(mod + "+d");
  await expect(table).toHaveCount(2);
  await expect(selected).toHaveCount(1);
  const ids = await table.evaluateAll(nodes => nodes.map(el => [el.dataset.blockId, el.dataset.flipId]));
  assert.ok(ids.every(([id, flip]) => id && id === flip) && ids[0][0] !== ids[1][0]);
  await press("Enter", "5", "6", "Tab", "7", "Enter", "8", "Escape");
  await expect(editor.locator(".selectedCell")).toHaveCount(1);
  await press("ArrowUp", "ArrowLeft", "Enter", "9", mod + "+d");
  await expect(table.last().locator("tr").first().locator("td,th")).toHaveText(["569", "7", ""]);
  await press("Escape", "Escape");
  await expect(editor.locator(".selectedCell")).toHaveCount(3);
  await expect(page.locator('[data-table-grip="row"][data-selected=true]')).toBeVisible();
  await press(mod + "+d");
  await expect(table.last().locator("tr")).toHaveCount(4);
  await expect(table.last().locator("tr").nth(1).locator("td,th")).toHaveText(["569", "7", ""]);
  await press("Escape");
  await expect(selected).toHaveCount(1);
  await expect(editor.locator(".selectedCell")).toHaveCount(0);
  // Swap the two custom views. Each must start from its old position,
  // even when a preceding node view is recreated. Repeat past a paragraph
  // with reduced motion enabled.
  for (const reduced of [false, true]) {
    await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
    await editor.evaluate(async root => {
      await Promise.all(Array.from(root.children).flatMap(el => el.getAnimations())
        .filter(a => a.id === "latent-block-insert" || a.effect.getKeyframes()[0]?.transform)
        .map(a => a.finished.catch(() => {})));
      function capture(event) {
        if (event.key !== "ArrowUp") return;
        root.removeEventListener("keydown", capture);
        root.slides = Array.from(root.children, el =>
          el.getAnimations().some(a => a.effect.getKeyframes()[0]?.transform?.startsWith("translate(")));
      }
      root.addEventListener("keydown", capture);
    });
    await press(mod + "+Shift+ArrowUp");
    await expect(selected).toHaveAttribute("data-block-id", ids[1][0]);
    const slides = await editor.evaluate(root => root.slides);
    assert.deepEqual(slides.slice(1, 3), reduced ? [false, false] : [true, true]);
    if (reduced) assert.ok(!slides.some(Boolean));
  }
  await expect(editor.locator(":scope > .tableWrapper:first-child")).toHaveAttribute("data-block-id", ids[1][0]);
  // Moving the other table above "Before" exposes a new p + p margin.
  // Even a 0.01ms transition causes the first frame to miss those 2px.
  await press("ArrowDown", "ArrowDown");
  await expect(selected).toHaveAttribute("data-block-id", ids[0][0]);
  await editor.evaluate(root => {
    function capture(event) {
      if (event.key !== "ArrowUp") return;
      root.removeEventListener("keydown", capture);
      root.lastOffset = root.lastElementChild.offsetTop;
    }
    root.addEventListener("keydown", capture);
  });
  await press(mod + "+Shift+ArrowUp");
  await expect(editor.locator(":scope > p + p:last-child")).toHaveCount(1);
  await editor.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(await editor.evaluate(root => root.lastElementChild.offsetTop - root.lastOffset), 0);
}

// Keep both writers in isolated browser contexts on the benchmark's new page.
// A shared localStorage or BroadcastChannel would mask the desktop race.
async function checkSaveReview(browser, page, url, result) {
  // The preceding table test ends in reduced motion. Establish this
  // test's own media state, then check the very same dialog both ways.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const other = await browser.newContext({ locale: "en-US" });
  const editor = tab => tab.locator("main .ProseMirror[contenteditable=true]").first();
  const body = editor(page);
  const saved = tab => expect(tab.locator("main .document-status").last()).toContainText("Saved");
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  try {
    await other.route("**/*", route => new URL(route.request().url()).origin === url ? route.continue() : route.abort());
    await body.evaluate(root => root.editor.chain().setContent("<p>甲</p><p>乙</p>").focus("start").run());
    await saved(page);
    const peer = await other.newPage();
    await peer.goto(page.url(), { waitUntil: "networkidle" });
    const theirs = editor(peer);
    await expect(theirs).toHaveText("甲乙");
    const insert = async (tab, at, text) => {
      const target = editor(tab);
      await target.evaluate((root, pos) => root.editor.commands.focus(pos), at);
      await expect(target).toBeFocused();
      await tab.keyboard.insertText(text);
      await expect(target).toContainText(text);
    };
    await insert(peer, 1, "新");
    await saved(peer);
    await insert(page, "end", "末尾");
    await saved(page);
    await expect(body).toHaveText("新甲乙末尾");
    await page.keyboard.press(mod + "+z");
    await expect(body).toHaveText("新甲乙");
    await saved(page);
    // Same paragraph on both sides. Undoing to the old local seed must
    // not label it as the saved version, and redo must preserve the draft.
    await insert(peer, 1, "又");
    await saved(peer);
    await insert(page, 1, "本机");
    const compare = page.getByTestId("save-conflict");
    await expect(compare).toBeVisible();
    await page.keyboard.press(mod + "+z");
    await expect(body).toHaveText("新甲乙");
    await expect(compare).toBeVisible();
    await page.keyboard.press(mod + "+Shift+z");
    await expect(body).toHaveText("本机新甲乙");
    const selector = '[role="dialog"][data-save-review]';
    const panel = page.locator(selector);
    // The last window created above was the other writer. Only sample
    // foreground frames, otherwise WebKit may throttle requestAnimationFrame.
    await page.bringToFront();
    await startFrames(page, selector);
    await compare.click();
    await expect(panel.locator("pre")).toHaveText(["本机新甲 乙", "又新甲 乙"]);
    await expect(panel).toHaveCSS("opacity", "1");
    result.reviewOpen = await finishFrames(page, "save comparison", "in", { scales: true, stable: true });
    await startFrames(page, selector);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    result.reviewClose = await finishFrames(page, "save comparison", "out", { scales: true, inert: true });
    await expect(body).toBeFocused();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await startFrames(page, selector);
    await compare.click();
    await panel.getByRole("button", { name: "Use latest version" }).click();
    await expect(body).toHaveText("又新甲乙");
    await expect(body).toBeFocused();
    await expect(panel).toHaveCount(0);
    const reduced = await stopFrames(page);
    assert.ok(reduced.some(frame => frame.opacity === 1));
    assert.ok(reduced.every(frame => frame.opacity === 0 || frame.opacity === 1));
    result.reviewReduced = true;
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.reload({ waitUntil: "networkidle" });
    await page.getByTestId("local-versions").click();
    await expect(panel.locator("pre")).toHaveText(["又新甲 乙", "本机新甲 乙"]);
    await panel.getByRole("button", { name: "Restore this backup" }).click();
    await expect(body).toBeFocused();
    await expect(body).toHaveText("本机新甲乙");
    await saved(page);
    await page.keyboard.press(mod + "+z");
    await expect(body).toHaveText("又新甲乙");
    await saved(page);
  } finally {
    await other.close();
  }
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

    // Hover the title first. A transparent part of the draggable wrapper
    // used to cover the chevron only after the handle had appeared.
    const heading = row.locator("..").locator(":scope > h1").first();
    const fold = heading.locator("[data-toggle-heading]");
    const details = row.locator("..").locator(":scope > h2").first();
    await heading.hover();
    await settled(grip);
    await expect(grip).toHaveAttribute("data-heading-level", "1");
    const button = await fold.boundingBox();
    const chrome = await grip.boundingBox();
    assert.ok(button && chrome && chrome.x + chrome.width <= button.x, "Grip overlaps fold button");
    await fold.click({ position: { x: 2, y: button.height / 2 } });
    await expect(fold).toHaveAttribute("aria-expanded", "false");
    await expect(details).toBeHidden();
    await fold.click();
    await expect(details).toBeVisible();
    await expect(fold).toHaveAttribute("aria-expanded", "true");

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
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const create = page.locator("#sidebar-new").first();
    const choices = page.locator('[role="menu"][aria-labelledby="sidebar-new"]');
    await create.click();
    await settled(choices);
    await escape();
    await expect(choices).toHaveCount(0);
    await expect(create).toBeFocused();

    // Keep the outgoing menu mounted until the new title has the caret.
    // Otherwise the race depends on the relative speed of the local DB and the animation.
    await create.click();
    await settled(choices);
    await choices.evaluate(el => {
      el.addEventListener("animationstart", event => {
        if (event.target === el && el.dataset.state === "closed") {
          el.getAnimations().forEach(animation => animation.pause());
        }
      });
    });
    await choices.getByRole("menuitem").first().click();
    const title = page.locator("textarea.latent-page-title").first();
    await expect(title).toHaveValue("");
    await expect(title).toBeFocused();
    await expect(choices).toHaveAttribute("data-state", "closed");
    await page.keyboard.type("A");
    await expect(title).toHaveValue("A");
    await choices.evaluate(el => el.getAnimations().forEach(animation => animation.finish()));
    await expect(choices).toHaveCount(0);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await page.keyboard.type("B");
    await expect(title).toHaveValue("AB");
    await page.keyboard.press("Enter");
    await checkNestedComposition(page, false);
    await page.locator("main .ProseMirror[contenteditable=true]").first().evaluate(root =>
      root.editor.chain().setContent("<p></p>").focus("start").run());
    await checkNestedComposition(page, true);
    await expect(title).toHaveValue("AB");
    result.newPageFocus = true;
    result.nestedComposition = true;
    result.panelComposition = true;
    await checkTitleNavigation(page, title);
    result.titleNavigation = true;
    await checkTaskFeedback(page);
    result.taskFeedback = true;
    await checkSlashComposition(page);
    result.slashComposition = true;
    await checkInlineMenus(page);
    result.inlineMenus = true;
    await checkTableKeys(page);
    result.tableKeys = true;
    await checkSaveReview(browser, page, url, result);
    result.reviewedDraft = true;
    assert.deepEqual(errors, []);
    return result;
  } finally {
    await context.close();
  }
}
