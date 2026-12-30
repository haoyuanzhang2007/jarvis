/** A synthetic 1,000-row database. Block all model traffic, including a
 * mistaken auto-send from the dashboard's Edit with AI entry point. */
import assert from "node:assert/strict";
import { expect } from "@playwright/test";

async function checkWidgetComposition(page, tiles, settings, button) {
  const name = page.locator(".dc-menu input").first();
  const search = page.locator(".dc-menu input").last();
  const label = tiles.last().locator("header strong");
  const visible = tiles.last().locator(".dc-record").first();
  async function compose(field, prefix, word, check) {
    await field.focus();
    await field.dispatchEvent("compositionstart", { data: "" });
    for (const text of ["m", "mei'tuan"]) {
      await field.evaluate((el, value) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
        el.dispatchEvent(new InputEvent("input", {
          bubbles: true, isComposing: true, inputType: "insertCompositionText", data: value,
        }));
      }, prefix + text);
      await expect(field).toHaveValue(prefix + text);
      await check();
    }
    if (!word) {
      await field.dispatchEvent("keydown", { key: "Escape", keyCode: 229, isComposing: true });
      await expect(field).toBeFocused();
    }
    await field.evaluate((el, [prefix, word]) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, prefix + word);
      el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: word }));
      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: word }));
    }, [prefix, word]);
    await expect(field).toHaveValue(prefix + word);
  }

  const unchanged = () => expect(label).toHaveText("Field notes");
  await compose(name, "Field notes", "", unchanged);
  await compose(name, "Field notes", "美团", unchanged);
  await expect(label).toHaveText("Field notes美团");
  await expect(visible).toBeVisible();
  await compose(search, "", "美团", () => expect(visible).toBeVisible());
  await expect(visible).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(settings).toBeFocused();

  await button("Undo").click();
  await expect(visible).toBeVisible();
  await expect(label).toHaveText("Field notes美团");
  await button("Undo").click();
  await unchanged();
  await button("Undo").click();
  await expect(label).toHaveText("Field note");
  await button("Redo").click();
  await unchanged();
  await button("Redo").click();
  await expect(label).toHaveText("Field notes美团");
  await button("Redo").click();
  await expect(visible).toHaveCount(0);
  await button("Undo").click();
  await button("Undo").click();
  await unchanged();
  await settings.click();
  await expect(name).toBeFocused();
  await expect(search).toHaveValue("");
}

