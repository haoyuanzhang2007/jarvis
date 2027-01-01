import assert from "node:assert/strict";
import { expect } from "@playwright/test";

// Receiving HTTP 200 is insufficient: a streamed response may still be
// interrupted by the navigation. Check the completed write and the page.
async function checkTitleReload(page, modifier) {
  const title = page.locator("textarea.latent-page-title").first();
  const original = await title.inputValue();
  const events = [];
  const rename = req => req.method() === "PATCH" && req.url().endsWith("/api/desktop/document");
  const start = req => {
    if (rename(req)) events.push("save");
    if (req.isNavigationRequest() && req.frame() === page.mainFrame()) events.push("reload");
  };
  const finish = req => { if (rename(req)) events.push("ack"); };
  page.on("request", start);
  page.on("requestfinished", finish);
  try {
    await title.click();
    // Exercise the unconfirmed pause and cancellation independently of blur.
    const compose = (type, data) => title.evaluate((el, [type, data]) => {
      el.dispatchEvent(new CompositionEvent(type, { bubbles: true, data }));
    }, [type, data]);
    const current = page.locator('[data-testid="page-title-bar"] [aria-current="page"] > span.truncate').first();
    const printTitle = page.locator("h1[data-print-title]").first();
    const previous = await current.innerText();
    const stableHeader = async () => {
      await expect(current).toHaveText(previous);
      await expect(printTitle).toHaveAttribute("data-print-title", original);
    };
    await compose("compositionstart", "");
    await title.fill("mei'tuan");
    await page.waitForTimeout(800);
    assert.deepEqual(events, [], "A composition pause must not save pinyin");
    await expect(title).toHaveValue("mei'tuan");
    await stableHeader();
    await title.fill(original);
    await compose("compositionend", "");
    await stableHeader();
    await compose("compositionstart", "");
    await title.fill("ni'hao");
    await stableHeader();
    await title.fill("你好 · 保持焦点");
    await compose("compositionend", "你好 · 保持焦点");
    await expect(current).toHaveText("你好 · 保持焦点");
    await expect(printTitle).toHaveAttribute("data-print-title", "你好 · 保持焦点");
    await expect.poll(() => events).toEqual(["save", "ack"]);
    await expect(title).toBeFocused();
    await expect(title).toHaveValue("你好 · 保持焦点");
    await expect(page.locator("[data-tab-id]").filter({ hasText: "你好 · 保持焦点" }).first()).toBeVisible();
    await expect(title).toBeFocused();
    for (const value of ["美团 · 校园招聘", original]) {
      events.length = 0;
      await title.fill(value);
      if (value === original) await title.press("Enter");
      await Promise.all([
        page.waitForEvent("domcontentloaded", { timeout: 15_000 }),
        page.keyboard.press(modifier + "+r"),
      ]);
      await expect(title).toHaveValue(value);
      await expect(page.locator("main .ProseMirror[contenteditable=true]").first()).toBeVisible();
      assert.deepEqual(events, ["save", "ack", "reload"]);
    }
  } finally {
    page.off("request", start);
    page.off("requestfinished", finish);
  }
}

