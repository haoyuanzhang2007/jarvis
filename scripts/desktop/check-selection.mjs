/**
 * Desktop-only checks, called from the isolated --comments benchmark.
 * The temporary page contains five paragraphs and two headings, no provider.
 */
import assert from "node:assert/strict";
import { expect } from "@playwright/test";

async function mark(article, start, end, offset = 0) {
  await article.evaluate(
    (editor, { start, end, offset }) => {
      const rows = editor.querySelectorAll("p");
      editor.focus();
      const range = document.createRange();
      range.setStart(rows[start].firstChild, offset);
      range.setEnd(rows[end], rows[end].childNodes.length);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    },
    { start, end, offset },
  );
}

async function checkSelectionGesture(page, article) {
  const toolbar = page.locator("[data-bubble-toolbar]");
  const first = article.locator("p").first();
  await first.scrollIntoViewIfNeeded();
  const { left, right, y } = await first.evaluate((paragraph) => {
    const range = document.createRange();
    range.setStart(paragraph.firstChild, 0);
    range.setEnd(paragraph.firstChild, "Report".length);
    const box = range.getBoundingClientRect();
    return { left: box.left + 1, right: box.right - 1, y: box.top + box.height / 2 };
  });
  const drag = async () => {
    await page.mouse.move(right, y);
    await page.mouse.down();
    await page.mouse.move(left, y, { steps: 7 });
  };
  const selected = () => page.evaluate(() => getSelection().toString());
  // Checking the animation name alone misses a menu that finishes moving
  // while it is still hidden. Sample the visible card on real paint frames.
  await page.evaluate(() => {
    window.selectionFrames = [];
    function track(event) {
      if (event.animationName !== "selection-menu-in") return;
      const card = event.target;
      document.removeEventListener("animationstart", track);
      function sample() {
        if (!card.isConnected) return;
        const style = getComputedStyle(card);
        const transform = new DOMMatrix(style.transform);
        const opacity = Number(style.opacity);
        if (style.visibility === "visible" && card.getClientRects().length) {
          window.selectionFrames.push({ opacity, scale: transform.a, y: transform.f });
        }
        if (opacity < 1) requestAnimationFrame(sample);
      }
      sample();
    }
    document.addEventListener("animationstart", track);
  });
  await drag();
  try {
    await expect.poll(selected).toBe("Report");
    // Deliberately hold longer than the settling interval, then check both
    // sides of pointerup. A debounce on selectionchange alone fails here.
    await page.waitForTimeout(420);
    await expect(toolbar).toHaveCount(0);
  } finally {
    await page.mouse.up();
  }
  await page.waitForTimeout(90);
  assert.equal(await toolbar.count(), 0);
  await expect(toolbar).toBeVisible();
  await expect.poll(() => toolbar.evaluate((el) => {
    const box = getSelection().getRangeAt(0).getBoundingClientRect();
    return Math.abs(el.getBoundingClientRect().left - box.right) <= 3;
  })).toBe(true);
  await page.waitForFunction(() => window.selectionFrames.at(-1)?.opacity === 1);
  const frames = await page.evaluate(() => window.selectionFrames);
  const moving = frames.filter(({ opacity, scale, y }) =>
    opacity > 0 && opacity < 0.98 && scale < 1 && y > 0);
  assert.ok(new Set(moving.map(frame => frame.opacity)).size >= 2,
    "The visible menu must fade, lift and scale across multiple frames");
  assert.deepEqual(frames.at(-1), { opacity: 1, scale: 1, y: 0 });
  // Click outside the word. Reusing a drag's start/end point too quickly
  // can count as another word or paragraph selection in ProseMirror.
  await page.mouse.click(right + 34, y);
  await expect(toolbar).toHaveCount(0);

  await drag();
  await page.mouse.up();
  await page.mouse.click(right + 34, y);
  await page.waitForTimeout(380);
  assert.equal(await selected(), "");
  assert.equal(await toolbar.count(), 0, "Collapsing the selection must cancel its timer");

  // A deliberate shortcut bypasses the wait without a second automatic open.
  await drag();
  await page.mouse.up();
  await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
  const link = page.locator(".selection-link-editor [role=combobox]");
  await expect(link).toBeFocused();
  await page.waitForTimeout(350);
  await expect(link).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(link).toHaveCount(0);
  await page.mouse.click(right + 34, y);
  await expect(toolbar).toHaveCount(0);
}