export async function checkCanvas(browser, url) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 928 },
    locale: "en-US",
  });
  const page = await context.newPage();
  const errors = [];
  let turns = 0;
  page.on("pageerror", (error) => errors.push(error.name));
  page.setDefaultTimeout(16000);
  const surface = page.locator(".db-canvas");
  const tiles = surface.locator(".dc-tile");
  const button = (name, scope = surface) =>
    scope.getByRole("button", { name, exact: true }).first();
  async function create(name) {
    await page.locator(".db-add-view").click();
    await button(name, page.locator(".db-create-view")).click();
    await page.locator(".db-view-create").click();
    await expect(page.locator(".database-content")).toHaveAttribute(
      "data-view",
      name.toUpperCase(),
    );
    await surface.waitFor();
  }
  async function verifySaved(target, dashboard) {
    const canvas = target.locator(".db-canvas");
    if (dashboard) {
      const widgets = canvas.locator(".dc-tile");
      await expect(widgets).toHaveCount(4);
      await expect(widgets.last().locator("header")).toContainText(
        "Field notes",
      );
      await expect(widgets.last().locator(".dc-record").first()).toContainText(
        "Record 25",
      );
    } else {
      const control = canvas
        .locator("iframe")
        .contentFrame()
        .locator("#control");
      await expect(control).toBeVisible();
    }
    await expect(
      target.locator('[data-sonner-toast][data-type="error"]'),
    ).toHaveCount(0);
  }
  async function save(label) {
    const dashboard = label === "Done";
    // Chromium may discard unused bytes of the page stream after Next has
    // read the action result. Verify the committed view independently of
    // both the stream's lifetime and the first tab's optimistic state.
    const [response] = await Promise.all([
      page.waitForResponse((response) => {
        const request = response.request();
        return (
          request.method() === "POST" &&
          !!request.headers()["next-action"] &&
          request
            .postData()
            ?.includes(dashboard ? "Field notes" : "window.columns")
        );
      }),
      button(label).click(),
    ]);
    assert.equal(response.status(), 200);
    await verifySaved(page, dashboard);
    const peer = await context.newPage();
    peer.on("pageerror", (error) => errors.push(error.name));
    try {
      await peer.goto(page.url(), { waitUntil: "networkidle" });
      await verifySaved(peer, dashboard);
    } finally {
      await peer.close();
    }
    await verifySaved(page, dashboard);
    await page.reload({ waitUntil: "networkidle" });
    await verifySaved(page, dashboard);
  }
  async function drag(handle, offset, target) {
    await handle.scrollIntoViewIfNeeded();
    const bounds = await handle.boundingBox();
    const x = bounds.x + bounds.width / 2,
      y = bounds.y + bounds.height / 2;
    const dest = target ? await target.boundingBox() : { x, y };
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(dest.x + offset[0], dest.y + offset[1], { steps: 8 });
    await page.mouse.up();
  }
  try {
    await context.route(
      (address) =>
        address.origin !== url ||
        address.pathname.startsWith("/api/chat/stream"),
      (route) => {
        if (
          new URL(route.request().url()).pathname.startsWith("/api/chat/stream")
        )
          turns++;
        return route.abort();
      },
    );
    await page.goto(url + "/w/personal/fielddb?v=fieldtable", {
      waitUntil: "networkidle",
    });
    await page.locator("tr[data-db-row]").first().waitFor();
    // The desktop picker keeps its option list in the active popup only.
    const picker = page.locator('tr[data-db-row="row0"] .db-choice-trigger');
    await expect(page.locator(".db-grid .db-choice select")).toHaveCount(0);
    await picker.press("ArrowDown");
    const search = page.locator('.db-choice-popup [role="combobox"]');
    await expect(search).toBeFocused();
    await search.fill("Done");
    const options = page.locator('.db-choice-popup [role="option"]');
    await expect(options).toHaveCount(1);
    await expect(options).toHaveText("Done");
    await search.press("Escape");
    await expect(picker).toBeFocused();
    await create("Dashboard");
    await expect(tiles).toHaveCount(3);
    const count = surface.locator(".dc-number strong").first();
    const shown = Number((await count.innerText()).replaceAll(",", ""));
    assert.ok(shown > 25 && shown <= 1000);
    if (shown < 1000)
      await expect(surface.locator(".dc-tools")).toContainText(
        "Loaded records only",
      );
    await surface.locator(".dc-bars button").first().click();
    await surface.locator(".dc-list .dc-record").first().click();
    const peek = page.getByTestId("peek-drawer");
    await expect(peek).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(peek).toHaveCount(0);
    await button("Edit layout").click();
    const width = async () => (await tiles.first().boundingBox()).width;
    const before = await width();
    await drag(surface.locator(".dc-divider").first(), [64, 0]);
    await expect
      .poll(async () => Math.abs((await width()) - before - 64))
      .toBeLessThan(6);
    const line = surface.locator(".dc-row").first();
    const height = (await line.boundingBox()).height;
    await drag(surface.locator(".dc-bottom").first(), [0, 38]);
    await expect
      .poll(async () => Math.round((await line.boundingBox()).height - height))
      .toBe(38);
    await drag(surface.locator(".dc-grip").first(), [40, 65], tiles.last());
    await expect(line.locator(".dc-tile")).toHaveCount(1);
    await button("Undo").click();
    await expect(line.locator(".dc-tile")).toHaveCount(2);
    await button("Redo").click();
    await expect(line.locator(".dc-tile")).toHaveCount(1);
    await button("Cancel").click();
    await expect.poll(width).toBe(before);
    await button("Edit layout").click();
    await button("Add widget").click();
    const outgoing = page.locator(".dc-menu:has(.dc-kinds)");
    await outgoing.waitFor({ state: "visible" });
    // Open settings as soon as the creation menu exits, while its delayed
    // focus return can still steal the new input and dismiss the popover.
    await outgoing.evaluate((menu) => {
      const observer = new MutationObserver(() => {
        if (menu.isConnected) return;
        observer.disconnect();
        const buttons = document.querySelectorAll(".dc-widget-menu");
        buttons[buttons.length - 1].click();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    await button("List", page.locator(".dc-kinds")).click();
    await expect(tiles).toHaveCount(4);
    await expect(outgoing).toHaveCount(0);
    const settings = surface.locator(".dc-widget-menu").last();
    const name = page.locator(".dc-menu input").first();
    await expect(name).toBeFocused();
    await page.keyboard.type("Field");
    await page.evaluate(() => new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done)),
    ));
    await page.keyboard.type(" notes");
    await expect(name).toBeFocused();
    await expect(name).toHaveValue("Field notes");
    await page.keyboard.press("Escape");
    await expect(settings).toBeFocused();
    await settings.click();
    await expect(name).toBeFocused();
    await expect(name).toHaveValue("Field notes");
    await checkWidgetComposition(page, tiles, settings, button);
    await page.locator(".dc-menu input").last().fill("Record 25");
    await page.keyboard.press("Escape");
    await expect(settings).toBeFocused();
    await save("Done");
    await create("Custom");
    const iframe = surface.locator("iframe");
    await expect(iframe).toHaveAttribute("sandbox", "allow-scripts");
    const frame = iframe.contentFrame();
    await expect(frame.locator("article")).toHaveCount(24);
    await frame.locator("#more").click();
    await expect(frame.locator("article strong").first()).toHaveText(
      "Record 25",
    );
    await frame.locator("input").fill("Record " + shown);
    await expect(frame.locator("article")).toHaveCount(1);
    await button("Edit view").click();
    await surface.locator(".dc-fields input").first().check();
    await button("Preview").click();
    await expect(frame.locator("article p").first()).toContainText("Status");
    const source = surface.locator("textarea");
    await source.fill(`<button id="control">Show</button><output></output>
      <script>const b=document.querySelector('button');b.addEventListener('click',()=>{
        document.querySelector('output').textContent = window.columns.join(',')+" / "+window.records.length;
      });</script>`);
    await save("Save");
    await frame.locator("#control").click();
    await expect(frame.locator("output")).toHaveText("Status / " + shown);
    await button("Edit with AI").click();
    await expect(
      page.locator("aside#assistant-panel .assistant-input"),
    ).toHaveValue(/custom view/i);
    const blank = await context.newPage();
    blank.on("pageerror", (error) => errors.push(error.name));
    try {
      await blank.goto(url + "/w/personal", { waitUntil: "networkidle" });
      await blank.locator("#sidebar-new").click();
      await blank.getByRole("menuitem", { name: "New database", exact: true }).click();
      const title = blank.locator("textarea.latent-page-title").first();
      const grid = blank.locator(".db-grid");
      await expect(blank.locator(".database-content")).toHaveAttribute("data-view", "TABLE");
      await expect(blank.locator(".db-tab")).toHaveCount(1);
      await expect(grid.locator("thead .db-header-menu")).toHaveCount(1);
      await expect(grid.locator("thead")).toContainText("Name");
      await expect(title).toHaveAttribute("placeholder", "New database");
      await expect(title).toHaveValue("");
      await expect(title).toBeFocused();
      for (const text of ["课堂记录", ""]) {
        await title.fill(text);
        const write = blank.waitForResponse(response =>
          response.url() === url + "/api/desktop/document" &&
          response.request().method() === "PATCH",
        );
        await blank.keyboard.press("Enter");
        const response = await write;
        assert.equal(response.status(), 200);
        assert.equal(response.request().postDataJSON().title, text || "New database");
        await expect(title).toBeFocused();
        await blank.reload({ waitUntil: "networkidle" });
        await expect(title).toHaveValue(text);
        await expect(grid).toBeVisible();
        await expect(grid.locator("tr[data-db-row]")).toHaveCount(0);
      }
    } finally {
      await blank.close();
    }
    assert.equal(turns, 0);
    assert.deepEqual(errors, []);
    return {
      records: shown,
      widgets: 4,
      savedInSecondTab: true,
      peek: true,
      drag: true,
      undo: true,
      custom: true,
      draft: true,
      popoverFocus: true,
      widgetComposition: true,
      emptyDatabase: true,
      turns,
    };
  } finally {
    await context.close();
  }
}