// Reuse one real bookmark, then verify exact content and identity across
// heterogeneous moves. Only seed data through the API, use pointer/keys to edit.
async function checkBlockGroup(page, editor, modifier) {
  await page.setViewportSize({ width: 1512, height: 1400 });
  const read = () => editor.evaluate(root => root.editor.getJSON().content);
  const bookmark = (await read()).find(node => node.type === "bookmark");
  assert.ok(bookmark);
  const paragraph = text => ({ type: "paragraph", content: [{ type: "text", text }] });
  const content = [
    paragraph("Before"), paragraph("Introduction"),
    { type: "image", attrs: { src: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='60'%3E%3C/svg%3E" } },
    { type: "xPost", attrs: { url: "https://x.com/example/status/1234567890" },
      content: [paragraph("First paragraph"), paragraph("第二段")] },
    { type: "table", content: [{ type: "tableRow",
      content: ["A","B"].map(t => ({ type: "tableCell", content: [paragraph(t)] })) }] },
    bookmark, paragraph("Destination"), paragraph("After"),
  ];
  await editor.evaluate((root, content) => root.editor.commands.setContent({ type: "doc", content }), content);
  const rows = editor.locator(":scope > *");
  await expect(rows).toHaveCount(content.length);
  await expect(editor.locator(".latent-bookmark")).toBeVisible();
  // Undo can still be animating rows when the document already matches.
  // Measure stationary targets, without disabling or shortening the motion.
  const settle = () => editor.evaluate(async root => {
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    const animations = Array.from(root.children).flatMap(row => row.getAnimations());
    await Promise.allSettled(animations.filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime))
      .map(a => a.finished));
  });
  await settle();
  const initial = await read();
  const left = (await editor.boundingBox()).x;
  const mid = async i => {
    const box = await rows.nth(i).boundingBox();
    return box.y + box.height / 2;
  };
  const select = async (start = 1, end = 5) => {
    await settle();
    await page.mouse.move(left - 90, await mid(start) - 3);
    await page.mouse.down();
    await page.mouse.move(left + 120, await mid(end) + 3, { steps: 12 });
    await page.mouse.up();
    await expect(editor.locator(":scope > .latent-block-selected")).toHaveCount(end - start + 1);
  };
  // In Chromium the caret position at or below the midpoint of an
  // image can resolve after it. Assert the grip itself, not just the group.
  for (const [index, fraction] of [[2, 0.5], [2, 0.8], [3, 0.5], [4, 0.5]]) {
    await select();
    const row = await rows.nth(index).boundingBox();
    await page.mouse.move(left + 40, row.y + row.height * fraction, { steps: 16 });
    const grip = page.locator("main .latent-row-chrome .latent-drag-handle").first();
    await expect.poll(async () => {
      const handle = await grip.boundingBox(), block = await rows.nth(index).boundingBox();
      if (!handle) return false;
      const y = handle.y + handle.height / 2;
      return y >= block.y && y <= block.y + block.height;
    }).toBe(true);
    await grip.hover();
    await page.mouse.down();
    await page.mouse.move(left + 80, await mid(6) + 9, { steps: 12 });
    await expect(page.locator("[data-block-drag-preview] .latent-bookmark")).toBeVisible();
    await page.mouse.up();
    await expect.poll(read).toEqual([initial[0], initial[6], ...initial.slice(1, 6), initial[7]]);
    await page.keyboard.press(modifier + "+z");
    await expect.poll(read).toEqual(initial);
  }
  await select();
  await page.keyboard.press("Backspace");
  await expect.poll(read).toEqual([initial[0], ...initial.slice(6)]);
  await page.keyboard.press(modifier + "+z");
  await expect.poll(read).toEqual(initial);

  // A freshly mounted card must remain selected as a unit. WebKit may
  // normalize its DOM range to the card's first editable child on release.
  await select(3, 3);
  await page.mouse.move(left + 40, await mid(3), { steps: 14 });
  const grip = page.locator("main .latent-row-chrome .latent-drag-handle").first();
  await grip.hover();
  await page.mouse.down();
  await page.mouse.move(left + 80, await mid(6) + 9, { steps: 12 });
  await expect(page.locator("[data-block-drag-preview] .node-xPost")).toBeVisible();
  await page.mouse.up();
  await settle();
  await expect(rows.nth(6)).toHaveClass(/latent-block-selected/);
  await page.keyboard.press("Backspace");
  await expect.poll(read).toEqual(initial.filter((_, i) => i !== 3));
  await page.keyboard.press(modifier + "+z");
  await expect.poll(read).toEqual([...initial.slice(0, 3), ...initial.slice(4, 7), initial[3], initial[7]]);
}

