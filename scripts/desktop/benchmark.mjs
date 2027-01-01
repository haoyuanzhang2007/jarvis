// Disposable desktop performance check. Build the standalone target first.
// Never starts Codex or connects to an existing server or database.
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import {
  constants,
  cpSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { PGlite } from "@electric-sql/pglite";
import { PrismaClient } from "@prisma/client";
import { checkBlockGestures } from "./check-block-gestures.mjs";
import { checkBookmarks } from "./check-bookmarks.mjs";
import { checkLatex, latexThread } from "./check-latex.mjs";
import { checkSearch, seedSearch } from "./check-search.mjs";
import { checkNavigation } from "./check-navigation.mjs";
import { checkLaunch } from "./check-launch.mjs";
import { checkReading, readingNotes } from "./check-reading.mjs";
import { checkOpening } from "./check-opening.mjs";
import { checkActivity } from "./check-activity.mjs";
import { checkCanvas } from "./check-canvas.mjs";
import { checkSettings } from "./check-settings.mjs";
import { checkJarvis } from "./check-jarvis.mjs";
import { checkDrafts, draftPageId } from "./check-drafts.mjs";
import { checkGuide } from "./check-guide.mjs";
import { checkComposer } from "./check-composer.mjs";
import { checkMotionSurfaces } from "./check-motion-surfaces.mjs";
import { checkChatImport, importPageId } from "./check-chat-import.mjs";
import { checkMeetings, meetingPageId } from "./check-meetings.mjs";
import {
  checkDiscussionSync,
  checkDiscussions,
  discussionId,
} from "./check-discussions.mjs";
import { chromium, webkit } from "@playwright/test";
import { visualExample } from "../../src/lib/visuals/examples.ts";
import { startEmbeddedDatabase, resolveDataDir } from "./embedded-db.cjs";

const root = process.cwd();
const source = join(root, ".next", "standalone");
const host = "127.0.0.1";
const lang = "en-US";
const syncOnly = process.argv.includes("--sync");
const comments = syncOnly || process.argv.includes("--comments");
const blocks = process.argv.includes("--blocks");
const bookmarks = process.argv.includes("--bookmarks");
const settings = process.argv.includes("--settings");
const latex = process.argv.includes("--latex");
const composer = process.argv.includes("--composer");
const meetings = process.argv.includes("--meetings");
const imports = process.argv.includes("--imports");
const surfaces = process.argv.includes("--surfaces");
const jarvis = process.argv.includes("--jarvis");
const guide = process.argv.includes("--guide");
const drafts = process.argv.includes("--drafts");
const motion = process.argv.includes("--motion");
const launch = process.argv.includes("--launch");
const reading = process.argv.includes("--reading");
const opening = process.argv.includes("--opening");
const search = process.argv.includes("--search");
const canvas = process.argv.includes("--canvas");
const statusCount = process.argv.includes("--many-options") ? 100 : 3;
assert.ok(
  [blocks, bookmarks, settings, motion, opening, reading, launch, search, latex, canvas, composer, meetings, imports, surfaces, jarvis, guide, drafts, syncOnly, process.argv.includes("--comments")].filter(Boolean)
    .length < 2,
  "Choose one of --comments, --blocks, --bookmarks, --sync, --motion, --opening, --reading, --launch, --search, --canvas, --settings, --latex, --jarvis, --guide, --drafts, --meetings, --imports, --surfaces or --composer.",
);
const quiet = { log() {}, warn() {} };
const paragraph = (id, text) => ({
  type: "paragraph",
  attrs: { id, textAlign: null, blockColor: null },
  content: [{ type: "text", text }],
});
const userId = "latentlocalowner",
  workspaceId = "wsbenchmark0001",
  scope = { workspaceId, createdById: userId };
const note = (id, title, content, position) => ({
  ...scope,
  id,
  title,
  content: { type: "doc", content },
  position,
  searchText: title,
});

// All migrations and writes are scoped to the single new temporary directory.
// The existing application's environment and connection strings are ignored.
async function fixture(dataDir) {
  mkdirSync(dataDir, { mode: 0o700 });
  const db = new PGlite(resolveDataDir(dataDir));
  const migrations = join(root, "prisma", "migrations");
  try {
    await db.waitReady;
    for (const name of readdirSync(migrations)
      .filter((n) => /^\d/.test(n))
      .sort()) {
      await db.exec(
        readFileSync(join(migrations, name, "migration.sql"), "utf8"),
      );
    }
  } finally {
    await db.close();
  }
  // Leave only the schema for a genuine local first launch.
  if (guide) return;
  const isolated = await startEmbeddedDatabase({ dataDir, log: quiet });
  try {
    const client = new PrismaClient({ datasourceUrl: isolated.url, log: [] });
    try {
      await client.user.create({
        data: {
          id: userId,
          name: "Local",
          email: "owner@jarvis.invalid",
          passwordHash: "!",
        },
      });
      await client.workspace.create({
        data: {
          name: "Field notes",
          id: workspaceId,
          slug: "personal",
          ownerId: userId,
          members: { create: { role: "OWNER", userId } },
        },
      });
      const long = Array.from({ length: 850 }, (_, i) =>
        paragraph(
          "line_" + i,
          (i === 0 ? "Begin here. " : "Line " + i + ". ") +
            "Review observations from the sheltered forest plots. Record humidity in the morning and evaluate the change after the afternoon rain. Keep plot numbers and samples paired.",
        ),
      );
      await client.page.createMany({
        data: [
          note(
            "fieldstart",
            "Welcome",
            [
              paragraph("abc", "Click here to type."),
              ...(surfaces ? ["Overview", "Details"].map((text, index) => ({
                ...paragraph("section_" + index, text),
                type: "heading",
                attrs: { id: "section_" + index, level: index + 1 },
              })) : []),
              paragraph(
                "bcd",
                "This is a controlled sample to measure page changes.",
              ),
              ...(surfaces ? [{
                type: "table", attrs: { id: "surface_table" },
                content: [
                  ["Era", "Period", "Key development", "Nature"],
                  ["1.0", "1760–1870", "Machines start to replace manual work", "Mechanical power increases productivity"],
                  ["2.0", "1870–1969", "Electricity enables mass production", "Assembly lines organize production at scale"],
                ].map((row, r) => ({
                  type: "tableRow",
                  content: row.map((value, c) => ({
                    type: r ? "tableCell" : "tableHeader",
                    content: [paragraph("cell_" + r + "_" + c, value)],
                  })),
                })),
              }] : []),
            ],
            0,
          ),
          note("fieldlong", "Long report", long, 1),
          {
            ...scope,
            id: "fielddb",
            title: "Field log",
            position: 2,
            type: "DATABASE",
          },
          note(
            "fieldchart",
            "Motion lab",
            ["openui", "html"].map((kind, i) => ({
              type: "interactiveVisual",
              attrs: { id: "vis_" + i, ...visualExample(kind, false) },
            })),
            3,
          ),
          ...Array.from({ length: 46 }, (_, i) =>
            note(
              "note" + i,
              "Field notebook " + (i + 1),
              motion && i === 0 ? [
                {
                  type: "toggle",
                  attrs: { id: "weather", titleFirst: true, open: false },
                  content: [paragraph("forecast", "Weather"), paragraph("detail", "Clear sky")],
                },
                {
                  type: "taskList",
                  attrs: { id: "checklist" },
                  content: [{
                    type: "taskItem",
                    attrs: { checked: false },
                    content: [paragraph("sample", "Collect samples")],
                  }],
                },
              ] : long.slice(0, 50),
              i + 4,
            ),
          ),
        ],
      });
      for (let i = 0; i < 25; i++)
        await client.pageVersion.create({
          data: {
            createdById: userId,
            pageId: "fieldlong",
            title: "Long report",
            createdAt: new Date(Date.UTC(2026, 10, 1, i)),
            summary: "Edited content",
            content: {
              type: "doc",
              content: [paragraph("line_0", "Revision " + i), ...long.slice(1)],
            },
          },
        });
      const databasePageId = "fielddb";
      const properties = [
        ["Name", "TEXT", { primary: true }],
        [
          "Status",
          "STATUS",
          {
            options: [
              { id: "todo", name: "Not started", color: "gray" },
              { id: "doing", name: "In progress", color: "blue" },
              { id: "done", name: "Done", color: "green" },
              ...Array.from({ length: statusCount - 3 }, (_, i) => ({
                id: "opt" + (i + 3), name: "Category " + (i + 3), color: "green",
              })),
            ],
          },
        ],
        ["Plot", "NUMBER"],
        ["Notes", "TEXT"],
        ["Done", "CHECKBOX"],
        ["Due", "DATE"],
      ];
      if (comments) properties.push(["Station", "PLACE"]);
      await client.property.createMany({
        data: properties.map(([name, type, config], i) => ({
          id: "prop" + i,
          databasePageId,
          name,
          type,
          position: i * 1000,
          config,
        })),
      });
      await client.databaseView.createMany({
        data: [
          { id: "fieldtable", type: "TABLE", databasePageId, name: "Table" },
          {
            id: "fieldboard",
            type: "BOARD",
            name: "Board",
            databasePageId,
            position: 1000,
            config: { groupByPropertyId: "prop1" },
          },
          ...(motion
            ? ["List", "Gallery"].map((name, i) => ({
                id: "field" + name.toLowerCase(),
                type: name.toUpperCase(),
                name,
                databasePageId,
                position: 1200 + i * 100,
                config: { gallery: { source: "none" } },
              }))
            : []),
          ...(comments || motion
            ? ["Calendar", "Timeline", "Map"].map((name, i) => ({
                id: "field" + name.toLowerCase(),
                type: name.toUpperCase(),
                name,
                databasePageId,
                position: 2000 + i * 1000,
              }))
            : []),
        ],
      });
      const today = new Date().toISOString().slice(0, 10);
      for (let k = 0; k < 10; k++) {
        const data = Array.from({ length: 100 }, (_, i) => {
          const n = k * 100 + i;
          return {
            ...scope,
            id: (comments || motion ? "cdesktoprecord" : "row") + n,
            title: "Record " + (n + 1),
            position: n * 1000,
            parentId: databasePageId,
          };
        });
        await client.page.createMany({ data });
        await client.propertyValue.createMany({
          data: data.flatMap((page, i) => {
            const n = k * 100 + i;
            return [
              { text: page.title },
              { optionId: ["todo", "doing", "done"][n % 3] },
              { number: n },
              { text: "Monitoring plot " + (n + 1) },
              { checked: n % 3 === 2 },
              (comments || motion) && n < 3
                ? { start: today, allDay: true }
                : { date: "2026-11-05" },
              ...(comments && n < 3
                ? [
                    {
                      lat: 22.2 + n * 0.4,
                      lng: 113.1 + n * 0.5,
                      label: "Station " + (n + 1),
                    },
                  ]
                : []),
            ].map((value, j) => ({
              pageId: page.id,
              propertyId: "prop" + j,
              value,
            }));
          }),
        });
      }

      assert.equal(await client.page.count(), 1050);
      if (reading) await client.page.createMany({
        data: readingNotes(note, paragraph, visualExample),
      });
      if (search) await seedSearch(client, scope, paragraph);
      if (latex) {
        await client.page.create({
          data: note("cdesktoptex", "Typesetting", [
            { type: "paragraph", attrs: { id: "latex" } },
          ], 2000),
        });
        await client.chatThread.create({
          data: { ...scope, pageId: "cdesktoptex", ...latexThread },
        });
      }
      if (composer) {
        const lecture = await client.chatThread.create({
          data: { ...scope, title: "Wave motion notes" },
        });
        const start = Date.now() - 200000;
        await client.chatMessage.createMany({
          data: Array.from({ length: 150 }, (_, i) => ({
            threadId: lecture.id,
            createdAt: new Date(start + i * 1000),
            ...(i % 2 ? {
              role: "assistant",
              body: "### Wave " + i + "\n\nCompare **speed**, wavelength and frequency.\n\n" +
                "In a fixed medium the distance per cycle decreases as the frequency increases. ".repeat(4) +
                "\n\n- Frequency (Hz)\n- Speed (m/s)\n\n| A | B |\n| --- | --- |\n| 3 | 5 |",
              meta: { provider: "codex", model: "gpt-6.3-astra", effort: "low" },
            } : {
              role: "user",
              userId: scope.createdById,
              body: "Question " + i + ". Explain the change in wavelength.",
            }),
          })),
        });
        await client.chatThread.create({
          data: {
            ...scope,
            title: "Autumn visit",
            messages: { create: { role: "user", userId: scope.createdById, body: "Review the plover count." } },
          },
        });
      }
      if (composer && process.platform === "darwin") {
        const { seedAgentUndo } = await import("./check-agent-undo.mjs");
        await seedAgentUndo(client, scope, paragraph);
      }
      if (jarvis) {
        await client.agentProfile.create({ data: { workspaceId, userId, name: "Latent AI" } });
        await client.chatThread.create({
          data: {
            ...scope, title: "Field trip archive",
            messages: { create: {
              role: "assistant", body: "The tide changed between observations.",
              meta: { provider: "codex", model: "gpt-6.3-astra", elapsedMs: 4800, steps: [
                { kind: "summary", id: "a", text: "## Matching dates\nTwo samples." },
                { kind: "tool", name: "read_page", state: "done", pageId: "fieldstart",
                  label: "Field notes", elapsedMs: 79, measure: { unit: "blocks", count: 3 } },
                { kind: "tool", name: "search_web", state: "error", elapsedMs: 904 },
              ] },
            } },
          },
        });
      }
      if (drafts) {
        const { localGuidePage } = await import("../../src/lib/local-guide-page.ts");
        const legacy = localGuidePage("zh", true);
        await client.page.create({
          data: note(draftPageId, legacy.title, legacy.content.content, 2003),
        });
      }
      if (composer || settings || jarvis || drafts) {
        // A provider label in the disposable database enables the toolbar.
        // No account, native capture, or generation is required by this check.
        await client.aiProviderConfig.create({
          data: {
            workspaceId,
            provider: "codex",
            model: "gpt-6.3-astra",
            enabled: true,
          },
        });
      }
      if (imports) {
        await client.page.create({
          data: note(importPageId, "Import check", [paragraph("before", "Keep this paragraph.")], 2001),
        });
      }
      if (meetings) {
        await client.page.create({
          data: note(meetingPageId, "Audio check", [
            { type: "meetingNotes", attrs: { id: "meeting", language: "zh-CN" } },
            paragraph("after", "Keep this paragraph."),
          ], 2001),
        });
      }
      if (comments || composer || settings) {
        await client.page.create({
          data: note(
            discussionId,
            "Survey notes",
            [
              paragraph("totals", "Report the total."),
              paragraph("tide", "Morning count at low tide."),
              paragraph("compare", "Compare both observations."),
              paragraph(
                "delayed",
                "Late returns should not interrupt writing.",
              ),
              paragraph("other", "Another passage."),
              ...(comments ? ["Notes", "Further reading"].map((text, index) => ({
                ...paragraph("heading_"+index, text), type: "heading", attrs: { id: "heading_"+index, level:index+1 },
              })) : []),
            ],
            2000,
          ),
        });
        await client.page.createMany({
          data: ["fieldstart", "fieldlong"].map((parentId, i) => ({
            ...note(
              "cdesktopduplicate" + i,
              "Tide log",
              [paragraph("log" + i, "Observation " + i)],
              5000,
            ),
            parentId,
          })),
        });
      }
      assert.equal(await client.propertyValue.count(), comments ? 6003 : 6000);
    } finally {
      await client.$disconnect();
    }
  } finally {
    await isolated.stop();
  }
}

function summary(values) {
  assert.ok(values.length, "missing timing samples");
  const xs = [...values].sort((a, b) => a - b);
  const round = (v) => Math.round(10 * v) / 10;
  const i = Math.floor(xs.length / 2);
  return {
    n: xs.length,
    median: round(xs.length % 2 ? xs[i] : (xs[i - 1] + xs[i]) / 2),
    p95: round(xs[Math.ceil(xs.length * 0.95) - 1]),
    max: round(xs.at(-1)),
  };
}

async function freePort() {
  const server = createServer();
  server.listen(0, host);
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, "exit");
  child.kill("SIGTERM");
  const timeout = setTimeout(() => child.kill("SIGKILL"), 6000);
  try {
    await closed;
  } finally {
    clearTimeout(timeout);
  }
}

