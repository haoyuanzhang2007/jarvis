/**
 * A real-browser check that runs only in the temporary benchmark workspace.
 * No local account or provider is connected. Never request a model turn.
 */
import assert from "node:assert/strict";
import { checkAppearanceMenu, checkGroupedThreads, checkSelectionMenu } from "./check-selection.mjs";
import { expect } from "@playwright/test";

export const discussionId = "cdesktopnotemargin001";

// A root comment owns the read marker. Notifications are shared with its replies.
async function checkCommentOptions(page, card) {
  const menu = page.locator(".disc-comment-menu");
  const entry = card.locator(".disc-entry");
  const open = async (index = 0) => {
    await entry.nth(index).hover();
    await entry.nth(index).getByRole("button", { name: "Comment options" }).click();
    await expect(menu).toBeVisible();
    await menu.evaluate(el => Promise.allSettled(el.getAnimations().map(a => a.finished)));
  };
  const labels = menu.getByRole("menuitem");
  const pick = async (name) => {
    await menu.getByRole("menuitem", { name, exact: true }).click();
    await expect(menu).toHaveCount(0);
  };
  await open();
  await expect(labels).toHaveText(["Mark as unread", "Edit", "Copy link", "Mute replies", "Delete"]);
  await expect(menu.getByRole("separator")).toHaveCount(1);
  await expect(menu).toHaveCSS("width", "180px");
  await expect(labels.first()).toHaveCSS("height", "29px");
  await expect(labels.last().locator("svg")).toHaveCSS("width", "16px");
  const neutral = await labels.first().evaluate(el => getComputedStyle(el).color);
  await expect(labels.last()).toHaveCSS("color", neutral);
  await labels.last().hover();
  await expect(labels.last()).not.toHaveCSS("color", neutral);
  await expect(labels.last()).toHaveCSS("outline-style", "none");
  await page.keyboard.press("ArrowUp");
  await expect(labels.nth(3)).toBeFocused();
  await expect(labels.nth(3)).not.toHaveCSS("outline-style", "none");
  await pick("Mark as unread");
  await expect(card).toHaveAttribute("data-unread", "true");
  await open(1);
  await expect(labels).toHaveText(["Edit", "Copy link", "Mute replies", "Delete"]);
  await pick("Mute replies");
  await open();
  await expect(labels.first()).toHaveText("Mark as read");
  await pick("Unmute replies");
  await open();
  await pick("Mark as read");
  await expect(card).not.toHaveAttribute("data-unread", "true");
  await open();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(card).toBeVisible();
}

// Hold the browser chunks so the server lead is observable on fast
// machines too. Compare text positions to the first marked word to allow
// the browser to restore a vertical scroll offset during reload.
async function checkInitialHighlights(page, article) {
  const words = ["Report", "Morning", "Compare"];
  const geometry = (marks) => marks.evaluateAll((nodes) => {
    const top = nodes[0].getBoundingClientRect().top;
    return nodes.map((node) => {
      const rect = node.getBoundingClientRect();
      return [rect.x, rect.y - top, rect.width, rect.height];
    });
  });
  const chunks = "**/_next/static/chunks/**";
  let resume;
  const ready = new Promise(resolve => { resume = resolve; });
  const hold = async (route) => {
    await ready;
    await route.continue();
  };
  const lead = page.locator("main .document-lead");
  let firstPaint;
  await page.route(chunks, hold);
  try {
    await page.reload({ waitUntil: "commit" });
    const marks = lead.locator(".latent-comment-highlight");
    await expect(marks).toHaveText(words);
    await expect(lead.locator("[data-comment-id]")).toHaveCount(0);
    await expect(article).toHaveCount(0);
    // WebKit can defer fonts.ready until the held scripts finish. Trigger
    // layout first and check the current font status with a bounded wait.
    await expect(marks.first()).toBeVisible();
    await page.waitForFunction(() => document.fonts.status === "loaded");
    firstPaint = await geometry(marks);
  } finally {
    resume();
    // Keep interception installed until the held routes have continued.
    await page.waitForLoadState("load");
    await page.unroute(chunks, hold);
  }
  const marks = article.locator("[data-comment-id]");
  await expect(marks).toHaveText(words);
  await expect(lead).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  const current = await geometry(marks);
  for (const [index, rect] of current.entries()) {
    for (const [axis, value] of rect.entries()) {
      assert.ok(Math.abs(value - firstPaint[index][axis]) <= 1,
        words[index] + " moved when the editor mounted");
    }
  }
}