// Run with a disposable database. Exercise the actual paste menu and saves,
// holding back one request to force an unrelated edit while the menu is open.
export async function checkBookmarks(browser, url) {
  const context = await browser.newContext({ locale: "en-US", viewport: { width: 1300, height: 860 } });
  const page = await context.newPage();
  const errors = [];
  const requests = [];
  const release = new Map();
  const first = "https://example.org/one#anchor";
  const second = "https://example.org/two";
  const stale = "https://example.org/slow";
  const replacement = "https://example.org/new";
  const file = "/api/files/wsbenchmark0001/thumbnail.webp";
  const editor = page.locator("main .ProseMirror[contenteditable=true]").first();
  const cards = editor.locator(".latent-bookmark-card");
  const bookmark = page.locator(".paste-link-menu").getByRole("option", { name: "Bookmark" });
  const ctrl = process.platform === "darwin" ? "Meta" : "Control";

  async function pasteText(text) {
    const reads = await editor.evaluate((root, value) => {
      const data = new DataTransfer();
      data.setData("text/plain", value);
      // A slow native clipboard can stop serving data after its first
      // format lookup. Even an HTML miss spends that read.
      const get = data.getData.bind(data);
      const formats = [];
      data.getData = type => {
        formats.push(type);
        return formats.length === 1 ? get(type) : "";
      };
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: data });
      root.dispatchEvent(event);
      return formats;
    }, text);
    assert.deepEqual(reads, ["text/plain"]);
  }
  async function paste(text) {
    await pasteText(text);
    await expect(bookmark, `Paste menu for ${text}`).toBeVisible();
  }
  const mock = async (route) => {
    const target = route.request().postDataJSON().url;
    const refresh = target === first && requests.includes(first);
    requests.push(target);
    if (target === stale || target === first) {
      await new Promise((resume) => release.set(target, resume));
    }
    const name = refresh
      ? "Research updated"
      : target === first
        ? "Research 索引"
        : target === replacement
          ? "Revised"
          : "Read later";
    await route.fulfill({
      contentType: "application/x-ndjson",
      body:
        JSON.stringify({ title: name, description: "A short summary." }) +
        "\n" +
        JSON.stringify(target === first && !refresh ? { image: file, icon: file } : {}) +
        "\n",
    });
  };
  try {
    page.on("pageerror", (error) => errors.push(error.name));
    await context.route("**/api/import/bookmark", mock);
    await context.route("**" + file, (route) =>
      route.fulfill({
        contentType: "image/webp",
        body: Buffer.from("UklGRiQAAABXRUJQVlA4TBcAAAAvY8APAAdQxN41s/8BICH8v69E9D/1AQA=", "base64"),
      }),
    );
    await page.goto(url + "/w/personal/fieldstart", { waitUntil: "networkidle" });
    await editor.locator("p").first().click();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowRight" : "End");
    await page.keyboard.press("Shift+ArrowLeft");
    const snapshot = () => editor.evaluate(root => {
      const { doc, selection } = root.editor.state;
      return [doc.toJSON(), selection.anchor, selection.head, root === document.activeElement];
    });
    await expect.poll(async () => {
      const [, anchor, head] = await snapshot();
      return anchor - head;
    }).toBe(1);
    const original = await snapshot();
    await pasteText("");
    await expect(page.getByText("Couldn’t read the text. Copy it again and paste.")).toBeVisible();
    assert.deepEqual(await snapshot(), original);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    // A visually empty line can still have a space after the caret.
    const leaveSpace = async () => {
      await page.keyboard.insertText(" ");
      await page.keyboard.press("ArrowLeft");
    };
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.press("ArrowLeft");
    await leaveSpace();
    await paste(first);
    const popup = page.locator(".paste-link-menu");
    await expect(popup.getByRole("option")).toHaveText(["Mention", "URL", "Bookmark"]);
    await expect(popup.locator("[role=option] svg")).toHaveCount(0);
    await expect(editor).toBeFocused();
    assert.equal(requests.length, 0, "Plain paste must not contact a remote site");
    await bookmark.click();
    await expect.poll(() => release.has(first)).toBe(true);
    const provisional = cards.first();
    await expect(provisional).toHaveAttribute("aria-busy", "true");
    await expect(provisional.locator(".latent-bookmark-title")).toHaveText("example.org");
    await expect(provisional.locator(".latent-bookmark-host")).toHaveText(first);
    await expect(provisional.locator(".latent-bookmark-host svg")).toHaveCount(0);
    await paste(second + "\r\n");
    release.get(first)();
    release.delete(first);
    await expect(cards.first()).toContainText("Research 索引");
    await expect(provisional).not.toHaveAttribute("aria-busy", "true");
    await expect(bookmark).toBeVisible();
    await bookmark.click();
    await expect(cards.nth(1)).toContainText("Read later");
    await expect(cards.first().locator("a")).toHaveAttribute("href", first);
    await expect(cards.first().locator(".latent-bookmark-image")).toBeVisible();
    await expect(cards.nth(1).locator("img")).toHaveCount(0);
    await expect(cards.nth(1).locator(".latent-bookmark-site")).toBeEmpty();
    await expect(cards.nth(1).locator(".latent-bookmark-site")).toBeHidden();
    await expect.poll(() => cards.first().locator(".latent-bookmark-site").evaluate(el => el.offsetHeight)).toBe(21);
    for (const index of [0, 1]) {
      const layout = await cards.nth(index).evaluate((card) => {
        const rect = (selector) => card.querySelector(selector).getBoundingClientRect();
        const site = rect(".latent-bookmark-site");
        const title = rect(".latent-bookmark-title");
        const summary = rect(".latent-bookmark-desc");
        const address = rect(".latent-bookmark-host");
        const expectedTop = site.height ? 47 : 20;
        return Math.abs(title.top - card.getBoundingClientRect().top - expectedTop) < 1 &&
          site.bottom <= title.top && title.bottom <= summary.top && summary.bottom <= address.top &&
          site.left === title.left && title.left === address.left && title.left === summary.left;
      });
      assert.ok(layout, "Site icon, title and URL should stack on one left edge");
    }

    // Match the desktop editor. The last card owns block shortcuts, including
    // after an async preview. Editing can be dismissed without losing a card.
    const selectedCard = editor.locator(".node-bookmark.latent-block-selected");
    await expect(selectedCard).toContainText("Read later");
    await page.keyboard.press(ctrl + "+d");
    await expect(cards).toHaveCount(3);
    await expect(selectedCard).toContainText("Read later");
    await page.keyboard.press("Enter");
    const field = page.locator(".latent-bookmark-field");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("");
    await field.press("Escape");
    await expect(field).toHaveCount(0);
    await expect(editor).toBeFocused();
    await page.keyboard.press(ctrl + "+z");
    await expect(cards).toHaveCount(2);
    // The automatic preview is part of the conversion's Undo/Redo.
    await page.keyboard.press(ctrl + "+z");
    await expect(cards).toHaveCount(1);
    await page.keyboard.press(ctrl + "+Shift+z");
    await expect(cards.nth(1)).toContainText("Read later");
    await paste(stale);
    await bookmark.click();
    await expect.poll(() => release.has(stale)).toBe(true);
    await expect(cards.nth(2).locator(".latent-bookmark-title")).toHaveText("example.org");
    // Playwright considers a fully transparent button visible. Confirm the
    // rendered toolbar itself before trying to click one of its controls.
    const controls = cards.nth(2).locator(".latent-bookmark-actions");
    await page.mouse.move(5, 5);
    await expect(controls).toHaveCSS("opacity", "0");
    await expect(controls).toHaveCSS("pointer-events", "none");
    await cards.nth(2).hover();
    await expect(controls).toHaveCSS("opacity", "1");
    await expect(controls).toHaveCSS("pointer-events", "auto");
    await page.mouse.move(5, 5);
    await expect(controls).toHaveCSS("opacity", "0");
    await controls.getByRole("button", { name: "Edit link" }).focus();
    await expect(controls).toHaveCSS("opacity", "1");
    await cards.nth(2).getByRole("button", { name: "Edit link" }).click();
    await expect(field).toHaveValue(stale);
    await field.fill(replacement);
    await field.press("Enter");
    await expect(cards.nth(2)).toContainText("Revised");
    release.get(stale)();
    await page.keyboard.insertText("Continue editing");
    await expect(editor).toContainText("Continue editing");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.type("## ");
    await page.keyboard.insertText("申请记录");
    await page.keyboard.press("Enter");
    const heading = editor.locator("h2").filter({ hasText: "申请记录" });
    await expect(heading).toHaveCount(1);
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.type("/");
    const hint = page.locator(".slash-typing");
    await expect(hint).toContainText("Type to search");
    assert.ok(await hint.evaluate(el => el.scrollWidth <= el.clientWidth), "Clipped slash hint");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Delete");
    await page.keyboard.type("---");
    await page.keyboard.insertText("After divider");
    const body = editor.locator("h2 + hr + p").filter({ hasText: "After divider" });
    await expect(body).toHaveCount(1);
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("## ");
    await page.keyboard.insertText("软换行");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("Caption");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("---");
    await page.keyboard.insertText("Last line");
    const last = editor.locator("h2 + p + hr + p").filter({ hasText: "Last line" });
    await expect(last).toHaveCount(1);
    await expect
      .poll(async () =>
        page.evaluate(async () => {
          const response = await fetch("/api/desktop/document", {
            headers: { "x-latent-workspace": "wsbenchmark0001", "x-latent-page": "fieldstart" },
          });
          return JSON.stringify((await response.json()).content);
        }),
      )
      .toContain("Last line");
    // Repeated mounts used to occasionally leave the page on an error
    // boundary. Wait for the live editor, not the server-rendered preview.
    for (let attempt = 0; attempt < 3; attempt++) {
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(editor).toBeVisible({ timeout: 15_000 });
      await expect(heading).toHaveCount(1);
      await expect(body).toHaveCount(1);
      await expect(last).toHaveCount(1);
      await expect(cards).toHaveCount(3);
    }
    await expect(cards.nth(2)).toContainText("Revised");
    await expect(cards.nth(2).locator("a")).toHaveAttribute("href", replacement);
    await expect(cards.first().locator(".latent-bookmark-image")).toBeVisible();
    assert.deepEqual(requests, [first, second, stale, replacement]);
    // A native paragraph insertion may bypass the keymap just after the IME
    // commits. The previous heading must survive editing and reloading.
    await last.click();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowRight" : "End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("## ");
    await page.keyboard.insertText("普通回车");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("下一行");
    const regular = editor.locator("h2").filter({ hasText: "普通回车" });
    const next = editor.locator("h2 + p").filter({ hasText: "下一行" });
    await expect(regular).toHaveCount(1);
    await expect(next).toHaveCount(1);
    await page.keyboard.press("Enter");
    await page.keyboard.type("## ");
    await expect(editor.locator("h2").last()).toHaveText("");
    await editor.evaluate(root => root.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })));
    // Replay the two mutations observed in the native macOS input method.
    // Directly inserting Chinese text never exercises the block replacement.
    await page.keyboard.insertText("mei'tuan");
    const title = editor.locator("h2").filter({ hasText: "mei'tuan" });
    const blockId = await title.getAttribute("data-block-id");
    assert.ok(blockId);
    await title.evaluate(node => {
      const temp = document.createElement("p");
      temp.append(document.createElement("br"), document.createElement("br"));
      node.replaceWith(temp);
      window.getSelection().collapse(temp, 0);
    });
    const restored = editor.locator('h2[data-block-id="' + blockId + '"]');
    await expect(restored).toHaveText("");
    await page.keyboard.insertText("实习项目");
    const committed = editor.locator("h2").filter({ hasText: "实习项目" });
    await expect(committed).toHaveAttribute("data-block-id", blockId);
    await editor.evaluate(root => {
      root.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "实习项目" }));
    });
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("普通正文");
    const plain = editor.locator("h2 + p").filter({ hasText: "普通正文" });
    await expect(plain).toHaveCount(1);
    await page.keyboard.press("Enter");
    const address = "https://example.org/jobs#campus";
    await paste(address);
    // A second paste via a native menu need not send a keydown first.
    // Keep the caret in the editor, including when three choices become two.
    const choices = page.locator(".paste-link-menu [role=listbox]");
    const checkChoice = async (name) => {
      const selected = choices.getByRole("option", { selected: true });
      await expect(selected).toHaveText(name);
      await expect(editor).toBeFocused();
      const listId = await choices.getAttribute("id");
      const optionId = await selected.getAttribute("id");
      assert.ok(listId && optionId);
      await expect(choices).toHaveAttribute("aria-activedescendant", optionId);
      await expect(editor).toHaveAttribute("aria-controls", listId);
      await expect(editor).toHaveAttribute("aria-activedescendant", optionId);
    };
    await checkChoice("Mention");
    await page.keyboard.press("ArrowUp");
    await checkChoice("Bookmark");
    const adjacent = "https://example.org/adjacent";
    await pasteText(adjacent);
    await expect(choices.getByRole("option")).toHaveCount(2);
    await checkChoice("Mention");
    await page.keyboard.press("ArrowDown");
    await checkChoice("URL");
    await page.keyboard.press("Escape");
    await expect(choices).toHaveCount(0);
    await expect(editor).not.toHaveAttribute("aria-activedescendant", /.+/);
    await expect(editor).not.toHaveAttribute("aria-controls", /.+/);
    const inline = editor.locator('a[href="' + adjacent + '"]');
    await expect(inline).toHaveCount(1);
    await page.keyboard.press(ctrl + "+z");
    await expect(inline).toHaveCount(0);
    const link = editor.locator('p a[href="' + address + '"]');
    await expect(link).toHaveCount(1);
    await expect.poll(async () => page.evaluate(async () => {
      const response = await fetch("/api/desktop/document", {
        headers: { "x-latent-workspace": "wsbenchmark0001", "x-latent-page": "fieldstart" },
      });
      return JSON.stringify((await response.json()).content);
    })).toContain(address);
    await page.reload({ waitUntil: "networkidle" });
    await expect(regular).toHaveCount(1);
    await expect(next).toHaveCount(1);
    await expect(committed).toHaveAttribute("data-block-id", blockId);
    await expect(plain).toHaveCount(1);
    // A manual refresh may only return text. Do not lose a good, saved cover.
    await cards.first().hover();
    const actions = cards.first().locator(".latent-bookmark-actions");
    await expect(actions).toHaveCSS("opacity", "1");
    await cards.first().getByRole("button", { name: "Link options" }).click();
    await page.getByRole("menuitem", { name: "Update preview" }).hover();
    await expect(actions).toHaveCSS("opacity", "1");
    await page.getByRole("menuitem", { name: "Update preview" }).click();
    await expect.poll(() => release.has(first)).toBe(true);
    await expect(cards.first().locator(".latent-bookmark-host svg")).toBeVisible();
    await expect(cards.first().locator(".latent-bookmark-title")).toHaveText("Research 索引");
    release.get(first)();
    await expect(cards.first()).toContainText("Research updated");
    await expect(cards.first().locator(".latent-bookmark-host svg")).toHaveCount(0);
    await expect(cards.first().locator(".latent-bookmark-image")).toHaveAttribute("src", file);
    assert.deepEqual(requests, [first, second, stale, replacement, first]);
    const note = page.url();
    await page.evaluate(() => {
      window.openedLinks = [];
      window.open = href => { window.openedLinks.push(href); return null; };
    });
    await cards.first().locator(".latent-bookmark-title").click();
    await cards.first().locator(".latent-bookmark-favicon").click();
    await link.click();
    assert.deepEqual(await page.evaluate(() => window.openedLinks), [first, first, address]);
    assert.equal(page.url(), note);
    // Do not wait between the jump and Enter. In Chromium selectionchange
    // can arrive after Enter, deleting the previous cross-paragraph range.
    const end = process.platform === "darwin" ? "ArrowDown" : "End";
    await regular.click();
    // On macOS Shift+Home/End extend the text selection. Cmd+Shift+Up/Down
    // move the current rows even with a caret or a partial text selection.
    const extendTo = process.platform === "darwin" ? "Shift+" : "Control+Shift+";
    await page.keyboard.press(extendTo + "Home");
    const selectedCards = editor.locator(".node-bookmark.latent-range-atom .latent-bookmark-card");
    await expect(selectedCards).toHaveCount(3);
    await expect(editor.locator(".latent-block-selected")).toHaveCount(0);
    await page.keyboard.press("ArrowRight");
    await expect(selectedCards).toHaveCount(0);
    await regular.click();
    // A menu command may run in the same turn as the last selection change.
    // Do not send another keydown to help the editor catch up.
    const copied = await regular.evaluate(heading => {
      const selection = window.getSelection();
      const line = heading.nextElementSibling;
      const headingText = Array.from(heading.childNodes).find(node => node.nodeType === Node.TEXT_NODE);
      selection.setBaseAndExtent(line.firstChild, 2, headingText, 2);
      const data = new DataTransfer();
      const event = new Event("copy", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: data });
      heading.closest(".ProseMirror").dispatchEvent(event);
      return data.getData("text/plain");
    });
    assert.equal(copied.trim().replace(/\s+/g, " "), "回车 下一");
    const textSpan = () => page.evaluate(() => window.getSelection().toString().replace(/\s+/g, " ").trim());
    await page.keyboard.press(ctrl + "+Shift+ArrowUp");
    await expect(editor.locator("h2 + p + p").filter({ hasText: "Last line" })).toHaveCount(1);
    await expect.poll(textSpan).toBe("回车 下一");
    await page.keyboard.press(ctrl + "+Shift+ArrowDown");
    await expect(editor.locator("p + h2").filter({ hasText: "普通回车" })).toHaveCount(1);
    await expect.poll(textSpan).toBe("回车 下一");
    await regular.click();
    await page.keyboard.press(extendTo + "End");
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toContain("下一行");
    await page.keyboard.press(ctrl + "+" + end);
    await page.keyboard.press("Enter");
    await expect(next).toHaveCount(1);
    await expect(committed).toHaveAttribute("data-block-id", blockId);
    await expect(link).toHaveCount(1);
    await pasteText("## Checklist\n\n**Today**\n\n- First\n- Second");
    const checklist = editor.locator("h2").filter({ hasText: /^Checklist$/ });
    await expect(checklist).toHaveCount(1);
    await expect(editor.locator("p strong").filter({ hasText: "Today" })).toHaveCount(1);
    await expect(editor.locator("ul li").filter({ hasText: "Second" })).toHaveCount(1);
    await page.keyboard.press(ctrl + "+z");
    await expect(checklist).toHaveCount(0);
    await expect(regular).toHaveCount(1);
    await expect(cards).toHaveCount(3);
    // Continue the note after the cards. Pasting a heading and table
    // should fit the page's text scale and undo as a single edit.
    await pasteText("### Medical LLMs\n\n| Function | Description |\n| --- | --- |\n| EHR | Review |");
    const tableHeading = editor.locator("h3").filter({ hasText: "Medical LLMs" });
    const table = editor.locator(".tableWrapper table").filter({ hasText: "EHR" });
    await expect(tableHeading).toBeVisible();
    await expect(editor.locator("h3 + .tableWrapper").filter({ hasText: "EHR" })).toBeVisible();
    const cell = table.locator("td").filter({ hasText: "EHR" });
    const sizing = await cell.evaluate(el => {
      const px = element => parseFloat(getComputedStyle(element).fontSize);
      return {
        text: px(el.querySelector("p")),
        body: px(el.closest(".ProseMirror")),
        rem: px(document.documentElement),
        row: el.getBoundingClientRect().height,
      };
    });
    assert.ok(Math.abs(sizing.text - Math.max(0.8125 * sizing.rem, 0.875 * sizing.body)) < 0.1);
    assert.ok(sizing.row <= Math.max(24, 1.5 * sizing.text) + 12, "Short table row wrapped");
    await page.keyboard.press(ctrl + "+z");
    await expect(table).toHaveCount(0);
    await expect(tableHeading).toHaveCount(0);
    await expect(cards).toHaveCount(3);
    await expect(committed).toHaveAttribute("data-block-id", blockId);
    if (browser.browserType().name() === "chromium") {
      const cdp = await context.newCDPSession(page);
      const compose = text => cdp.send("Input.imeSetComposition", {
        text, selectionStart: text.length, selectionEnd: text.length,
      });
      try {
        for (const cancel of [true, false]) {
          await regular.click();
          await page.keyboard.press("Escape");
          await page.keyboard.press("Shift+ArrowDown");
          await expect(editor.locator(".latent-block-selected")).toHaveText(["普通回车", "下一行"]);
          await compose("x");
          await compose("xin'ci");
          await expect(regular).toBeHidden();
          if (cancel) {
            await compose("");
          } else {
            await cdp.send("Input.insertText", { text: "新词" });
            await expect(regular).toHaveCount(0);
            await expect(next).toHaveCount(0);
            await expect(editor.locator("p").filter({ hasText: /^新词$/ })).toHaveCount(1);
            await expect(committed).toHaveText("实习项目");
            await page.keyboard.press(ctrl + "+z");
          }
          await expect(regular).toBeVisible();
          await expect(next).toBeVisible();
          await expect(editor).not.toContainText("xin'ci");
        }
      } finally {
        await cdp.detach();
      }
    }
    // Insert after the plain line, not in the adjacent inline link. On Mac
    // Cmd+Down now moves to the next visible line. Reload immediately,
    // before autosave, without waiting for the editor to render or save.
    await plain.click();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowRight" : "End");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("即时保存检查");
    await Promise.all([
      page.waitForEvent("domcontentloaded", { timeout: 20_000 }),
      page.keyboard.press(ctrl + "+r"),
    ]);
    await expect(editor).toBeVisible({ timeout: 15_000 });
    await expect(editor.locator("p").filter({ hasText: /^即时保存检查$/ })).toHaveCount(1);
    await expect(plain).toHaveText("普通正文");
    await expect(editor.locator("h2 + p + p").filter({ hasText: /^即时保存检查$/ })).toHaveCount(1);
    await expect(link).toHaveText(address);
    await expect(cards).toHaveCount(3);
    await expect(committed).toHaveAttribute("data-block-id", blockId);
    // Escape can run long before the pointer is released. WebKit still
    // dispatches a click to the original grip after pointer capture ends.
    const grip = page.locator("main .latent-row-chrome .latent-drag-handle").first();
    const menu = page.locator(".block-action-menu");
    const preview = page.locator("[data-block-drag-preview]");
    const card = cards.first();
    await card.evaluate(el => el.scrollIntoView({ block: "center" }));
    await card.hover({ position: { x: 64, y: 14 } });
    await expect(grip).toBeVisible();
    const box = await card.boundingBox();
    await expect.poll(async () => Math.abs((await grip.boundingBox()).y - box.y)).toBeLessThan(12);
    await grip.hover();
    await page.mouse.down();
    await page.mouse.move(box.x + 68, box.y + box.height + 16, { steps: 8 });
    await expect(preview.locator(".latent-bookmark")).toContainText("Research updated");
    await page.keyboard.down("Alt");
    await expect(preview).toHaveAttribute("data-copy", "");
    await page.keyboard.up("Alt");
    await expect(preview).not.toHaveAttribute("data-copy", "");
    await page.keyboard.press("Escape");
    await expect(preview).toHaveCount(0);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await page.mouse.up();
    await expect(menu).toHaveCount(0);
    await card.hover({ position: { x: 64, y: 14 } });
    await grip.click();
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(cards).toHaveCount(3);
    await expect(card).toContainText("Research updated");
    await checkTitleReload(page, ctrl);
    await expect(cards).toHaveCount(3);
    await expect(cards.first()).toContainText("Research updated");
    await checkBlockGroup(page, editor, ctrl);

    // A user-supplied link label must survive both parts of an automatic
    // preview, even when the website returns a different title.
    await editor.evaluate(root => root.editor.commands.setContent(
      '<p><a href="https://example.org/paper">My reading list</a></p><p>After</p>',
    ));
    await editor.locator("p").first().click({ position: { x: 2, y: 11 } });
    await page.keyboard.press(ctrl + "+/");
    await menu.getByRole("menuitem", { name: "Turn into bookmark" }).click();
    await expect(card.locator(".latent-bookmark-desc")).toHaveText("A short summary.");
    await expect(card).not.toHaveAttribute("aria-busy", "true");
    await expect(card.locator(".latent-bookmark-title")).toHaveText("My reading list");
    await expect(card.getByRole("link")).toHaveAttribute("href", "https://example.org/paper");
    assert.deepEqual(errors, []);
    return {
      mixedBlockDragAndDelete: true,
      bookmarkHostWhileLoading: true,
      preservedLinkLabel: true,
      cards: 3,
      titleReload: true,
      dragCancel: true,
      paste: true,
      singleRead: true,
      unreadableSelection: true,
      headingReturn: true,
      quickJumpReturn: true,
      crossCardSelection: true,
      immediateReload: true,
      consecutivePaste: true,
      markdownPaste: true,
      headingAndTable: true,
      nativeHeadingReturn: true,
      selectedBlockIme: browser.browserType().name() === "chromium" ? true : "not run",
      linkClicks: true,
      slashHint: true,
      divider: true,
      undo: true,
      replaced: true,
      persisted: true,
      refreshed: true,
      refetchedOnOpen: 0,
    };
  } finally {
    for (const resume of release.values()) resume();
    await context.close();
  }
}