async function health(child, url) {
  for (let n = 0; n < 140; n++) {
    if (child.exitCode !== null || child.signalCode !== null) break;
    try {
      const response = await fetch(url + "/api/health", {
        redirect: "error",
        signal: AbortSignal.timeout(1500),
      });
      await response.arrayBuffer();
      if (response.ok) return;
    } catch {
      /* Server is still starting. */
    }
    await delay(75);
  }
  throw new Error("The isolated benchmark server did not start.");
}

// Runs only in Playwright's disposable context. A frame plus a posted task
// approximates presentation latency. It is not a hardware display timestamp.
function observePage() {
  if (window !== window.top) return;
  const samples = (window.__measure = {});
  const add = (k, t) => {
    (samples[k] ??= []).push(performance.now() - t);
  };
  const paint = (key, t) =>
    requestAnimationFrame(() => setTimeout(() => add(key, t), 0));
  const path = () => location.pathname.split("/").at(-1);
  let pending = { key: "landing", id: "fieldstart", t: 0 };
  function look() {
    if (!pending || pending.id !== path()) return;
    const { id, key, t } = pending;
    const content =
      id === "fielddb"
        ? "tr[data-db-row]"
        : id === "fieldchart"
          ? '[data-editor-page="fieldchart"] .visual-output input[type=range]'
          : '[data-editor-page="' + id + '"] .ProseMirror';
    if (document.querySelector(content)) {
      pending = null;
      paint(key, t);
    }
  }
  new MutationObserver(look).observe(document, {
    childList: true,
    subtree: true,
  });
  document.addEventListener(
    "click",
    (event) => {
      const id = event.target.closest("a[href]")?.pathname?.split("/").at(-1);
      if (id && /^field(start|long|db|chart)$/.test(id))
        pending = { id, key: id, t: event.timeStamp };
    },
    true,
  );
  document.addEventListener(
    "beforeinput",
    (event) => {
      if (
        event.inputType === "insertText" &&
        event.target.closest(".ProseMirror")
      )
        paint("key-" + path(), event.timeStamp);
    },
    true,
  );
  document.addEventListener(
    "input",
    (event) => {
      if (event.target.matches("input[type=range]"))
        paint("slider", event.timeStamp);
    },
    true,
  );
}