export async function checkDiscussions(browser, url) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 928 },
    locale: "en-US",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.name));
  const article = page
    .locator(`[data-editor-page="${discussionId}"] .ProseMirror`)
    .first();
  const lines = article.locator("p");
  const popup = page.locator(".floating-comment");
  const active = page.locator(".disc-open");
  const cards = page.locator(".margin-slot");
  const notes = page.locator(".margin-comment");
  const reply = page.locator(".disc-card .disc-reply textarea");
  const address = url + "/w/personal/" + discussionId;
  const first = "Check the three counts.";
  const second = "Describe the tide.";
  const third = "Which month?";
  const select = async (row, word) => {
    await lines.nth(row).dblclick({ position: { x: 19, y: 12 } });
    await expect
      .poll(() => page.evaluate(() => getSelection()?.toString().trim()))
      .toBe(word);
    await page.keyboard.press(
      process.platform === "darwin" ? "Meta+Shift+m" : "Control+Shift+m",
    );
    await popup.getByRole("textbox").waitFor();
    await expect(lines.nth(row).locator("[data-comment-draft]")).toHaveText(
      word,
    );
  };
  const post = async (body) => {
    const field = popup.getByRole("textbox");
    await field.fill(body);
    await field.press("Enter");
    const marker = notes.filter({ hasText: body });
    await expect(marker).toBeVisible({ timeout: 15000 });
    await expect(popup).toHaveCount(0);
    await expect(active).toHaveCount(0);
    await marker.click();
    await expect(active.locator(".disc-body").first()).toHaveText(body);
    await expect(active.locator(".disc-passage")).not.toBeVisible();
    await expect(reply).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(active).toHaveCount(0);
  };
  const measurements = () =>
    page.evaluate(() => {
      const box = (el) => el?.getBoundingClientRect();
      const main = document.querySelector("main");
      const area = box(main.querySelector(".ProseMirror"));
      const slots = Array.from(main.querySelectorAll(".margin-slot"));
      const entries = slots.map(box);
      const send = document.querySelector(".disc-card .disc-send");
      const control = box(send);
      const hit =
        control &&
        document.elementFromPoint(
          control.x + control.width / 2,
          control.y + control.height / 2,
        );
      return {
        x: Math.round(area.x),
        y: Math.round(area.y),
        width: Math.round(area.width),
        gap: Math.round(
          Math.min(...entries.map((rect) => rect.left - area.right)),
        ),
        moving: slots.some((slot) =>
          slot.getAnimations().some((animation) => animation.playState === "running"),
        ),
        separate: entries.every(
          (rect, i) => !i || entries[i - 1].bottom < rect.top,
        ),
        visible:
          main.scrollWidth <= main.clientWidth + 1 &&
          entries.every((rect) => rect.right <= box(main).right + 1),
        send: !send || send.contains(hit),
      };
    });
  const settled = async () => {
    let layout;
    await expect
      .poll(async () => {
        layout = await measurements();
        return (
          !layout.moving &&
          layout.separate &&
          layout.visible &&
          layout.send &&
          layout.gap > 0
        );
      }, { message: "Wait for separate, unobstructed notes at their anchors" })
      .toBe(true);
    return layout;
  };
  // Locator.click may scroll an absolutely positioned note into alignment
  // *before* pointerdown. Use the real on-screen hit point for both clicks
  // so any change of the article's position is caused by the application.
  const clickVisible = async (target) => {
    const point = await target.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      return el.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
    });
    assert.ok(point, "Expected the note control to be visible and unobstructed.");
    await page.mouse.click(point.x, point.y);
  };
  try {
    await page.goto(address, { waitUntil: "networkidle" });
    await article.waitFor();
    await checkSelectionMenu(page, article);
    const peer = await context.newPage();
    peer.on("pageerror", (error) => errors.push(error.name));
    await peer.goto(address, { waitUntil: "networkidle" });
    await peer.locator(".discussion-button").waitFor();
    await page.bringToFront();
    await select(0, "Report");
    const field = popup.getByRole("textbox");
    await field.fill("@Agent note");
    await expect(popup.getByRole("status")).toContainText("Note only");
    await post(first);
    await select(1, "Morning");
    await post(second);
    await select(2, "Compare");
    await post(third);
    await expect(notes).toHaveCount(3);
    await expect(peer.locator(".margin-comment")).toHaveCount(3, {
      timeout: 15000,
    });
    await peer.close();
    const source = await settled();
    const checkPosition = ({ x, y, width }) => {
      assert.deepEqual(
        [x, y, width],
        [source.x, source.y, source.width],
        `Note shifted the text from (${source.x}, ${source.y}, ${source.width}) to (${x}, ${y}, ${width}).`,
      );
    };
    await clickVisible(notes.filter({ hasText: second }).locator(".disc-body"));
    await expect(active).toHaveCount(1);
    await expect(notes).toHaveCount(2);
    await expect(article.locator("[data-comment-active=true]")).toContainText(
      "Morning",
    );
    const message = "Measured at dawn. ".repeat(18).trim();
    await reply.fill(message);
    checkPosition(await settled());
    await clickVisible(active.locator(".disc-reply .disc-send"));
    await expect(active.locator(".disc-body").last()).toHaveText(message, {
      timeout: 15000,
    });
    await expect(reply).toHaveAttribute("placeholder", "Reply…");
    await expect(reply).toBeFocused();
    checkPosition(await settled());
    const draft = "Do not lose my draft";
    await reply.fill(draft);
    await page.setViewportSize({ width: 960, height: 720 });
    await expect(active).toHaveCount(0);
    await expect(popup).toHaveCount(1);
    await expect(reply).toHaveValue(draft);
    await expect(popup.locator(".disc-passage")).toHaveText("Morning");
    await page.setViewportSize({ width: 1440, height: 720 });
    await expect(active).toHaveCount(1);
    await expect(popup).toHaveCount(0);
    await expect(reply).toHaveValue(draft);
    await reply.fill("");
    await settled();
    await page.keyboard.press("Escape");
    await expect(notes).toHaveCount(3);
    const answered = notes.filter({ hasText: second });
    await expect(answered.locator(".disc-body")).toHaveText([second, message]);
    await expect(answered.locator(".disc-reply")).toHaveCount(0);
    await checkCommentOptions(page, answered);
    await answered.locator(".margin-open").focus();
    await expect(answered.getByRole("button", { name: "Comment options" })).toHaveCount(2);
    await answered.locator(".margin-open").press("Enter");
    await expect(reply).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(answered).toBeVisible();
    await expect(answered.locator(".margin-open")).toBeFocused();
    const slot = cards.filter({ hasText: first });
    // Closing the expanded thread moves its neighbours back onto their
    // anchors. Hover the final position, not a transient crossing of cards.
    await settled();
    await slot.hover();
    await slot.getByRole("button", { name: "Resolve discussion" }).click();
    await expect(notes).toHaveCount(2);
    await page
      .locator("[data-sonner-toast]")
      .getByRole("button", { name: "Reopen" })
      .click();
    await expect(notes).toHaveCount(3, { timeout: 15000 });
    await checkInitialHighlights(page, article);
    await expect(notes).toHaveCount(3);
    await settled();
    await page.locator(".discussion-button").click();
    const recent = page.locator(".discussion-recent");
    await expect(recent.locator(".disc-recent-item")).toHaveCount(3);
    await expect(recent).toContainText(message);
    await expect(page.locator(".discussion-pane")).toHaveCount(0);
    await recent.getByRole("button", { name: "See all" }).click();
    await expect(page.locator(".discussion-pane .disc-thread")).toHaveCount(3);
    const resize = page.locator(".discussion-pane").getByRole("separator");
    await expect(resize).toHaveAttribute("aria-valuenow", "384");
    await resize.press("ArrowLeft");
    await expect(resize).toHaveAttribute("aria-valuenow", "392");
    await resize.press("ArrowRight");
    await expect(resize).toHaveAttribute("aria-valuenow", "384");
    // Replies to a previously read thread start collapsed in the panel.
    const thread = page.locator(".discussion-pane .disc-thread").filter({ hasText: second });
    const fold = thread.locator(".disc-fold");
    await expect(fold).toHaveAttribute("aria-expanded", "false");
    await fold.click();
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    await expect(thread.locator(".disc-answers")).toContainText(message);
    await fold.click();
    await expect(thread.locator(".disc-answers")).toHaveCount(0);
    await page.locator(".discussion-button").click();
    await expect(page.locator(".discussion-pane")).toHaveCount(0);
    await expect(notes).toHaveCount(3);

    // Hold the next post while the writer dismisses it and starts another
    // discussion. The old response must not replace the newer draft.
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const posted = "A late comment";
    let posting = false;
    await page.route("**/w/personal/" + discussionId, async (route) => {
      if (route.request().postData()?.includes(posted)) {
        posting = true;
        await gate;
      }
      await route.continue();
    });
    try {
      await select(3, "Late");
      await field.fill(posted);
      await field.press("Enter");
      await expect.poll(() => posting).toBe(true);
      await page.keyboard.press("Escape");
      await expect(popup).toHaveCount(0);
      await select(4, "Another");
      await field.fill(draft);
    } finally {
      release();
    }
    await expect(notes.filter({ hasText: posted })).toHaveCount(1, {
      timeout: 15000,
    });
    await expect(field).toHaveValue(draft);
    await expect(field).toBeFocused();
    await expect(active).toHaveCount(0);
    await expect(lines.nth(4).locator("[data-comment-draft]")).toHaveText(
      "Another",
    );
    await page.keyboard.press("Escape");
    await expect(popup).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 928 });
    await checkAttachments(page, article, first);
    await checkPageComments(page);
    await checkAppearanceMenu(page);
    await checkGroupedThreads(page, article);
    const board = await context.newPage();
    board.on("pageerror", (error) => errors.push(error.name));
    await checkRecordComments(page, board, url);
    assert.deepEqual(errors, []);
    return {
      threads: 5,
      selectionMenu: true,
      commentOptions: true,
      rangeReaction: true,
      groupedThreads: true,
      pageOutline: true,
      appearanceMenu: true,
      reply: true,
      restoredDraft: true,
      reopened: true,
      synced: true,
      delayedPost: true,
      pageReplies: true,
      attachmentDrafts: true,
      attachmentPreviews: true,
      calendar: true,
      timeline: true,
      navigationDuringSave: true,
      map: true,
      mentionDestinations: true,
      recordCounts: true,
      propertyIsolation: true,
    };
  } finally {
    await context.close();
  }
}