export async function checkSelectionMenu(page, article) {
  await checkSelectionGesture(page, article);
  const toolbar = page.locator("[data-bubble-toolbar]");
  const button = (name) => toolbar.getByRole("button", { name, exact: true });
  const text = article.locator("p");
  await text.first().dblclick({ position: { x: 19, y: 12 } });
  await expect(toolbar).toBeVisible();
  await expect(button("Bold")).toHaveAttribute("aria-pressed", "false");
  await expect
    .poll(() =>
      toolbar.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const selected = getSelection()?.getRangeAt(0).getBoundingClientRect();
        return (
          selected &&
          rect.width === 224 &&
          Math.abs(rect.x - selected.right) <= 3 &&
          rect.y + 3 >= selected.bottom &&
          [...el.querySelectorAll("button")].every((button) => {
            const r = button.getBoundingClientRect();
            return button.contains(
              document.elementFromPoint(
                r.left + r.width / 2,
                r.top + r.height / 2,
              ),
            );
          })
        );
      }),
    )
    .toBe(true);
  const turn = page.locator(".selection-turn");
  await button("Turn into").hover();
  await expect(turn).toContainText("Heading 4");
  await expect(toolbar).toBeVisible();
  await turn.getByText("Heading 2", { exact: true }).hover();
  await button("Text color").hover();
  await expect(turn).toHaveCount(0);
  await expect(toolbar).toBeVisible();
  await button("Text color").click();
  const colors = page.locator(".selection-colors");
  await expect(
    colors.locator('[role="group"] [data-swatch="text"]'),
  ).toHaveCount(10);
  await expect(
    colors.locator('[role="group"] [data-swatch="highlight"]'),
  ).toHaveCount(10);
  await page.keyboard.press("Escape");
  await expect(colors).toHaveCount(0);
  await button("Turn into").click();
  await expect(page.locator(".selection-turn")).toContainText("Heading 2");
  await page.keyboard.press("Escape");
  await expect(page.locator(".selection-turn")).toHaveCount(0);
  await mark(article, 3, 4);
  await expect
    .poll(() => page.evaluate(() => getSelection()?.toString()))
    .toContain("Another passage");
  await button("React to selected text").click();
  const picker = page.locator(".disc-reaction-grid");
  const search = picker.getByRole("combobox");
  await expect(search).toBeFocused();
  await search.fill("heart");
  await expect(picker.getByRole("option").first()).toBeVisible();
  await search.press("Enter");
  await expect(picker).toHaveCount(0, { timeout: 15000 });
  const highlighted = article.locator("[data-comment-id]");
  await expect(highlighted).toHaveCount(2);
  await page.reload({ waitUntil: "networkidle" });
  await expect(highlighted).toHaveCount(2);
  assert.equal(
    new Set(
      await highlighted.evaluateAll((els) =>
        els.map((el) => el.dataset.commentId),
      ),
    ).size,
    1,
  );
  await expect(page.locator(".margin-comment")).toHaveCount(0);
  const chip = page.locator('.margin-chips [data-testid^="reaction-chip-"]');
  await expect(chip).toBeVisible();
  await expect(chip).toContainText("1");
  // With no written comments the narrow rail is empty. Enlarging the
  // window must restore the chip without another edit or route change.
  const viewport = page.viewportSize();
  await page.setViewportSize({ ...viewport, width: 860 });
  await expect(chip).toHaveCount(0);
  await expect(highlighted).toHaveCount(2);
  await page.setViewportSize(viewport);
  await expect(chip).toBeVisible();
  await expect(page.locator(".margin-chips .disc-author, .margin-chips .disc-reply")).toHaveCount(0);
  await highlighted.last().click();
  const card = page.locator(".floating-comment .disc-thread[data-reaction]");
  await expect(card.locator(".disc-passage")).toContainText("Another passage.");
  await expect(card.locator("textarea")).toHaveCount(0);
  await expect(card.locator('[data-testid^="reaction-chip-"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await chip.click();
  await expect(chip).toHaveCount(0, { timeout: 15000 });
  await expect(highlighted).toHaveCount(0, { timeout: 15000 });
  await expect(card).toHaveCount(0);
  await page.reload({ waitUntil: "networkidle" });
  await article.waitFor();
  await expect(highlighted).toHaveCount(0);
}

export async function checkAppearanceMenu(page) {
  const handle = page.locator(".outline-handle");
  const open = async () => {
    await page
      .locator(".document-bar")
      .getByRole("button", { name: "Actions", exact: true })
      .click();
    await expect(page.locator(".action-search input")).toBeVisible();
  };
  const flyout = page.getByRole("menu", {
    name: "Appearance & layout",
    exact: true,
  });
  const escape = () => page.keyboard.press("Escape");
  // A visible heading only flashes. Give the second heading enough travel
  // to verify an actual jump and the return-to-top control.
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: viewport.width, height: 548 });
  await handle.hover();
  await expect(page.locator(".outline-list button")).toHaveText([
    "Notes",
    "Further reading",
  ]);
  await page.locator(".outline-list button").last().click();
  await expect.poll(() => page.locator("main").evaluate((el) => el.scrollTop)).toBeGreaterThan(32);
  await handle.press("ArrowDown");
  await page.locator(".outline-return").click();
  await expect
    .poll(() => page.locator("main").evaluate((el) => el.scrollTop))
    .toBe(0);
  await page.setViewportSize(viewport);
  await open();
  const surface = page.locator(".action-popover");
  const invoker = page.locator(".document-bar").getByRole("button", { name: "Actions", exact: true });
  await expect(surface).toHaveCSS("opacity","1");
  const closing = await page.evaluate(() => {
    const button = document.querySelector(".action-popover .action-search input");
    button.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape",bubbles:true,cancelable:true}));
    return new Promise(resolve => requestAnimationFrame(() => {
      const panel = document.querySelector(".action-popover");
      resolve(!!panel && panel.inert && getComputedStyle(panel).pointerEvents === "none");
    }));
  });
  assert.ok(closing, "The menu must ignore input before the end of the fade.");
  await invoker.click();
  await expect(surface).toHaveCount(1);
  await expect(surface.locator("input").first()).toBeFocused();
  await expect(surface).toHaveCSS("opacity","1");
  await page.getByText("Appearance & layout", { exact: true }).hover();
  await expect(flyout).toBeVisible();
  const inline = flyout.locator('[data-action="inline-comments"]');
  await inline.hover();
  const display = page.getByRole("menu", {
    name: "Inline comments",
    exact: true,
  });
  const notes = page.locator(".margin-comment");
  await display
    .getByRole("menuitemradio", { name: "Minimal", exact: true })
    .click();
  await expect(notes.first()).toHaveAttribute("data-compact", "true");
  await escape();
  await expect(inline).toBeFocused();
  const outline = flyout.locator('[data-action="outline"]');
  await outline.click();
  await expect(handle).toHaveCount(0);
  await outline.click();
  await expect(handle).toBeVisible();
  await inline.hover();
  await display
    .getByRole("menuitemradio", { name: "Default", exact: true })
    .click();
  await expect(notes.first()).toHaveAttribute("data-compact", "false");
  await escape();
  await escape();
  await escape();
  await expect(page.locator(".action-popover")).toHaveCount(0);
  await expect(invoker).toBeFocused();
  await open();
  const field = page.locator(".action-search input");
  await field.fill("appearance");
  await field.press("Enter");
  await expect(flyout.locator('[data-font="default"]')).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(flyout.locator('[data-font="serif"]')).toBeFocused();
  await escape();
  await escape();
  await expect(page.locator(".action-popover")).toHaveCount(0);
  await expect(invoker).toBeFocused();
  await page.emulateMedia({reducedMotion:"reduce"});
  try {
    await open();
    assert.ok(await surface.evaluate(el => getComputedStyle(el).transitionDuration.split(",").every(d => parseFloat(d) < 0.001)));
    await escape();
    await expect(surface).toHaveCount(0);
  } finally {
    await page.emulateMedia({reducedMotion:"no-preference"});
  }
}