async function measureTable(page) {
  const main = page.locator("main");
  const initial = await page.locator(".db-grid").evaluate((grid) => ({
    rows: grid.querySelectorAll("tr[data-db-row]").length,
    elements: grid.querySelectorAll("*").length,
    choiceOptions: grid.querySelectorAll(".db-choice option").length,
  }));
  const more = page.getByRole("button", { name: "Load more", exact: true });
  for (let offset = 100; offset < 400; offset += 100) {
    await main.evaluate((node) => (node.scrollTop = node.scrollHeight));
    await page
      .locator('tr[data-db-row="row' + (offset - 1) + '"]')
      .waitFor({ state: "attached" });
    await more.scrollIntoViewIfNeeded();
    const before = await main.evaluate((node) => node.scrollTop);
    await more.click();
    await page
      .locator('tr[data-db-row="row' + offset + '"]')
      .waitFor({ state: "attached" });
    await page.waitForTimeout(270);
    const after = await main.evaluate((node) => node.scrollTop);
    assert.ok(
      Math.abs(before - after) < 140,
      "Loading more moved the viewport.",
    );
  }
  await main.evaluate((node) => (node.scrollTop = 0));
  await page.waitForTimeout(280);
  await page.mouse.move(860, 520);
  await page.evaluate(() => {
    const stats = { frames: [], peak: 0, gaps: 0 };
    let last = performance.now(),
      frame;
    const sample = () => {
      const now = performance.now();
      stats.frames.push(now - last);
      last = now;
      const rows = document.querySelectorAll("tr[data-db-row]");
      stats.peak = Math.max(stats.peak, rows.length);
      const a = rows[0],
        b = rows[rows.length - 1];
      if (
        !a ||
        (a.dataset.dbRow !== "row0" && a.getBoundingClientRect().top > 168) ||
        (b.dataset.dbRow !== "row399" && b.getBoundingClientRect().bottom < 712)
      )
        stats.gaps++;
      frame = requestAnimationFrame(sample);
    };
    frame = requestAnimationFrame(sample);
    window.__stopTable = () => {
      cancelAnimationFrame(frame);
      return stats;
    };
  });
  for (const direction of [1, -1]) {
    for (let i = 0; i < 16; i++) {
      await page.mouse.wheel(0, direction * 720);
      await page.waitForTimeout(76);
    }
  }
  const { frames, peak, gaps } = await page.evaluate(() =>
    window.__stopTable(),
  );
  assert.ok(peak > 0 && peak < 100, "Expected a bounded set of table rows.");
  return { statusCount, initial, frames: summary(frames), peak, gaps };
}

