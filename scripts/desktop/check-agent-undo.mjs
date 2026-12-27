// Use the real change journal and the UI of a completed Codex turn.
// The edits and replies are fixtures in the disposable database.
import assert from "node:assert/strict";
import { expect } from "@playwright/test";

const scenarios = ["individual", "all", "conflict"].map((mode, index) => ({
  mode,
  threadId: "cdesktopundothread000" + index,
  messageId: "cdesktopundoanswer000" + index,
  edits: [
    {
      id: "cdesktopundomorning0" + index,
      title: "Morning survey",
      before: "12 nests",
      after: "14 nests",
    },
    {
      id: "cdesktopundoevening0" + index,
      title: "Evening survey",
      before: "18 nests",
      after: "21 nests",
    },
  ],
}));

export async function seedAgentUndo(client, scope, paragraph) {
  // Both helpers take the caller's transaction. Do not use the application's
  // default connection or start a model process in a benchmark.
  const { persistReceipt, recordPatch } =
    await import("../../src/server/agent/journal.ts");
  for (const { threadId, messageId, edits } of scenarios) {
    const run = {
      threadId,
      messageId,
      model: "gpt-6.3-astra",
      changes: [],
      decision: {
        model: "gpt-6.3-astra",
        effort: "low",
        task: "edit",
        origin: "default",
        reasons: [],
      },
    };
    await client.$transaction(async (tx) => {
      await tx.chatThread.create({
        data: {
          ...scope,
          id: threadId,
          title: "Survey corrections",
          messages: {
            create: {
              role: "user",
              userId: scope.createdById,
              body: "Update the nest counts in both surveys.",
            },
          },
        },
      });
      for (const { id, title, before, after } of edits) {
        const columns = (text) => ({
          content: { type: "doc", content: [paragraph("count", text)] },
          searchText: text,
        });
        const previous = await tx.page.create({
          data: {
            ...scope,
            id,
            title,
            position: 3000 + run.changes.length,
            ...columns(before),
          },
        });
        const current = await tx.page.update({
          where: { id },
          data: columns(after),
        });
        const patch = recordPatch("page", previous, current);
        assert.ok(patch);
        const change = await persistReceipt(
          tx,
          run,
          "edit_page",
          { pageId: id, label: title, preview: { before, after } },
          [patch],
        );
        run.changes.push(change);
      }
      await tx.chatMessage.update({
        where: { id: run.messageId },
        data: {
          body: "Updated both survey pages. The morning count is now 14 and the evening count is 21.",
        },
      });
    });
  }
}

export async function checkAgentUndo(context, url) {
  for (const scenario of scenarios) await checkTurn(context, url, scenario);
  return { cases: scenarios.map(({ mode }) => mode), reloaded: true };
}

async function checkTurn(context, url, { threadId, edits, mode }) {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.name));
  page.setDefaultTimeout(15000);
  const chat = page.locator("aside#assistant-panel");
  const entries = chat.locator(".agent-entry");
  const undone = chat.locator(".agent-entry[data-undone]");
  const all = chat.getByRole("button", { name: "Undo all", exact: true });
  const rest = chat.getByRole("button", {
    name: "Undo remaining",
    exact: true,
  });
  const editor = (id) =>
    page.locator('[data-editor-page="' + id + '"] .ProseMirror').first();
  const visit = async ({ id }, text) => {
    await page.goto(url + "/w/personal/" + id, { waitUntil: "networkidle" });
    await expect(editor(id)).toHaveText(text);
  };
  const openChanges = async (name = "2 changes") => {
    await page.evaluate((threadId) => {
      window.dispatchEvent(
        new CustomEvent("latent:open-chat", { detail: { threadId } }),
      );
    }, threadId);
    const group = chat.getByRole("button", { name, exact: true });
    await expect(group).toBeVisible({ timeout: 15000 });
    if ((await group.getAttribute("aria-expanded")) !== "true")
      await group.click();
    await expect(entries).toHaveCount(2);
  };
  try {
    const [morning, evening] = edits;
    await visit(morning, morning.after);
    await openChanges();
    if (mode === "conflict") {
      // Force the editor to flush an unsaved change on the older of the two
      // pages. Undoing the more recent edit must roll back on this conflict.
      const article = editor(morning.id);
      const suffix = " (verified)";
      await article.click();
      await article.press("Meta+ArrowRight");
      await page.keyboard.insertText(suffix);
      await expect(article).toHaveText(morning.after + suffix);
      await all.click();
      await expect(
        page.getByText(/Your newer changes have been kept/),
      ).toBeVisible();
      assert.ok(
        await all.isEnabled(),
        "Undo was still pending at the conflict notice.",
      );
      await visit(evening, evening.after);
      await visit(morning, morning.after + suffix);
      await openChanges();
      await expect(undone).toHaveCount(0);
      await expect(all).toBeEnabled();
      assert.deepEqual(errors, []);
      return;
    }
    if (mode === "all") {
      await all.click();
      await expect(editor(morning.id)).toHaveText(morning.before);
      await expect(all).toHaveCount(0);
    } else {
      const item = entries.filter({ hasText: morning.title });
      await item.getByRole("button", { name: "View changes" }).click();
      await expect(item.locator("del")).toHaveText(morning.before);
      await expect(item.locator("ins")).toHaveText(morning.after);
      await entries
        .filter({ hasText: evening.title })
        .getByRole("button", { name: "View changes" })
        .click();
      await expect(chat.locator(".agent-diff")).toHaveCount(2);
      await expect(all).toHaveCount(1);
      await item.getByRole("button", { name: "Undo", exact: true }).click();
      await expect(editor(morning.id)).toHaveText(morning.before);
      await expect(undone).toHaveCount(1);
      await expect(item.locator(".agent-diff")).toHaveCount(0);
      await expect(chat.locator(".agent-diff ins")).toHaveText(evening.after);
      await expect(all).toHaveCount(0);
      await expect(rest).toBeVisible();
      await item.getByRole("button", { name: "View original changes" }).click();
      await expect(item.locator("del")).toHaveText(morning.before);
      await visit(evening, evening.after);
      await openChanges("1 of 2 undone");
      await expect(undone).toHaveText(new RegExp(morning.title));
      await rest.click();
      await expect(editor(evening.id)).toHaveText(evening.before);
      await expect(rest).toHaveCount(0);
    }
    await expect(
      page.getByText("Changes undone", { exact: true }),
    ).toBeVisible();
    await visit(morning, morning.before);
    await visit(evening, evening.before);
    await openChanges();
    await expect(undone).toHaveCount(2);
    await expect(
      chat.getByRole("button", { name: /^Undo( all| remaining)?$/ }),
    ).toHaveCount(0);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