/** The number next to a paragraph represents every discussion. A highlighted
 * quote in the same paragraph opens only the conversation on that text. */
export async function checkGroupedThreads(page, article) {
  const line = article.locator("p").first();
  await line.scrollIntoViewIfNeeded();
  await line.evaluate((el) => {
    const nodes = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let text;
    while ((text = nodes.nextNode())) {
      const at = text.textContent.indexOf("total");
      if (at < 0) continue;
      el.closest(".ProseMirror").focus();
      getSelection().setBaseAndExtent(text, at, text, at + 5);
      return;
    }
    throw new Error("Missing second quote");
  });
  await page
    .locator("[data-bubble-toolbar]")
    .getByRole("button", { name: "Comment", exact: true })
    .click();
  const popup = page.locator(".floating-comment");
  const body = "Recheck this sum.";
  await popup.getByRole("textbox").fill(body);
  await popup.getByRole("textbox").press("Enter");
  await expect(popup).toHaveCount(0, { timeout: 15000 });
  const quote = line.locator("[data-comment-id]").filter({ hasText: "total" });
  await expect(quote).toHaveCount(1);

  // Same-line cards must stay in reading order when the first one opens.
  const pair = page.locator(".margin-slot[data-compact=false]");
  const nextCard = pair.filter({hasText: body});
  await expect(nextCard).toBeVisible();
  const firstId = await pair.first().getAttribute("data-note-id");
  const position = async () => pair.evaluateAll((rows, id) => {
    const first = rows[0];
    const second = rows.find(row => row.dataset.noteId === id);
    if (!first || !second || first.getAnimations().length || second.getAnimations().length) return null;
    const a = first.getBoundingClientRect();
    const b = second.getBoundingClientRect();
    return {gap: Math.round(b.top-a.bottom), distance: Math.round(b.top-a.top)};
  }, await nextCard.getAttribute("data-note-id"));
  let initial;
  await expect.poll(async () => {
    const value = await position();
    initial = value?.distance;
    return value?.gap;
  }).toBe(10);
  await pair.first().locator(".margin-open").press("Enter");
  await expect(page.locator(".disc-open .disc-reply textarea")).toBeFocused();
  await expect(pair.first()).toHaveAttribute("data-current", "true");
  await expect(pair.first()).toHaveAttribute("data-note-id",firstId);
  await expect.poll(async () => {
    const value = await position();
    return value?.gap === 10 && value.distance > initial;
  }).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.locator(".disc-open")).toHaveCount(0);
  await expect.poll(position).toEqual({gap:10,distance:initial});
  await page.setViewportSize({ width: 1050, height: 774 });
  await quote.click();
  await expect(popup).toBeFocused();
  await expect(popup).toHaveCSS("animation-name","none");
  await expect(popup.locator(".disc-tools")).toHaveCSS("opacity","0");
  await expect(line.locator("[data-comment-active=true]")).toHaveCount(1);
  await popup.locator(".disc-reply textarea").click();
  await expect(popup.locator(".disc-tools")).toHaveCSS("opacity","1");
  await page.keyboard.press("Escape");
  await expect(popup).toHaveCount(0);
  const badge = page.locator(".margin-comment[data-compact=true]").first();
  await badge.click();
  await expect(popup.locator(".disc-thread")).toHaveCount(2);
  await expect(line.locator("[data-comment-active=true]")).toHaveCount(2);
  const replies = popup.locator(".disc-reply textarea");
  await expect(replies).toHaveCount(2);
  await expect(popup).toBeFocused();
  // Compact groups sort by recent activity. Verify that the draft stays
  // bound to the highlighted range, including across a change of order.
  const writing = popup.locator(".disc-thread").filter({ hasText: body });
  const other = popup.locator(".disc-thread").filter({ hasNotText: body });
  const editor = writing.locator(".disc-reply textarea");
  await expect(other.locator(".disc-reply .disc-tools")).toHaveCSS("opacity", "0");
  await expect(editor).toHaveAttribute("placeholder", "Add a comment…");
  await editor.fill("Private reply draft");
  await expect(writing.locator(".disc-reply .disc-tools")).toHaveCSS("opacity", "1");
  await expect(other.locator(".disc-reply .disc-tools")).toHaveCSS("opacity", "0");
  await expect(other.locator(".disc-reply textarea")).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(popup).toHaveCount(0);
  await quote.click();
  await expect(popup.locator(".disc-thread")).toHaveCount(1);
  await expect(popup).toContainText(body);
  await expect(replies).toHaveValue("Private reply draft");
  await page.keyboard.press("Escape");
  await expect(popup).toHaveCount(0);

  // A reaction on an existing quote must not replace its written discussion
  // or include a different passage in the same paragraph.
  await article.focus();
  await expect(article).toBeFocused();
  await quote.evaluate((el) => {
    const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
    getSelection().setBaseAndExtent(text, 0, text, text.length);
  });
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe("total");
  await page
    .locator("[data-bubble-toolbar]")
    .getByRole("button", { name: "React to selected text" })
    .click();
  const picker = page.locator(".disc-reaction-grid");
  const search = picker.getByRole("combobox");
  await search.fill("heart");
  await expect(picker.getByRole("option").first()).toBeVisible();
  await search.press("Enter");
  await expect(picker).toHaveCount(0, { timeout: 15000 });
  await expect(quote).toHaveAttribute("data-comment-ids", / /);
  await quote.click();
  await expect(popup.locator(".disc-thread")).toHaveCount(2);
  await expect(popup).toContainText(body);
  await expect(replies).toHaveValue("Private reply draft");
  const reaction = popup.locator(".disc-thread[data-reaction]");
  await reaction.locator('[data-testid^="reaction-chip-"]').click();
  await expect(quote).not.toHaveAttribute("data-comment-ids", / /, {
    timeout: 15000,
  });
  await expect(quote).toHaveCount(1);
  await page.keyboard.press("Escape");
  await quote.click();
  await expect(popup.locator(".disc-thread")).toHaveCount(1);
  await expect(popup).toContainText(body);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 928 });
}