async function measureBrowser(browser, url, rounds) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    locale: lang,
    deviceScaleFactor: 1,
  });
  await context.addInitScript(observePage);
  const page = await context.newPage();
  let errors = 0;
  page.on("pageerror", () => errors++);
  page.setDefaultTimeout(12000);
  const wait = (key, count = 1) =>
    page.waitForFunction(
      ([k, n]) => window.__measure[k]?.length >= n,
      [key, count],
    );
  const swap = async (name, key) => {
    const n = await page.evaluate((k) => window.__measure[k]?.length ?? 0, key);
    await page.getByRole("link", { name, exact: true }).click();
    await wait(key, n + 1);
  };
  const type = async (key, needle) => {
    await page.locator("main").getByText(needle).first().click();
    const editor = page.locator("div.tiptap.ProseMirror").first();
    await editor.press("End");
    const message = "forest observations";
    await editor.pressSequentially(message, { delay: 36 });
    await wait("key-" + key, message.length);
    assert.ok(
      (await editor.innerText()).includes(message),
      "Missing text in the active editor.",
    );
  };
  await page.goto(url + "/w/personal/fieldstart", { waitUntil: "networkidle" });
  await wait("landing");
  await type("fieldstart", /^Click here to type/);
  await swap("Long report", "fieldlong");
  await type("fieldlong", /^Begin here/);
  await swap("Field log", "fielddb");
  const table = await measureTable(page);
  await swap("Motion lab", "fieldchart");
  const slider = page.getByRole("slider", { name: "Slope", exact: true });
  await slider.scrollIntoViewIfNeeded();
  const box = await slider.boundingBox();
  assert.ok(box, "The plotted example has no slider");
  const y = box.y + box.height / 2;
  const values = [];
  for (const [a, b] of [
    [0.895, 0.116],
    [0.116, 0.895],
  ]) {
    await page.mouse.move(box.x + box.width * a, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * b, y, { steps: 12 });
    await page.mouse.up();
    values.push(await slider.inputValue());
  }
  assert.notEqual(
    values[0],
    values[1],
    "The slider moved the block instead of changing value.",
  );
  await swap("Welcome", "fieldstart");
  for (let i = 0; i < rounds; i++) {
    await swap("Long report", "fieldlong");
    await swap("Welcome", "fieldstart");
    await swap("Field log", "fielddb");
    await swap("Motion lab", "fieldchart");
    assert.equal(
      await slider.inputValue(),
      values[1],
      "The slider value did not survive navigation.",
    );
    await swap("Welcome", "fieldstart");
  }
  const measures = await page.evaluate(() => window.__measure);
  await page.reload();
  await wait("landing");
  assert.ok(
    (await page.locator("div.tiptap.ProseMirror").first().innerText()).includes(
      "forest observations",
    ),
    "The short edit did not persist.",
  );
  await swap("Long report", "fieldlong");
  assert.ok(
    (await page.locator("div.tiptap.ProseMirror").first().innerText()).includes(
      "forest observations",
    ),
    "The long edit did not persist.",
  );
  assert.equal(errors, 0, "Unexpected browser page errors.");
  return {
    table,
    latency: Object.fromEntries(
      Object.entries(measures).map(([name, samples]) => [
        name,
        summary(samples),
      ]),
    ),
  };
}

