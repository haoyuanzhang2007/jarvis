import assert from "node:assert/strict";
import { expect } from "@playwright/test";

// Run only against the benchmark's isolated desktop database. Use the real
// commands, pointer capture, menus, CSS and history after creating the sample.
export async function checkBlockGestures(browser, url) {
  const context = await browser.newContext({ locale: "en-US", viewport: { width: 1512, height: 1040 } });
  const page = await context.newPage();
  const editor = page.locator("main .latent-page-canvas .ProseMirror[contenteditable=true]").first();
  const leftOf = async (loc) => (await loc.boundingBox()).x;
  const row = (label) => editor.getByText(label, { exact: true }).first();
  const center = async (label) => {
    const rect = await row(label).boundingBox();
    return rect.y + rect.height / 2;
  };
  const read = () => editor.evaluate((root) => root.editor.getJSON().content);
  const text = () => editor.evaluate((root) => root.editor.state.doc.textContent);
  const active = () =>
    editor.evaluate((root) =>
      Array.from(
        root.querySelectorAll(".latent-block-selected, .ProseMirror-selectednode"),
        (node) => node.textContent,
      ).join(""),
    );
  const waitForPaint = () =>
    editor.evaluate(async (root) => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const finite = root
        .getAnimations({ subtree: true })
        .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime));
      await Promise.allSettled(finite.map((a) => a.finished));
    });
  const mod = process.platform === "darwin" ? "Meta+" : "Control+";
  const key = (name) => page.keyboard.press(name);
  const mouse = page.mouse;
  const select = async (start, end) => {
    await waitForPaint();
    const left = await leftOf(editor);
    await mouse.move(left - 92, await center(start));
    await mouse.down();
    await mouse.move(left + 110, await center(end), { steps: 10 });
    await mouse.up();
  };
  const sample =
    "<p>开始</p><p>段落</p><ul><li>第一条</li><li>第二条</li><li>第三条</li></ul><p>结尾</p><p>落点</p>";
  const set = async (html = sample) => {
    await editor.evaluate((root, html) => root.editor.commands.setContent(html), html);
    await waitForPaint();
  };
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    // Create through the client router. A direct visit starts with an
    // unfocused editor and misses the WKWebView press/release race.
    await page.goto(url + "/w/personal", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Empty page", exact: true }).first().click();
    await expect(editor).toBeVisible({ timeout: 20000 });
    const title = page.locator("textarea.latent-page-title").last();
    await title.fill("Release coordinates");
    await title.press("Enter");
    await expect(editor).toBeFocused();
    for (const label of ["甲段", "乙段", "丙段", "丁段"]) {
      if (label !== "甲段") await key("Enter");
      await page.keyboard.insertText(label);
    }
    await expect.poll(text).toBe("甲段乙段丙段丁段");
    await waitForPaint();
    // Keep real presses, pointer capture, release and click. Withhold the
    // final move, as happens when WebKit delivers it after pointerup.
    const quickRelease = async (x, y) => {
      await mouse.down();
      await page.evaluate(() => {
        const hide = (event) => event.stopImmediatePropagation();
        window.addEventListener("pointermove", hide, true);
        window.addEventListener("pointerup", () => window.removeEventListener("pointermove", hide, true),
          { capture: true, once: true });
      });
      await mouse.move(x, y);
      await mouse.up();
    };
    const startX = await leftOf(editor);
    await mouse.move(startX - 88, await center("乙段"));
    await quickRelease(startX + 99, await center("丙段"));
    await expect.poll(active).toBe("乙段丙段");
    await expect(page.locator(".block-marquee")).toHaveCount(0);
    const fresh = await read();
    const startY = await center("乙段");
    await mouse.move(startX + 44, startY);
    const newGrip = page.locator("main .latent-row-chrome .latent-drag-handle").first();
    await expect.poll(async () => {
      const b = await newGrip.boundingBox();
      return b ? Math.abs(b.y + b.height / 2 - startY) : Infinity;
    }).toBeLessThan(15);
    await newGrip.hover();
    await quickRelease(startX + 55, (await center("甲段")) - 10);
    await expect.poll(text).toBe("乙段丙段甲段丁段");
    await expect.poll(active).toBe("乙段丙段");
    await expect(page.locator(".block-action-menu")).toHaveCount(0);
    await expect(page.locator("[data-block-drag-preview],[data-block-drop-guide]")).toHaveCount(0);
    await key(mod + "z");
    await expect.poll(read).toEqual(fresh);
    // A delayed press has an *earlier* physical timestamp than the release.
    // It must finish once and leave no capture or preview for the next click.
    await row("丁段").click();
    await editor.evaluate((root) => {
      const host = root.closest(".document-root");
      const x = root.getBoundingClientRect().left;
      const fire = (type, clientX, node, timeStamp) => {
        const b = node.getBoundingClientRect();
        const event = new PointerEvent(type, { pointerId: 765, pointerType: "mouse", isPrimary: true,
          button: 0, buttons: 0, bubbles: true, clientX, clientY: b.top + b.height / 2 });
        Object.defineProperty(event, "timeStamp", { value: timeStamp });
        host.dispatchEvent(event);
      };
      fire("pointerup", x + 90, root.children[0], 81);
      fire("pointerdown", x - 96, root.children[2], 80);
    });
    await expect.poll(active).toBe("甲段乙段丙段");
    await row("丁段").click();
    await expect.poll(active).toBe("");
    await expect.poll(read).toEqual(fresh);
    await select("甲段", "丁段");
    await expect.poll(active).toBe("甲段乙段丙段丁段");
    await page.goto(url + "/w/personal/fieldstart", { waitUntil: "domcontentloaded" });
    await expect(editor).toBeVisible({ timeout: 20000 });
    await set();
    const original = await read();
    await select("结尾", "第二条");
    await expect.poll(active).toBe("第二条第三条结尾");
    await key(mod + "/");
    const menu = page.locator(".block-action-menu").first();
    await expect(menu).toContainText("3 blocks selected");
    await key("Escape");
    await expect(editor).toBeFocused();
    await key("Shift+ArrowUp");
    await expect(menu).toBeHidden();
    await expect.poll(active).toBe("第一条第二条第三条结尾");
    await key("Shift+ArrowDown");
    await expect.poll(active).toBe("第二条第三条结尾");
    await key(mod + "Shift+ArrowUp");
    await expect.poll(text).toBe("开始段落第二条第三条结尾第一条落点");
    await expect.poll(active).toBe("第二条第三条结尾");
    await key(mod + "z");
    await expect.poll(read).toEqual(original);
    await waitForPaint();
    await row("段落").click();
    await row("第二条").click({ modifiers: ["Shift"] });
    await expect.poll(active).toBe("段落第一条第二条");
    await key("Tab");
    await expect.poll(async () => (await read())[0].type).toBe("indentGroup");
    await expect.poll(active).toBe("段落第一条第二条");
    await key("Shift+Tab");
    await expect.poll(active).toBe("段落第一条第二条");
    await key("Backspace");
    await expect.poll(text).toBe("开始第三条结尾落点");
    await key(mod + "z");
    await expect.poll(text).toBe("开始段落第一条第二条第三条结尾落点");

    await set();
    await select("段落", "第二条");
    await key(mod + "/");
    await expect(menu).toBeVisible();
    await menu.getByRole("menuitem", { name: /^(Color|颜色)$/ }).hover();
    const swatch = page.locator(".block-color-menu [data-paint=background][data-hue=blue]").last();
    await swatch.click();
    await expect.poll(active).toBe("段落第一条第二条");
    await expect(editor.locator("[data-block-color=blue]")).toHaveText(["段落", "第一条", "第二条"]);
    await expect(editor).toBeFocused();
    await key(mod + "z");
    await expect(editor.locator("[data-block-color=blue]")).toHaveCount(0);

    const para = (text) => ({ type: "paragraph", content: [{ type: "text", text }] });
    const card = (title, path) => ({
      type: "bookmark",
      attrs: { title, url: "https://example.org/" + path, host: "example.org" },
    });
    const reverseSelection = () => editor.evaluate((root) => {
      const s = root.editor.state.selection;
      return s.anchor > s.head;
    });
    const menuMove = async (number, up) => {
      await key(mod + "/");
      await expect(menu).toContainText(new RegExp(number + " (blocks selected|个内容块)"));
      await menu.getByRole("menuitem", { name: up ? /^(Move up|上移)$/i : /^(Move down|下移)$/i }).click();
      await expect(editor).toBeFocused();
      await expect(menu).toBeHidden();
    };
    await set({
      type: "doc",
      content: [para("序"), para("记录"), card("资料甲", "a"), card("资料乙", "b"), para("附录"), para("尾")],
    });
    const cards = await read();
    const selectionIds = () => editor.evaluate((root) =>
      root.editor.state.selection.content().content.content.map((item) => item.attrs.id));
    const ids = cards.slice(1, 4).map((item) => item.attrs.id);
    for (const up of [false, true]) {
      await select(up ? "记录" : "资料乙", up ? "资料乙" : "记录");
      await expect.poll(selectionIds).toEqual(ids);
      await menuMove(3, up);
      const moved = up
        ? [cards[1], cards[2], cards[3], cards[0], cards[4], cards[5]]
        : [cards[0], cards[4], cards[1], cards[2], cards[3], cards[5]];
      await expect.poll(read).toEqual(moved);
      await expect.poll(selectionIds).toEqual(ids);
      assert.equal(await reverseSelection(), !up);
      await key("Backspace");
      await expect.poll(read).toEqual([cards[0], cards[4], cards[5]]);
      await key(mod + "z");
      await expect.poll(read).toEqual(moved);
      await key(mod + "z");
      await expect.poll(read).toEqual(cards);
    }
    await select("资料乙", "记录");
    await key(mod + "Shift+ArrowDown");
    await expect.poll(selectionIds).toEqual(ids);
    assert.equal(await reverseSelection(), true);
    await key("Shift+ArrowDown");
    await expect.poll(selectionIds).toEqual(ids.slice(1));
    // Keyboard ranges inside a list must open the same group menu as a
    // drag. Moving the range must not include its unselected sibling.
    await set();
    await row("第二条").click();
    await key("Escape");
    await key("Shift+ArrowUp");
    await expect.poll(active).toBe("第一条第二条");
    await menuMove(2, false);
    await expect.poll(text).toBe("开始段落第三条第一条第二条结尾落点");
    await expect.poll(active).toBe("第一条第二条");
    assert.equal(await reverseSelection(), true);
    await key("Backspace");
    await expect.poll(text).toBe("开始段落第三条结尾落点");

    const preview = page.locator("[data-block-drag-preview]");
    const guide = page.locator("[data-block-drop-guide]");
    const grip = page.locator("main .latent-row-chrome .latent-drag-handle").first();
    const tip = page.locator(".row-action-tip[role=tooltip]");
    // Modifier picks must never promote a list item to its entire wrapper.
    const pick = (label) => row(label).click({ modifiers: [mod.slice(0, -1), "Shift"] });
    const sliceText = () => editor.evaluate((root) => {
      const slice = root.editor.state.selection.content().content;
      return slice.textBetween(0, slice.size);
    });
    for (const type of ["bulletList", "orderedList", "taskList"]) {
      const items = ["第一条", "第二条", "第三条"].map((s, i) => ({
        type: type === "taskList" ? "taskItem" : "listItem", attrs: { checked: i === 0 }, content: [para(s)],
      }));
      await set({ type: "doc", content: [para("开始"), { type, attrs: { start: 7 }, content: items }, para("结尾")] });
      const before = await read();
      await row("开始").click();
      await pick("第二条");
      await expect.poll(sliceText).toBe("第二条");
      await key("Backspace");
      await expect.poll(text).toBe("开始第一条第三条结尾");
      await key(mod + "z");
      await expect.poll(read).toEqual(before);
      await waitForPaint();
      await row("开始").click();
      await pick("第二条");
      await pick("第二条");
      await expect.poll(active).toBe("");
      await pick("第一条");
      await pick("第三条");
      await expect.poll(sliceText).toBe("第一条第三条");
      if (type === "taskList") {
        await key(mod + "Enter");
        await expect.poll(async () => (await read())[1].content.map((t) => t.attrs.checked))
          .toEqual([true, false, true]);
        await key(mod + "z");
        await expect.poll(read).toEqual(before);
        await row("开始").click();
        const checkbox = editor.locator("input[type=checkbox]").nth(1);
        await checkbox.click({ modifiers: [mod.slice(0, -1), "Shift"] });
        await expect.poll(sliceText).toBe("第二条");
        await expect(checkbox).not.toBeChecked();
        await key("Escape");
        await checkbox.click();
        await expect(checkbox).toBeChecked();
        await key(mod + "z");
        await expect.poll(read).toEqual(before);
      } else {
        await key("Backspace");
        await expect.poll(text).toBe("开始第二条结尾");
        await key(mod + "z");
        await expect.poll(read).toEqual(before);
      }
    }
    await set("<p>开始</p><ul><li>父行<ul><li>子一</li><li>子二</li><li>子三</li></ul></li><li>同级</li></ul><p>尾行</p>");
    const nestedBefore = await read();
    await row("开始").click();
    await pick("子二");
    await expect.poll(active).toBe("子二");
    await key("Backspace");
    await expect.poll(text).toBe("开始父行子一子三同级尾行");
    await key(mod + "z");
    await expect.poll(read).toEqual(nestedBefore);
    await waitForPaint();
    await row("开始").click();
    await pick("子一");
    await pick("子三");
    await expect.poll(active).toBe("子一子三");
    await key("Backspace");
    await expect.poll(text).toBe("开始父行子二同级尾行");
    await key(mod + "z");
    await expect.poll(read).toEqual(nestedBefore);
    await set();
    const markBefore = await read();
    const pickAlternates = async () => {
      await row("开始").click();
      await pick("第一条");
      await pick("第三条");
      await expect.poll(active).toBe("第一条第三条");
    };
    await pickAlternates();
    await key(mod + "b");
    await expect(editor.locator("strong")).toHaveText(["第一条", "第三条"]);
    await expect.poll(active).toBe("第一条第三条");
    await key(mod + "z");
    await expect.poll(read).toEqual(markBefore);
    await pickAlternates();
    await editor.evaluate((root) => {
      const data = new DataTransfer();
      data.setData("text/plain", "替换");
      root.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect.poll(text).toBe("开始段落第二条替换结尾落点");
    await key(mod + "z");
    await expect.poll(read).toEqual(markBefore);
    await pickAlternates();
    await key(mod + "d");
    await expect.poll(active).toBe("第一条第三条");
    await expect.poll(text).toBe("开始段落第一条第二条第三条第一条第三条结尾落点");
    await key(mod + "z");
    await expect.poll(read).toEqual(markBefore);
    await set();
    const beforePick = await read();
    await select("第一条", "第三条");
    await pick("第二条");
    await expect.poll(active).toBe("第一条第三条");
    await pick("第二条");
    await expect.poll(active).toBe("第一条第二条第三条");
    await pick("第二条");
    await pick("段落");
    await expect.poll(active).toBe("段落第一条第三条");
    await key(mod + "/");
    await expect(menu).toContainText(/3 (blocks selected|个内容块)/);
    await menu.getByRole("menuitem", { name: /^(Color|颜色)$/ }).hover();
    await swatch.click();
    await expect(editor.locator("[data-block-color=blue]")).toHaveText(["段落", "第一条", "第三条"]);
    await expect.poll(active).toBe("段落第一条第三条");
    await expect(editor).toBeFocused();
    const clipboard = await editor.evaluate((root) => {
      const data = new DataTransfer();
      root.dispatchEvent(new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }));
      return data.getData("text/html");
    });
    assert.ok(clipboard.includes("段落") && clipboard.includes("第一条") && clipboard.includes("第三条"));
    assert.ok(!clipboard.includes("第二条"));
    const pickY = await center("第三条");
    const pickX = await leftOf(editor);
    await mouse.move(pickX + 46, pickY, { steps: 8 });
    await expect.poll(async () => {
      const rect = await grip.boundingBox();
      return rect ? Math.abs(rect.y + rect.height / 2 - pickY) : Infinity;
    }).toBeLessThan(15);
    await grip.hover();
    await mouse.down();
    await mouse.move(pickX + 110, (await center("落点")) - 9, { steps: 10 });
    await expect(guide).toBeVisible();
    await expect(preview).toHaveText("段落第一条第三条");
    await mouse.up();
    await expect.poll(text).toBe("开始第二条结尾段落第一条第三条落点");
    await expect.poll(active).toBe("段落第一条第三条");
    await key("Backspace");
    await expect.poll(text).toBe("开始第二条结尾落点");
    await key(mod + "z");
    await expect.poll(active).not.toBe("段落第一条第三条");
    await expect.poll(text).toBe("开始第二条结尾段落第一条第三条落点");
    await key(mod + "z");
    await expect.poll(text).toBe("开始段落第一条第二条第三条结尾落点");
    await key(mod + "z");
    await expect.poll(read).toEqual(beforePick);

    const drag = async (timing) => {
      const left = await leftOf(editor),
        y = await center("第二条");
      await mouse.move(left + 42, y, { steps: 10 });
      await expect
        .poll(async () => {
          const rect = await grip.boundingBox();
          return rect ? Math.abs(rect.y + rect.height / 2 - y) : Infinity;
        })
        .toBeLessThan(16);
      await grip.hover();
      if (timing === "shown") await expect(tip).toBeVisible();
      await mouse.down();
      if (timing === "pending") {
        // Cross the grip's 360 ms hover delay with the button held still.
        // It must not open under pointer capture or intercept Escape.
        await page.waitForTimeout(460);
        assert.equal(await tip.count(), 0);
      }
      await mouse.move(left + 88, (await center("落点")) - 8, { steps: 10 });
      await expect(preview.locator(".ProseMirror > p")).toBeVisible();
      await expect(preview.locator("li")).toHaveText(["第一条", "第二条"]);
      await expect(guide).toBeVisible();
      await expect(tip).toBeHidden();
      assert.equal(await grip.getAttribute("aria-describedby"), null);
      assert.equal(await preview.textContent(), "段落第一条第二条");
      assert.equal(await preview.locator("[contenteditable],[data-block-id],iframe").count(), 0);
      const box = await guide.boundingBox();
      assert.equal(box.height, 4);
      assert.ok(Math.abs(box.width - (await editor.boundingBox()).width - 12) < 1);
    };
    for (const reducedMotion of ["no-preference", "reduce"]) {
      await page.emulateMedia({ reducedMotion });
      await set();
      const before = await read();
      await select("段落", "第二条");
      await expect.poll(active).toBe("段落第一条第二条");
      await editor.evaluate((root) => {
        const canvas = root.closest(".latent-page-canvas");
        // WebKit can emit a zero-length transitionrun in reduced motion.
        // Measure only actual color animations on the canvas.
        const events = (canvas.motionEvents = []);
        const record = (e) => {
          if (e.target !== canvas || e.propertyName !== "--editor-block-selection") return;
          for (const animation of canvas.getAnimations()) {
            if (animation.transitionProperty === e.propertyName)
              events.push(animation.effect.getTiming().duration);
          }
        };
        canvas.addEventListener("transitionrun", record);
        canvas.stopSampling = () => canvas.removeEventListener("transitionrun", record);
      });
      await drag("pending");
      await key("Escape");
      await mouse.up();
      await expect(preview).toHaveCount(0);
      await expect(guide).toHaveCount(0);
      await expect(menu).toBeHidden();
      assert.deepEqual(await read(), before);
      await expect.poll(active).toBe("段落第一条第二条");
      await drag("shown");
      await mouse.up();
      await expect.poll(text).toBe("开始第三条结尾段落第一条第二条落点");
      await expect.poll(active).toBe("段落第一条第二条");
      await expect(
        page.locator("[data-block-drop-old], [data-block-drop-guide], [data-block-drag-preview]"),
      ).toHaveCount(0);
      const transitions = await editor.evaluate((root) => {
        const canvas = root.closest(".latent-page-canvas");
        canvas.stopSampling();
        return canvas.motionEvents;
      });
      if (reducedMotion === "no-preference")
        assert.ok(
          transitions.some((ms) => Math.abs(ms - 140) < 1),
          String(transitions),
        );
      else
        assert.ok(
          transitions.every((ms) => ms < 1),
          String(transitions),
        );
      await key(mod + "z");
      await expect.poll(read).toEqual(before);
    }
    await page.emulateMedia({ reducedMotion: "no-preference" });

    // The adjacent add button uses the same hover delay. A stale tip
    // should never cover the picker or consume its first Escape.
    await set();
    const add = page.locator("main .latent-row-chrome .latent-row-add").first();
    const picker = page.locator(".slash-palette");
    await row("段落").click();
    await add.hover();
    await mouse.down();
    await page.waitForTimeout(460);
    assert.equal(await tip.count(), 0);
    await mouse.up();
    await expect(picker).toBeVisible();
    await expect(tip).toBeHidden();
    await key("Escape");
    await expect(picker).toBeHidden();
    await expect(editor).toBeFocused();

    // Chromium exposes actual IME operations. WebKit uses native event
    // replay so that our own timer and selection handling run in both.
    const cdp = browser.browserType().name() === "chromium" ? await context.newCDPSession(page) : null;
    const compose = async (commit, protectedRow) => {
      const marked = "ni'hao";
      const before = protectedRow && (await center(protectedRow));
      const checkDraft = async () => {
        if (!protectedRow) return;
        // A native Mac IME can drop an absolutely positioned paragraph
        // on commit. Also check the frame the user sees while choosing.
        const scratch = await editor.evaluate((root, candidate) => {
          const p = Array.from(root.querySelectorAll("p")).find((el) => el.textContent?.endsWith(candidate));
          const draft = p?.closest("li") || p;
          if (!draft) return null;
          const style = getComputedStyle(draft);
          return [
            style.position === "absolute",
            draft.getBoundingClientRect().height,
            style.opacity,
            !draft.matches("ol > li") || style.counterIncrement === "list-item 0",
          ];
        }, marked);
        assert.deepEqual(scratch, [false, 0, "0", true]);
        assert.equal(await center(protectedRow), before);
      };
      const event = (type, data = "") =>
        editor.evaluate(
          (el, [type, data]) => {
            el.dispatchEvent(new CompositionEvent(type, { bubbles: true, data }));
          },
          [type, data],
        );
      if (cdp) {
        const mark = (text) =>
          cdp.send("Input.imeSetComposition", {
            text,
            selectionStart: text.length,
            selectionEnd: text.length,
          });
        await mark("n");
        await mark(marked);
        await checkDraft();
        if (commit) await cdp.send("Input.insertText", { text: commit });
        else await mark("");
      } else {
        await event("compositionstart");
        await page.keyboard.insertText(marked);
        await checkDraft();
        for (let i = 0; i < marked.length; i++) await key(commit ? "Shift+ArrowLeft" : "Backspace");
        if (commit) await page.keyboard.insertText(commit);
        await event("compositionend", commit);
      }
      await waitForPaint();
    };
    const bounds = () =>
      editor.evaluate((root) => {
        const { anchor, head } = root.editor.state.selection;
        return [anchor, head];
      });
    await set();
    const prose = await read();
    await select("结尾", "第二条");
    const reverse = await bounds();
    assert.ok(reverse[0] > reverse[1]);
    await compose("");
    await expect.poll(read).toEqual(prose);
    await expect.poll(bounds).toEqual(reverse);
    await expect.poll(active).toBe("第二条第三条结尾");
    await compose("你好");
    await expect.poll(text).toBe("开始段落第一条你好落点");
    await key(mod + "z");
    await expect.poll(read).toEqual(prose);
    await key(mod + "Shift+z");
    await expect.poll(text).toBe("开始段落第一条你好落点");
    await set(sample.replace("<ul>", "<table><tr><td><p>表格</p></td><td><p>内容</p></td></tr></table><ul>"));
    const mixed = await read();
    await select("第一条", "段落");
    const protectedBounds = await bounds();
    await expect(editor.locator("table")).toHaveCount(1);
    await compose("你好", "段落");
    await expect.poll(bounds).toEqual(protectedBounds);
    await expect.poll(read).toEqual(mixed);
    await key("Backspace");
    await expect.poll(text).toBe("开始第二条第三条结尾落点");
    await key(mod + "z");
    await expect.poll(read).toEqual(mixed);
    await set(
      '<ol start="3"><li>第一项</li><li>第二项</li><li>第三项</li></ol><table><tr><td>表格</td></tr></table><p>结束</p><p>落点</p>',
    );
    const numbered = await read();
    for (const start of ["第一项", "第二项"]) {
      await select(start, "结束");
      const points = await bounds();
      await compose("你好", start);
      await expect.poll(bounds).toEqual(points);
      await expect.poll(read).toEqual(numbered);
    }
    // A hidden panel and a closed toggle must survive both native text
    // events and IME confirmation. Only explicit block commands remove them.
    const panel = (label) => ({
      type: "tabPanel",
      attrs: { label, tabId: label },
      content: [para(label + "的内容")],
    });
    const containers = [
      { type: "tabSet", content: [panel("当前"), panel("其他")] },
      {
        type: "toggle",
        attrs: { titleFirst: true, open: false },
        content: [para("折叠标题"), para("隐藏内容")],
      },
      { type: "callout", content: [para("提示内容")] },
      { type: "codeBlock", content: [{ type: "text", text: "example" }] },
    ];
    for (const node of containers) {
      await set({ type: "doc", content: [para("首行"), para("开始"), node, para("结束"), para("末行")] });
      const before = await read();
      await select("结束", "开始");
      const points = await bounds();
      assert.ok(points[0] > points[1]);
      await page.keyboard.insertText("m");
      await expect.poll(read).toEqual(before);
      await compose("你好", "开始");
      await expect.poll(bounds).toEqual(points);
      await expect.poll(read).toEqual(before);
      await key("Backspace");
      await expect.poll(text).toBe("首行末行");
      await key(mod + "z");
      await expect.poll(read).toEqual(before);
    }
    await set();
    await pickAlternates();
    const separated = await read();
    await page.keyboard.insertText("z");
    await expect.poll(read).toEqual(separated);
    await compose("你好", "第三条");
    await expect.poll(active).toBe("第一条第三条");
    await expect.poll(read).toEqual(separated);
    const cut = await editor.evaluate((root) => {
      const data = new DataTransfer();
      root.dispatchEvent(new ClipboardEvent("cut", { clipboardData: data, bubbles: true, cancelable: true }));
      return data.getData("text/html");
    });
    assert.ok(cut.includes("第一条") && cut.includes("第三条") && !cut.includes("第二条"));
    await expect.poll(text).toBe("开始段落第二条结尾落点");
    await key(mod + "z");
    await expect.poll(read).toEqual(separated);
    await cdp?.detach();

    // Opening a newly inserted picker is intentional. Rebuilding it when a
    // selection moves or comes back from undo must leave the keyboard with
    // the editor, even when the linked database UI is lazily loaded.
    const pickers = [
      ["setPdfPreview", "pdfPreview", "[data-pdf-preview]"],
      ["setMapBlock", "mapBlock", "[data-map-block]"],
      ["setPageEmbed", "pageEmbed", "[data-page-embed]"],
      ["setLinkedDatabase", "linkedDatabase", "[data-linked-database]"],
    ];
    for (const [command, type, selector] of pickers) {
      await set("<p>开始</p><p></p>");
      await editor.evaluate((root) => root.editor.commands.focus("end"));
      await expect(editor).toBeFocused();
      await editor.evaluate((root, name) => root.editor.chain().focus()[name]().run(), command);
      const field = editor.locator(selector + " input").first();
      await expect(field).toBeFocused();
      await set({ type: "doc", content: [
        para("首行"), para("前面"), { type }, para("后面"), para("落点"), para("末行"),
      ] });
      await expect(field).toBeVisible();
      const before = await read();
      await select("后面", "前面");
      const y = await center("前面");
      const x = await leftOf(editor);
      await mouse.move(x + 30, y);
      await expect.poll(async () => {
        const b = await grip.boundingBox();
        return b ? Math.abs(b.y + b.height / 2 - y) : Infinity;
      }).toBeLessThan(15);
      await grip.hover();
      await mouse.down();
      await mouse.move(x + 50, (await center("末行")) - 8, { steps: 12 });
      await expect(guide).toBeVisible();
      await mouse.up();
      const moved = [before[0], before[4], ...before.slice(1, 4), before[5]];
      await expect.poll(read).toEqual(moved);
      await expect(field).toBeVisible();
      await waitForPaint();
      await expect(editor).toBeFocused();
      await key("Backspace");
      await expect.poll(read).toEqual([before[0], before[4], before[5]]);
      await key(mod + "z");
      await expect.poll(read).toEqual(moved);
      await expect(field).toBeVisible();
      await expect(editor).toBeFocused();
      await key(mod + "z");
      await expect.poll(read).toEqual(before);
    }

    // One group across opaque node views and a partial list. Re-enter the
    // first row from below, crossing the thumbnail's hover controls.
    await page.setViewportSize({ width: 1512, height: 1340 });
    const item = (text) => ({ type: "listItem", content: [para(text)] });
    const cell = (text) => ({ type: "tableCell", content: [para(text)] });
    const content = [
      para("首行"),
      para("资料清单"),
      { type: "image", attrs: { src: "/globe.svg", alt: "配图", width: 12 } },
      {
        type: "bookmark",
        attrs: {
          title: "课程资料",
          url: "https://example.org/",
          host: "example.org",
          description: "实验记录与试验结果。",
        },
      },
      {
        type: "xPost",
        attrs: { author: "研究室", url: "https://x.com/jarvis_demo/status/12345678901234567" },
        content: [para("帖子中的内容"), para("配图说明")],
      },
      {
        type: "chatShare",
        attrs: {
          title: "实验设计",
          url: "https://chatgpt.com/share/01234567-1234-4123-a012-123456789abc",
          messages: 1,
        },
        content: [para("对话摘录")],
      },
      { type: "table", content: [{ type: "tableRow", content: [cell("温度"), cell("湿度")] }] },
      { type: "bulletList", content: [item("第一项"), item("保留项")] },
      para("落点"),
      para("末行"),
    ];
    const types = content.slice(1, 8).map((node) => node.type);
    const selectedTypes = () =>
      editor.evaluate((root) =>
        root.editor.state.selection.content().content.content.map((node) => node.type.name),
      );
    await page.route("**/api/link-preview*", (route) => route.abort());
    await set({ type: "doc", content });
    const picture = editor.locator("[data-image-figure]");
    await expect(picture).toHaveAttribute("data-side-tools", "");
    const all = await read();
    const x = (await leftOf(editor)) + 42;
    const hoverFirst = async () => {
      const y = await center("资料清单");
      await mouse.move(x, y, { steps: 12 });
      await expect
        .poll(async () => {
          const rect = await grip.boundingBox();
          return rect ? Math.abs(rect.y + rect.height / 2 - y) : Infinity;
        })
        .toBeLessThan(12);
    };
    // Select seven unrelated node views one at a time. A link/embedded
    // control must not open a window or turn this into native text selection.
    await row("首行").click();
    const points = [
      picture.locator("img").first(), editor.locator("[data-chat-share]").first(),
      row("课程资料"), row("湿度"), row("资料清单"),
      editor.locator("[data-x-post]").first(), row("第一项"),
    ];
    const pageCount = context.pages().length;
    for (const [index, target] of points.entries()) {
      await target.click({ modifiers: [mod.slice(0, -1), "Shift"] });
      await expect.poll(async () => (await selectedTypes()).length).toBe(index + 1);
    }
    await expect.poll(selectedTypes).toEqual(types);
    assert.equal(context.pages().length, pageCount);
    await pick("课程资料");
    await pick("资料清单");
    await expect.poll(selectedTypes).toEqual(["image", "xPost", "chatShare", "table", "bulletList"]);
    await key("Backspace");
    await expect.poll(read).toEqual([all[0], all[1], all[3], { ...all[7], content: [all[7].content[1]] }, ...all.slice(8)]);
    await key(mod + "z");
    await expect.poll(read).toEqual(all);
    await waitForPaint();
    await picture.hover();
    await expect(picture.locator(".media-buttons")).toHaveCSS("opacity", "1");
    await hoverFirst();
    await select("资料清单", "第一项");
    await expect.poll(selectedTypes).toEqual(types);
    await key(mod + "/");
    await expect(menu).toContainText(/7 (blocks selected|个内容块)/);
    await key("Escape");
    await expect(editor).toBeFocused();
    for (const card of await editor.locator(".x-post-card").all()) {
      await expect(card).toHaveCSS("outline-style", "none");
    }
    await hoverFirst();
    await grip.hover();
    await mouse.down();
    await mouse.move(x + 48, (await center("末行")) - 9, { steps: 18 });
    await expect(guide).toBeVisible();
    for (const part of ["[data-image-block]", "[data-x-post]", "[data-chat-share]", "table", "li"]) {
      await expect(preview.locator(part)).toHaveCount(1);
    }
    await expect(
      preview.locator("iframe,[contenteditable],[data-block-id],.media-buttons,.latent-image-resize"),
    ).toHaveCount(0);
    await mouse.up();
    await expect(preview).toHaveCount(0);
    await expect.poll(selectedTypes).toEqual(types);
    await expect
      .poll(async () => (await read()).slice(3, -1))
      .toEqual([...all.slice(1, 7), { ...all[7], content: [all[7].content[0]] }]);
    await key(mod + "z");
    await expect.poll(read).toEqual(all);
    await select("第一项", "资料清单");
    await key("Backspace");
    await expect.poll(text).toBe("首行保留项落点末行");
    await key(mod + "z");
    await expect.poll(read).toEqual(all);
    await select("资料清单", "第一项");
    await key(mod + "d");
    await expect.poll(selectedTypes).toEqual(types);
    await expect(editor.locator("[data-chat-share]")).toHaveCount(2);
    await expect(editor.locator("table")).toHaveCount(2);
    await key(mod + "z");
    await expect.poll(read).toEqual(all);
    await page.setViewportSize({ width: 1512, height: 1040 });

    await set(Array.from({ length: 450 }, (_, i) => "<p>行" + i + "</p>").join(""));
    const left = await leftOf(editor);
    await mouse.move(left - 90, await center("行5"));
    await mouse.down();
    await mouse.move(left + 120, 900, { steps: 6 });
    const fills = page.locator(".block-marquee > div + div");
    await expect(fills.first()).toBeVisible();
    await editor.evaluate((root) => {
      root.closest(".workspace-main").scrollTop = 5200;
    });
    await expect.poll(() => fills.count()).toBeGreaterThan(20);
    assert.ok((await fills.count()) < 45);
    await mouse.up();
    const selected = editor.locator(".latent-block-selected");
    await expect.poll(() => selected.count()).toBeGreaterThan(120);
    await expect(selected.first()).toHaveText("行5");
    await expect(page.locator(".block-marquee")).toHaveCount(0);
    assert.deepEqual(errors, []);
    return {
      groupComposition: cdp ? "native-api" : "event-replay",
      rowPicks: true,
      firstPageQuickRelease: true,
      reverseMenu: true,
      keyboardAndIndent: true,
      menuMoveAndDelete: true,
      groupColor: true,
      dragAndUndo: true,
      gripTipWhileHeld: true,
      crossTypeDrag: types.length,
      pickerFocus: pickers.length,
      protectedContainers: containers.length,
      reducedMotion: true,
      scrollRows: await selected.count(),
    };
  } finally {
    await context.close();
  }
}
