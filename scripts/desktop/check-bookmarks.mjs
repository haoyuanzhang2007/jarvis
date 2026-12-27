import assert from "node:assert/strict";
import { expect } from "@playwright/test";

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

  async function paste(text) {
    await editor.evaluate((root, value) => {
      const data = new DataTransfer();
      data.setData("text/plain", value);
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: data });
      root.dispatchEvent(event);
    }, text);
    await expect(bookmark).toBeVisible();
  }
  const mock = async (route) => {
    const target = route.request().postDataJSON().url;
    const refresh = target === first && requests.includes(first);
    requests.push(target);
    if (target === stale || (target === first && requests.length === 1)) {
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
    await page.keyboard.press("Enter");
    await paste(first);
    assert.equal(requests.length, 0, "Plain paste must not contact a remote site");
    await bookmark.click();
    await expect.poll(() => release.has(first)).toBe(true);
    await paste(second);
    release.get(first)();
    await expect(cards.first()).toContainText("Research 索引");
    await expect(bookmark).toBeVisible();
    await bookmark.click();
    await expect(cards.nth(1)).toContainText("Read later");
    await expect(cards.first().locator("a")).toHaveAttribute("href", first);
    await expect(cards.first().locator(".latent-bookmark-image")).toBeVisible();
    await expect(cards.nth(1).locator("img")).toHaveCount(0);

    // The automatic preview is part of the conversion's Undo/Redo.
    await page.keyboard.press(ctrl + "+z");
    await expect(cards).toHaveCount(1);
    await page.keyboard.press(ctrl + "+Shift+z");
    await expect(cards.nth(1)).toContainText("Read later");
    await paste(stale);
    await bookmark.click();
    await expect.poll(() => release.has(stale)).toBe(true);
    await cards.nth(2).hover();
    await cards.nth(2).getByRole("button", { name: "Edit link" }).click();
    const field = page.locator(".latent-bookmark-field");
    await field.fill(replacement);
    await field.press("Enter");
    await expect(cards.nth(2)).toContainText("Revised");
    release.get(stale)();
    await page.keyboard.insertText("Continue editing");
    await expect(editor).toContainText("Continue editing");
    await expect
      .poll(async () =>
        page.evaluate(async () => {
          const response = await fetch("/api/desktop/document", {
            headers: { "x-latent-workspace": "wsbenchmark0001", "x-latent-page": "fieldstart" },
          });
          return JSON.stringify((await response.json()).content);
        }),
      )
      .toContain("Continue editing");
    await page.reload({ waitUntil: "networkidle" });
    await expect(cards).toHaveCount(3);
    await expect(cards.nth(2)).toContainText("Revised");
    await expect(cards.nth(2).locator("a")).toHaveAttribute("href", replacement);
    await expect(cards.first().locator(".latent-bookmark-image")).toBeVisible();
    assert.deepEqual(requests, [first, second, stale, replacement]);
    // A manual refresh may only return text. Do not lose a good, saved cover.
    await cards.first().hover();
    await cards.first().getByRole("button", { name: "Link options" }).click();
    await page.getByRole("menuitem", { name: "Update preview" }).click();
    await expect(cards.first()).toContainText("Research updated");
    await expect(cards.first().locator(".latent-bookmark-image")).toHaveAttribute("src", file);
    assert.deepEqual(requests, [first, second, stale, replacement, first]);
    assert.deepEqual(errors, []);
    return {
      cards: 3,
      paste: true,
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