async function run() {
  if (!existsSync(join(source, "server.js"))) {
    throw new Error(
      "Build the standalone target first. See docs/DESKTOP_PERFORMANCE.md.",
    );
  }
  const engine = process.argv.includes("--webkit") ? webkit : chromium;
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "latent-benchmark-")));
  const server = join(directory, "app");
  let db, child, browser;
  try {
    cpSync(source, server, {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
      filter: (path) =>
        !basename(path).startsWith(".env") &&
        path !== join(source, "public") &&
        path !== join(source, ".next", "static"),
    });
    for (const assets of ["public", ".next/static"]) {
      symlinkSync(join(root, assets), join(server, assets), process.platform === "win32" ? "junction" : "dir");
    }
    const dataDir = join(directory, "data");
    await fixture(dataDir);
    // The guide runs against an isolated HOME, including its synthetic
    // OneDrive mount. Never give this test access to a signed-in account.
    const windows = process.platform === "win32";
    const guideSync = guide && (windows || process.platform === "darwin");
    const drive = join(windows ? directory : join(directory, "Library", "CloudStorage"), "OneDrive-Fixture");
    if (guideSync) mkdirSync(drive, { recursive: true });
    const port = await freePort();
    const url = "http://" + host + ":" + port;
    const texEnv = {};
    if (latex) {
      const {texEngine,texCache}=await import("../../src/server/latex-compiler.ts");
      texEnv.LATENT_TECTONIC=await texEngine();
      texEnv.LATENT_TEX_CACHE=texCache();
    }
    const t = performance.now();
    db = await startEmbeddedDatabase({ dataDir, log: quiet });
    const embedded = Math.round(performance.now() - t);
    child = spawn(process.execPath, [join(server, "server.js")], {
      cwd: server,
      stdio: "ignore",
      env: {
        PATH: process.env.PATH,
        HOME: directory,
        ...(windows ? {
          USERPROFILE: directory, APPDATA: directory, LOCALAPPDATA: directory,
          SystemRoot: process.env.SystemRoot, TEMP: directory, TMP: directory,
          OneDrive: guideSync ? drive : "",
        } : {}),
        LANG: "en_US.UTF-8",
        NODE_ENV: "production",
        PORT: String(port),
        HOSTNAME: host,
        NEXT_TELEMETRY_DISABLED: "1",
        LATENT_LOCAL: "1",
        ...(launch || opening || reading || blocks || bookmarks || motion ? { LATENT_RUNTIME: "desktop" } : {}),
        LATENT_DATA_DIR: dataDir,
        ...(guideSync ? { STORAGE_DIR: join(dataDir, "uploads"), AUTH_SECRET: randomBytes(32).toString("hex") } : {}),
        ...texEnv,
        DATABASE_URL: db.url,
      },
    });
    await health(child, url);
    const ready = Math.round(performance.now() - t);
    const first = await fetch(url + (guide ? "/" : "/w/personal/fieldstart"), {
      redirect: guide ? "follow" : "error",
      headers: guide ? { "Accept-Language": "zh-CN,zh;q=0.9" } : {},
      signal: AbortSignal.timeout(30000),
    });
    assert.ok(
      first.ok && (await first.text()).includes(guide ? "我的工作区" : "Field notes"),
      "Unexpected local workspace.",
    );
    const firstHtml = Math.round(performance.now() - t);
    browser = await engine.launch({ headless: true });
    const quick = process.argv.includes("--quick");
    let report;
    if (blocks) report = { blocks: await checkBlockGestures(browser, url) };
    else if (bookmarks) report = { bookmarks: await checkBookmarks(browser, url) };
    else if (launch) report = { launch: await checkLaunch(browser, url) };
    else if (reading) report = { reading: await checkReading(browser, url, quick ? 2 : 7, summary) };
    else if (opening) report = {
      opening: await checkOpening(browser, url, quick ? 1 : 5, summary),
      navigation: await checkNavigation(browser, url, quick ? 1 : 5, summary),
    };
    else if (search) report = { search: await checkSearch(browser, url, summary) };
    else if (motion) report = { activity: await checkActivity(browser, url) };
    else if (latex) report = { latex: await checkLatex(browser, url) };
    else if (settings) report = { settings: await checkSettings(browser, url) };
    else if (canvas) report = { canvas: await checkCanvas(browser, url) };
    else if (syncOnly) report = { sync: await checkDiscussionSync(browser, url) };
    else if (drafts) report = { drafts: await checkDrafts(browser, url) };
    else if (guide) report = { guide: await checkGuide(browser, url) };
    else if (jarvis) report = { jarvis: await checkJarvis(browser, url) };
    else if (composer) report = { composer: await checkComposer(browser, url) };
    else if (surfaces) report = { surfaces: await checkMotionSurfaces(browser, url) };
    else if (imports) report = { imports: await checkChatImport(browser, url) };
    else if (meetings) report = { meetings: await checkMeetings(browser, url, workspaceId) };
    else if (comments) report = { discussions: await checkDiscussions(browser, url) };
    else report = await measureBrowser(browser, url, quick ? 1 : 6);
    console.log(
      JSON.stringify(
        {
          engine: engine.name(),
          version: browser.version(),
          units: "ms",
          startup: { embedded, ready, firstHtml },
          ...report,
        },
        null,
        2,
      ),
    );
  } finally {
    await browser?.close().catch(() => {});
    await stop(child);
    await db?.stop();
    rmSync(directory, { recursive: true, force: true });
  }
}
run().catch((error) => {
  // Assertion headings can be identical across hundreds of UI checks.
  // Include only the test location, never an entire stack or page content.
  const site = error.stack?.match(/scripts\/desktop\/[\w-]+\.mjs:\d+:\d+/)?.[0];
  console.error(
    "Desktop benchmark failed.",
    site ?? "",
    error.name,
    String(error.message)
      .split("\n", error.name === "TimeoutError" ? 3 : 1)
      .join(" ")
      .slice(0, 260),
  );
  process.exitCode = 1;
});