/** A title can occur in multiple folders. Verify the actual destinations, not
 * just the visible labels. Type again immediately after an atomic backspace
 * so late selection restoration in WebKit is observable. */
async function checkPageComments(page) {
  const section = page.locator(`[data-disc-page="${discussionId}"]`);
  const box = section.locator(".disc-page-new textarea");
  const entry = section.locator(".disc-entry").first();
  const choose = async (parent) => {
    await page.keyboard.insertText("@");
    await page.keyboard.insertText("Tide log");
    const option = page
      .locator(".disc-mentions [role=option]")
      .filter({ hasText: parent });
    await option.click();
    await expect(box).toBeFocused();
  };
  await page.locator("h1").first().hover();
  await page.getByRole("button", { name: "Add comment" }).first().click();
  await expect(box).toBeFocused();
  await box.fill("See ");
  await choose("Long report");
  await expect(box).toHaveValue("See @Tide log ");
  await box.press("Backspace");
  await box.press("Backspace");
  await expect(box).toHaveValue("See ");
  await choose("Long report");
  await page.keyboard.insertText("and ");
  await choose("Welcome");
  await page.keyboard.insertText("for details.");
  const value = "See @Tide log and @Tide log for details.";
  await expect(box).toHaveValue(value);
  await box.press("Enter");
  const references = entry.locator("a:has(.disc-ref)");
  const links = async () => {
    await expect(references).toHaveCount(2, { timeout: 15000 });
    for (const [index, id] of [
      "cdesktopduplicate1",
      "cdesktopduplicate0",
    ].entries()) {
      await expect(references.nth(index)).toHaveAttribute(
        "href",
        "/w/personal/" + id,
      );
    }
  };
  await links();
  await entry.hover();
  await entry.getByRole("button", { name: "Comment options" }).click();
  await page.getByRole("menuitem", { name: "Edit comment" }).click();
  const editor = entry.getByRole("textbox");
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue(value);
  await editor.evaluate((e) => e.setSelectionRange(0, 0));
  await page.keyboard.insertText("Change: ");
  await expect(editor).toHaveValue("Change: " + value);
  await editor.press("Enter");
  await expect(entry).toContainText("Change:");
  await links();
  await entry.hover();
  await entry.getByRole("button", { name: "Reply", exact: true }).click();
  const reply = section.locator(".disc-reply textarea");
  await expect(reply).toBeFocused();
  const answer = "Both logs have been checked.";
  await reply.fill(answer);
  await reply.press("Enter");
  await expect(section.locator(".disc-entry").last()).toContainText(answer);
  await section.locator(".disc-start").click();
  await box.fill("Keep the map.");
  await box.press("Enter");
  await expect(section.locator(".disc-thread")).toHaveCount(2);
  await page.reload({ waitUntil: "networkidle" });
  await links();
  await expect(
    section.locator(".disc-thread").first().locator(".disc-entry"),
  ).toHaveCount(2);
  await expect(section.locator(".disc-thread").last()).toContainText(
    "Keep the map.",
  );
  await expect(section.locator(".disc-start")).toBeVisible();
}

