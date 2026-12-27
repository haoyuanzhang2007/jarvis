// Replay the timing and callback order of two synthetic phrases recorded on
// a Mac. A normal regression run never activates a device or contacts a model.
import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { mockSpeech } from "./check-composer.mjs";

export const meetingPageId = "cdesktopmeetingcheck01";

export async function checkMeetings(browser, url, workspaceId) {
  const context = await browser.newContext({ locale: "en-US", viewport: { width: 1400, height: 890 } });
  const errors = [];
  const commands = [];
  let modelRequests = 0;
  await context.addInitScript(mockSpeech);
  await context.addInitScript(id => localStorage.setItem("latent.meeting.auto." + id, "off"), workspaceId);
  await context.route("**/*", route => {
    const address = new URL(route.request().url());
    if (address.origin !== url) return route.abort();
    if (address.pathname.startsWith("/_latent/meeting/")) {
      commands.push(address.pathname.split("/").slice(3));
      return browser.browserType().name() === "chromium"
        ? route.abort("aborted") : route.fulfill({ status: 204 });
    }
    if (/^\/api\/(ai|chat|agent)\//.test(address.pathname)) {
      modelRequests++;
      return route.abort();
    }
    return route.continue();
  });
  const open = async () => {
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.name));
    await page.goto(url + "/w/personal/" + meetingPageId, { waitUntil: "networkidle" });
    await expect(page.locator(".meeting-card")).toBeVisible();
    return page;
  };
  const saved = page => expect(page.locator("span.sr-only").filter({ hasText: /^Saved$/ }).first()).toBeAttached();
  const note = "Retain this note while speech arrives.";
  const first = "今天下午 3:00讨论项目进度";
  const second = "明天上午发布会议计要。";
  const corrected = "明天上午发布会议纪要。";
  try {
    const page = await open();
    const card = page.locator(".meeting-card");
    const button = name => card.getByRole("button", { name, exact: true });
    const tab = name => card.getByRole("tab", { name, exact: true });
    const rows = card.locator(".meet-segment");
    const command = async (index, name) => {
      await expect.poll(() => commands.length).toBe(index + 1);
      const [type, id, language, locale, mode] = commands[index];
      assert.equal(type, name);
      assert.equal(id, commands[0][1]);
      assert.deepEqual([language, locale, mode], ["zh-CN", "en", "manual"]);
    };
    const send = (kind, at = 0, source, end, text) =>
      page.evaluate(event => window.testSpeech(event), {
        id: commands[0][1], kind, at, source, end, text,
      });
    await button("Start transcribing").click();
    await command(0, "start");
    for (const event of ["confirm", "preparing", "recording"]) await send(event);
    await send("partial", 0, "system", 3.98, first);
    await send("partial", 0, "mic", 4, first);
    await expect(card.locator(".meet-hint")).toHaveText(first);
    await expect(rows).toHaveCount(0);
    await tab("Notes").click();
    await card.getByRole("textbox", { name: "Meeting notes" }).fill(note);
    await send("final", 0.48, "mic", 4.5, first);
    await send("final", 0.54, "system", 4.58, first + "。");
    await tab("Transcript").click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Mac audio");
    await button("Pause transcription").click();
    await command(1, "pause");
    await send("paused", 5.49);
    await expect(card.locator(".meet-hint")).toHaveText("Paused");
    await saved(page);
    await button("Resume transcription").click();
    await command(2, "resume");
    await send("recording", 5.49);
    await send("partial", 5.56, "system", 7.62, "明天上午");
    await send("final", 5.98, "system", 9.48, second);
    await send("final", 5.88, "mic", 9.3, second);
    // A distinct local reply must survive even when its time overlaps.
    await send("final", 8.1, "mic", 9.5, "收到。");
    await button("Stop transcription").click();
    await command(3, "stop");
    await send("finishing", 9.9);
    await send("complete", 9.9);
    await expect(rows).toHaveCount(3);
    await expect(rows.last()).toContainText("Microphone");
    await saved(page);
    await page.close();
    const reopened = await open();
    const meeting = reopened.locator(".meeting-card");
    await meeting.getByRole("tab", { name: "Notes", exact: true }).click();
    await expect(meeting.getByRole("textbox", { name: "Meeting notes" })).toHaveValue(note);
    await meeting.getByRole("tab", { name: "Transcript", exact: true }).click();
    const lines = meeting.locator(".meet-segment");
    await expect(lines).toHaveCount(3);
    await expect(lines.nth(0)).toContainText(first);
    await expect(lines.nth(1)).toContainText(second);
    await expect(lines.nth(2)).toContainText("收到。");
    await meeting.getByRole("button", { name: "Edit transcript" }).click();
    const field = meeting.getByRole("textbox", { name: "Transcript text" });
    await field.fill((await field.inputValue()).replace(second, corrected));
    await meeting.getByRole("button", { name: "Save transcript" }).click();
    await saved(reopened);
    await reopened.reload({ waitUntil: "networkidle" });
    await meeting.getByRole("tab", { name: "Transcript", exact: true }).click();
    await expect(lines).toHaveCount(3);
    await expect(lines.nth(1)).toContainText(corrected);
    await expect(lines.nth(2)).toContainText("Microphone");
    await expect(reopened.getByText("Keep this paragraph.", { exact: true })).toBeVisible();
    assert.equal(modelRequests, 0);
    assert.deepEqual(errors, []);
    return { commands: commands.map(entry => entry[0]), finalRows: 3, pairedEchoes: 2,
      manualCorrection: true, handwrittenNotes: true, modelRequests };
  } finally {
    await context.close();
  }
}
