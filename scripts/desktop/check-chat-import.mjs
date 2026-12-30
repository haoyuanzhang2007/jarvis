// Run only against the disposable workspace. The public share and native
// transport are synthetic. Preview, the worker, permissions, editor, API,
// storage and reload use the production application. No model is involved.
import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { mockSpeech } from "./check-composer.mjs";

export const importPageId = "cdesktopimportcheck01";
const key = "12345678-1111-4444-aaaa-1234567890ab";
const link = "https://chatgpt.com/share/" + key;
const rows = Array.from({ length: 32 }, (_, i) =>
  i % 2 ? {
    frame: { role: "assistant" },
    source: { markdown: "**Answer " + i + "**", status: "complete" },
  } : { frame: { role: "user", text: "Question " + i } },
);
const markup = `<!DOCTYPE html><html><head><title>ChatGPT - Field trip</title></head>
<body><ol data-conversation-transcript><li data-transcript-spacer></li></ol>
<script>window.executedRemotePage=true</script>
<script id="octane-conversation-transcript" type="application/json">${JSON.stringify({
  rows: [
    ...rows,
    { frame: { role: "user", text: "", attachments: [{ url: "https://example.invalid/photo" }] } },
    { frame: { role: "assistant", channel: "analysis" }, source: { markdown: "hidden note" } },
  ],
})}</script></body></html>`;

export async function checkChatImport(browser, url) {
  const context = await browser.newContext({
    locale: "en-US", viewport: { width: 1420, height: 920 },
  });
  const original = url + "/w/personal/" + importPageId;
  const errors = [];
  const requests = [];
  let unexpected = 0;
  await context.addInitScript(mockSpeech);
  const fixture = await context.newPage();
  try {
    // Install the test bridge after the shared Tauri stub, before any
    // preview. The shell must receive the canonical UUID alone.
    await fixture.exposeFunction("fixtureShare", args => {
      requests.push(args);
      return args.id === key ? markup : { issue: "unavailable" };
    });
    await context.route("**/*", route => {
      const address = new URL(route.request().url());
      if (address.origin !== url || /^\/api\/(ai|agent|chat)\//.test(address.pathname)
          && address.pathname !== "/api/chat/import") {
        unexpected++;
        return route.abort();
      }
      return route.continue();
    });
    const page = fixture;
    page.on("pageerror", error => errors.push(error.name));
    await page.goto(original, { waitUntil: "networkidle" });
    await page.evaluate(() => {
      const api = window.__TAURI_INTERNALS__;
      const invoke = api.invoke.bind(api);
      api.invoke = (name, args) => name === "read_chat_share" ? window.fixtureShare(args) : name === "read_chat_conversation" ? null : invoke(name, args);
    });
    const editor = page.locator('[data-editor-page="' + importPageId + '"] .ProseMirror').first();
    const dialog = page.locator(".transcript-dialog");
    const button = name => dialog.getByRole("button", { name, exact: true });
    const openDialog = async () => {
      // The last paragraph can end in the attachment's external link.
      // Place the caret after it without navigating away through that link.
      await editor.evaluate(el => el.editor.commands.focus("end"));
      await expect(editor).toBeFocused();
      await page.keyboard.press("Enter");
      await page.keyboard.type("/chatgpt", { delay: 35 });
      await page.locator('.slash-palette [data-command="Import from ChatGPT"]').click();
      await expect(dialog).toBeVisible();
    };
    const preview = async value => {
      await dialog.locator("textarea").fill(value);
      await button("Preview").click();
    };
    await openDialog();
    await preview(link.replace("/share/", "/c/"));
    await expect(dialog.getByRole("alert")).toContainText("Private");
    assert.equal(requests.length, 0);
    await preview(link.slice(0, -1) + "0");
    await expect(dialog.getByRole("alert")).toContainText("full conversation");
    await expect(dialog.locator("textarea")).toBeFocused();
    await expect(button("Create page")).toHaveCount(0);
    await preview(link.replace("chatgpt.com", "chat.openai.com") + "?tracking=ignored#fragment");
    await expect(dialog.locator(".transcript-count")).toContainText("33 messages");
    await expect(dialog.locator(".transcript-note")).toContainText("1 item");
    await expect(dialog.locator(".transcript-title")).toHaveValue("Field trip");
    await expect(dialog.locator(".transcript-preview > div")).toHaveCount(4);
    await dialog.locator(".transcript-link").click();
    await expect(dialog.locator(".transcript-preview")).toContainText("Answer 27");
    await dialog.locator(".transcript-link").click();
    await expect(dialog.locator(".transcript-preview")).toContainText("Answer 31");
    assert.equal(await page.evaluate(() => !!window.executedRemotePage), false);
    await button("Insert into page").click();
    await expect(dialog).toHaveCount(0);
    const verify = async root => {
      await expect(root).toContainText("Answer 31", { timeout: 12000 });
      await expect(root.locator("h2").filter({ hasText: /^(You|ChatGPT)$/ })).toHaveCount(33);
      await expect(root.locator("a").filter({ hasText: "Shared ChatGPT conversation" })).toHaveAttribute("href", link);
      await expect(root.locator("strong").filter({ hasText: "Answer 17" })).toBeVisible();
      await expect(root).toContainText("Preview unavailable");
      await expect(root).not.toContainText("example.invalid");
      await expect(root).not.toContainText("hidden note");
    };
    await verify(editor);
    await expect(page.locator("span.sr-only").filter({ hasText: /^Saved$/ }).first()).toBeAttached();
    await openDialog();
    await preview(link);
    await expect(dialog.locator(".transcript-count")).toContainText("33 messages");
    await button("Back").click();
    const field = dialog.locator("textarea");
    await expect(field).toBeFocused();
    await expect.poll(() => field.evaluate(el => el.selectionEnd - el.selectionStart)).toBe(link.length);
    await button("Preview").click();
    await button("New page").click();
    await button("Create page").click();
    await page.waitForURL(current => current.pathname.startsWith("/w/personal/") && current.href !== original);
    await expect(dialog).toHaveCount(0);
    const newURL = page.url();
    assert.equal(new URL(newURL).origin, url);
    await page.close();
    const reopened = await context.newPage();
    reopened.on("pageerror", error => errors.push(error.name));
    for (const destination of [original, newURL]) {
      await reopened.goto(destination, { waitUntil: "networkidle" });
      const root = reopened.locator("[data-editor-page] .ProseMirror").first();
      await verify(root);
      if (destination === original) await expect(root).toContainText("Keep this paragraph.");
      else await expect(root).not.toContainText("Keep this paragraph.");
    }
    assert.deepEqual(requests, [{ id: key.slice(0, -1) + "0" }, { id: key }, { id: key }, { id: key }]);
    assert.deepEqual(errors, []);
    assert.equal(unexpected, 0);
    return {
      messages: 33, attachmentPlaceholders: 1, privateRejected: true, unavailableRejected: true,
      reopened: ["current", "new"], externalRequests: unexpected,
    };
  } finally {
    await context.close();
  }
}