async function checkRecordComments(page, peer, url) {
  const db = url + "/w/personal/fielddb?v=";
  const row = page.locator("[data-db-row=cdesktoprecord0]");
  const card = peer.locator("[data-row-card=cdesktoprecord0]").first();
  await Promise.all([
    page.goto(db + "fieldtable", { waitUntil: "networkidle" }),
    peer.goto(db + "fieldboard", { waitUntil: "networkidle" }),
  ]);
  await card.waitFor();
  await page.bringToFront();
  const menu = page.getByRole("menuitem", { name: /Comment/i }).first();
  const title = row.locator("input[data-db-name]").first();
  const dialog = page.locator(".disc-property");
  const badge = row.locator(".db-disc-count");
  const cardBadge = card.locator(".db-disc-count");
  const counts = async (value) => {
    for (const marker of [badge, cardBadge]) {
      if (value)
        await expect(marker).toHaveText(String(value), { timeout: 15000 });
      else await expect(marker).toHaveCount(0, { timeout: 15000 });
    }
  };
  const post = async (text) => {
    const field = dialog.locator(".disc-compose textarea").first();
    await expect(field).toBeFocused();
    await field.fill(text);
    await field.press("Enter");
    await expect(dialog.locator(".disc-entry").last()).toContainText(text, {
      timeout: 15000,
    });
  };
  const close = async () => {
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  };
  await title.click({ button: "right" });
  await menu.click();
  const note = "Checked the tide marks.";
  await post(note);
  await counts(1);
  await close();
  await title.click();
  await title.click({ button: "right" });
  await expect(title).toBeFocused();
  await expect(menu).toHaveCount(0);
  await title.press("Escape");
  const property = row.locator('[data-disc-property="prop1"]');
  const marker = property.locator(".db-cell-disc");
  await property.hover();
  await marker.click();
  await expect(dialog).toContainText("Status");
  await expect(dialog).not.toContainText(note);
  const cell = "Mark as in progress.";
  await post(cell);
  await expect(marker).toHaveAttribute("data-discussed", "true");
  await close();
  await counts(1);
  await badge.click();
  await expect(dialog).toContainText(note);
  await expect(dialog).not.toContainText(cell);
  await close();
  await peer.bringToFront();
  await cardBadge.click();
  const thread = peer.locator(".disc-property .disc-entry").first();
  await expect(thread).toContainText(note);
  await thread.hover();
  await thread.getByRole("button", { name: "Resolve discussion" }).click();
  await counts(0);
  await peer
    .locator("[data-sonner-toast]")
    .getByRole("button", { name: "Reopen" })
    .click();
  await counts(1);
  await page.reload({ waitUntil: "networkidle" });
  await counts(1);
  await expect(marker).toHaveAttribute("data-discussed", "true");
  await page.bringToFront();
  await checkAlternateViews(page, peer, db, note, cell);
}

/** The same record can be opened from a day, the timeline's table, a map
 * marker or the list of locations. Keep cell threads out of that count. */
async function checkAlternateViews(page, peer, db, note, cell) {
  const dialog = page.locator(".disc-property");
  const go = async (view) => page.goto(db + view, { waitUntil: "networkidle" });
  const check = async (focus) => {
    await expect(dialog).toContainText(note);
    await expect(dialog).not.toContainText(cell);
    await expect(page.locator(".db-peek")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    if (focus) await expect(focus).toBeFocused();
  };
  const shortcut =
    process.platform === "darwin" ? "Meta+Shift+m" : "Control+Shift+m";
  await go("fieldcalendar");
  const event = page
    .locator(".db-calendar-item[data-row-card=cdesktoprecord0]")
    .first();
  const title = event.locator("a").first();
  const count = event.locator(".db-disc-count");
  await expect(count).toHaveText("1");
  await count.click();
  await check(count);
  await title.click({ button: "right" });
  await page
    .getByRole("menuitem", { name: /Comment/i })
    .first()
    .click();
  await check();
  await title.press(shortcut);
  await check();
  await go("fieldtimeline");
  const show = page.getByRole("button", { name: /Show table/i });
  if (await show.count()) {
    // Next may discard the tail of a successful RSC stream. In Chromium
    // that can leave response.finished() pending indefinitely. Check both
    // the immediate UI and the persisted view in a second tab, without
    // interrupting the original tab's revalidation.
    const [response] = await Promise.all([
      page.waitForResponse((response) => {
        const request = response.request();
        return (
          request.method() === "POST" &&
          request.postData()?.includes("showTable") &&
          response.url().includes("fieldtimeline")
        );
      }),
      show.first().click(),
    ]);
    assert.ok(response.ok());
    await expect(page.locator(".db-time-table")).toBeVisible();
    await peer.goto(db + "fieldtimeline", { waitUntil: "networkidle" });
    await expect(peer.locator(".db-time-table")).toBeVisible();
    await expect(page.locator(".db-time-table")).toBeVisible();
  }
  const marker = page
    .locator(".db-time-table [data-row-rail=cdesktoprecord0] .db-disc-count")
    .first();
  await marker.click();
  await check(marker);
  // Hold the write while switching views. Its eventual refresh must keep the
  // user's URL, and reopening Timeline must show the committed setting.
  const target = "**/w/personal/fielddb*";
  let held;
  const intercept = async (route) => {
    const request = route.request();
    if (!held && request.method() === "POST" && request.postData()?.includes("showTable")) {
      held = route;
      return;
    }
    await route.continue();
  };
  await page.route(target, intercept);
  try {
    await page.getByRole("button", { name: /Hide table/i }).first().click();
    await expect.poll(() => !!held).toBe(true);
    await expect(page.locator(".db-schedule .db-disc-count")).toHaveCount(0);
    await page.locator('.db-tab[data-flip-id="fieldcalendar"] button').first().click();
    await expect(page.locator(".database-content").first()).toHaveAttribute("data-view", "CALENDAR");
    // Once the tab changes Next may discard the old RSC stream. Read the
    // complete write through the held route, even when the browser cancels
    // its reader. The reload below independently proves persistence.
    const response = await held.fetch({ timeout: 15000 });
    assert.ok(response.ok());
    await held.fulfill({ response });
    held = null;
    await expect(page).toHaveURL(/v=fieldcalendar/);
    await expect(event).toBeVisible();
  } finally {
    if (held) await held.continue();
    await page.unroute(target, intercept);
  }
  await page.locator('.db-tab[data-flip-id="fieldtimeline"] button').first().click();
  await expect(show.first()).toBeVisible();
  await expect(page).toHaveURL(/v=fieldtimeline/);
  await page.waitForLoadState("networkidle");
  await page.reload({ waitUntil:"networkidle" });
  await expect(show.first()).toBeVisible();
  // The interaction works offline. No external tile requests are necessary.
  await page.route("**/api/maps/**", (route) =>
    route.fulfill({ status: 204, body: "" }),
  );
  await go("fieldmap");
  const pin = page.locator("[data-map-row=cdesktoprecord0]").first();
  await pin.click({ button: "right" });
  const button = page.locator(".db-place-popup .map-comment").first();
  await expect(button).toHaveText("1");
  await button.click();
  await check(pin);
  await pin.press(shortcut);
  await check();
  await page.locator(".map-index").first().click();
  await page
    .locator(".db-place-popup .map-menu-row .map-comment")
    .filter({ hasText: "1" })
    .first()
    .click();
  await check();
}

/** Real uploads in the disposable server's directory. Delaying the request
 * makes a stale draft closure or a premature Enter visible in either engine. */
async function checkAttachments(page, article, label) {
  const { default: PDFDocument } = await import("pdfkit");
  const document = new PDFDocument({ size: "A6" });
  const chunks = [];
  document.on("data", (chunk) => chunks.push(chunk));
  const pdf = new Promise((resolve, reject) => {
    document.once("end", () => resolve(Buffer.concat(chunks)));
    document.once("error", reject);
  });
  document.text("Sample tide 3.2 m").end();
  const files = [
    { name: "Tides.pdf", mimeType: "application/pdf", buffer: await pdf },
    {
      name: "Data for @Agent today.png",
      mimeType: "image/png",
      buffer: await article.locator("p").first().screenshot(),
    },
  ];
  const card = page.locator(".disc-open,.floating-comment").first();
  const entry = card.locator(".disc-entry").last();
  const field = card.locator(".disc-reply textarea");
  const buttons = entry.locator(".disc-attachment-link");
  const post = card.locator(".disc-reply .disc-send");
  const note = page.locator(".margin-comment").filter({ hasText: label });
  await note.click();
  const value = "Field measurements are here.";
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let waiting = false;
  await page.route(
    "**/api/upload",
    async (route) => {
      waiting = true;
      await gate;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await field.fill("Field");
    await card.locator(".disc-reply input[type=file]").setInputFiles(files);
    await expect.poll(() => waiting).toBe(true);
    await expect(post).toBeDisabled();
    await field.fill(value);
    await field.press("Enter");
    await expect(field).toHaveValue(value);
    await field.press("Escape");
    await note.click();
    await expect(field).toHaveValue(value);
    await expect(post).toBeDisabled();
  } finally {
    release();
  }
  await expect(card.locator(".disc-reply .disc-attachment")).toHaveCount(2, {
    timeout: 15000,
  });
  await expect(post).toBeEnabled();
  await expect(field).toHaveValue(value);
  await expect(card.locator(".disc-recipient,.disc-offline")).toHaveCount(0);
  await field.press("Enter");
  await expect(buttons).toHaveCount(2, { timeout: 15000 });
  await expect(entry).toContainText(value);
  await expect(entry).not.toContainText("/api/files/");
  await page.reload({ waitUntil: "networkidle" });
  await note.click();
  const preview = async (index, selector, outside = false) => {
    const link = buttons.nth(index);
    await link.click();
    const content = page.locator(selector).first();
    await expect(content).toBeVisible({ timeout: 15000 });
    if (outside) await page.locator(".media-stage").click({ position: { x: 7, y: 90 } });
    else await page.keyboard.press("Escape");
    await expect(content).toHaveCount(0);
    await expect(link).toBeFocused();
    await expect(entry).toContainText(value);
  };
  await preview(1, ".media-viewer img");
  // Dismiss while the viewer still owns a loading screen, then again when
  // the first sheet is rendered. Neither Escape should close the thread.
  await preview(0, ".pdf-modal");
  await preview(0, ".pdf-modal canvas");
  await page.setViewportSize({ width: 1024, height: 690 });
  await expect(page.locator(".floating-comment")).toBeVisible();
  await preview(1, ".media-viewer img", true);
  await entry.hover();
  await entry.getByRole("button", { name: "Comment options" }).click();
  await page.getByRole("menuitem", { name: "Edit comment" }).click();
  const editor = entry.getByRole("textbox");
  await expect(editor).toHaveValue(value);
  await entry.locator(".disc-remove-file").first().click();
  await expect(entry.locator(".disc-attachment")).toHaveCount(1);
  for (const type of ["paste", "drop"]) {
    const blocked = await editor.evaluate((el, type) => {
      const items = new DataTransfer();
      items.items.add(
        new File(["site,level\nA,3.2"], type + ".csv", { type: "text/csv" }),
      );
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(
        event,
        type === "paste" ? "clipboardData" : "dataTransfer",
        { value: items },
      );
      return !el.dispatchEvent(event);
    }, type);
    assert.ok(blocked);
    await expect(entry.locator(".disc-attachment")).toHaveCount(
      type === "paste" ? 2 : 3,
    );
  }
  await editor.fill(value + " Updated.");
  await editor.press("Enter");
  await expect(entry).toContainText("Updated.", { timeout: 15000 });
  await page.setViewportSize({ width: 1440, height: 928 });
  await page.reload({ waitUntil: "networkidle" });
  await note.click();
  await expect(buttons).toHaveCount(3);
  await expect(entry.locator("a[download]")).toHaveCount(2);
  await expect(entry).not.toContainText("Tides.pdf");
  await expect(entry).toContainText("Updated.");
  await field.press("Escape");
  await expect(card).toHaveCount(0);
}

/** Hold the peer's first authorized snapshot until all four invalidations
 * arrive. A lost trailing read leaves it with just the first comment. */
export async function checkDiscussionSync(browser, url) {
  const context = await browser.newContext({
    viewport: { width: 1380, height: 890 },
    locale: "en-US",
  });
  const address = url + "/w/personal/" + discussionId;
  const pages = await Promise.all([context.newPage(), context.newPage()]);
  const [writer, reader] = pages;
  const errors = [];
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  try {
    for (const page of pages) {
      page.on("pageerror", (e) => errors.push(e.name));
      page.setDefaultTimeout(15000);
      await page.goto(address, { waitUntil: "networkidle" });
      await page.locator(".discussion-button").waitFor();
    }
    const pane = reader.locator(".discussion-pane");
    await reader.locator(".discussion-button").click();
    await expect(pane).toBeVisible();
    await reader.evaluate((id) => {
      window.notices = 0;
      window.discussionProbe = new BroadcastChannel(
        "latent:discussion-updated",
      );
      window.discussionProbe.onmessage = (message) => {
        if (message.data === id) window.notices++;
      };
    }, discussionId);
    let saved = false;
    const responses = [];
    await reader.route(address, async (route) => {
      const request = route.request();
      if (
        request.method() !== "POST" ||
        !request.postData()?.includes(discussionId)
      ) {
        await route.continue();
        return;
      }
      const index = responses.length;
      responses.push(0);
      const response = await route.fetch();
      responses[index] = (await response.body()).length;
      if (!index) {
        saved = true;
        await gate;
      }
      await route.fulfill({ response });
    });
    await writer.bringToFront();
    const section = writer.locator('[data-disc-page="' + discussionId + '"]');
    const lines = Array.from({ length: 4 }, (_, i) => "Tide record " + (i + 1));
    for (const [i, line] of lines.entries()) {
      if (i === 0) {
        await writer.locator("h1").first().hover();
        await writer
          .getByRole("button", { name: "Add comment" })
          .first()
          .click();
      } else await section.locator(".disc-start").click();
      const input = section.locator(".disc-page-new textarea");
      await input.fill(line);
      await input.press("Enter");
      await expect(section).toContainText(line, { timeout: 15000 });
      if (!i) await expect.poll(() => saved, { timeout: 15000 }).toBe(true);
    }
    await expect
      .poll(() => reader.evaluate(() => window.notices), { timeout: 15000 })
      .toBe(4);
    assert.equal(responses.length, 1);
    const start = performance.now();
    release();
    const verify = async () => {
      for (const text of lines)
        await expect(
          pane.locator(".disc-entry").filter({ hasText: text }),
        ).toHaveCount(1, { timeout: 15000 });
    };
    await verify();
    const afterRelease = Math.round(performance.now() - start);
    // Reloading also sends actions for presence/read receipts. Count only
    // the two reads triggered by the four queued discussion notifications.
    await reader.unroute(address);
    assert.equal(responses.length, 2);
    await reader.reload({ waitUntil: "networkidle" });
    await reader.locator(".discussion-button").click();
    await reader.locator(".disc-see-all").click();
    await verify();

    // Save in one editor. The peer must re-read the page once, while the
    // author already has that document and must not request another copy.
    const requests = [[], []];
    pages.forEach((tab, i) => tab.on("request", request => {
      if (request.method() === "POST" && request.postData() === JSON.stringify([discussionId])) {
        const action = request.headers()["next-action"];
        if (action) requests[i].push(action);
      }
    }));
    const editor = tab => tab.locator('[data-editor-page="' + discussionId + '"] .ProseMirror').first();
    const marker = "Updated in the other window";
    await writer.bringToFront();
    await editor(writer).locator("p").first().click();
    await writer.keyboard.insertText(marker);
    await expect(editor(reader)).toContainText(marker, { timeout: 15000 });
    const remote = requests[1].filter(key => !requests[0].includes(key));
    assert.equal(remote.length, 1, "Exactly one peer read and no author echo");
    await reader.reload({ waitUntil: "networkidle" });
    await expect(editor(reader)).toContainText(marker);
    assert.deepEqual(errors, []);
    return {
      pageReads: remote.length,
      notifications: lines.length,
      reads: responses.length,
      bytes: responses,
      afterRelease,
      reopened: true,
    };
  } finally {
    release();
    await context.close();
  }
}
