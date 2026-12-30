import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { expect } from "@playwright/test";

// These are original, self-contained fixtures. The check cannot call a
// model, reach a CDN or start package preparation.
const doc = String.raw`\documentclass[12pt]{article}
\usepackage{amsmath,amssymb}
\usepackage{tikz}
\newcommand{\norm}[1]{\left\lVert #1\right\rVert}
\begin{document}
\section{Waves}
\begin{align}
f(x)&=\sin x \label{eq:f}\\
\norm{f}^2&=\int_0^\pi f(x)^2\,dx=\frac\pi2.
\end{align}
See Eq.~\eqref{eq:f}.
\newpage
\begin{tikzpicture}
\draw[->] (-.3,0)--(7,0);
\draw[blue,very thick,domain=0:6.28,samples=100] plot (\x,{sin(\x r)});
\end{tikzpicture}
\end{document}`;
const integral = String.raw`\int_0^\pi \sin x\,dx=2,\quad\sum_{n=1}^\infty\frac{1}{n^2}=\frac{\pi^2}{6}`;
const line = "The period and frequency of a wave.";
const time = () => performance.now();

// Exercise a stored assistant answer in the real sidebar, with no model
// request, no provider credentials and the same source used in the editor.
export const latexThread = {
  id: "cdesktoptexthread00001",
  title: "Typesetting in context",
  messages: {
    create: [
      {
        role: "assistant",
        body: [
          "Period $T=1/f$.",
          "",
          "$$",
          "E=mc^2",
          "$$",
          "",
          "```latex",
          doc,
          "```",
          "",
          "```latex",
          "\\frac{1}{2}",
          "```",
        ].join("\n"),
      },
    ],
  },
};

export async function checkLatex(browser, url) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "en-US",
    acceptDownloads: true,
  });
  const page = await context.newPage();
  const errors = [];
  const unexpected = [];
  const calls = [];
  await context.route("**/*", (route) => {
    const req = route.request();
    const address = new URL(req.url());
    if (
      address.origin !== url ||
      address.pathname.startsWith("/api/chat") ||
      address.pathname.startsWith("/_latent/meeting/") ||
      (address.pathname === "/api/latex/setup" &&
        req.postDataJSON()?.action !== "status")
    ) {
      unexpected.push(address.pathname.slice(0, 40));
      return route.abort();
    }
    if (address.pathname === "/api/latex") calls.push(req.postDataJSON().kind);
    return route.continue();
  });
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.name));
  const editor = page
    .locator('[data-editor-page="cdesktoptex"] .ProseMirror')
    .first();
  const dialog = page.locator(".tex-popover");
  const field = dialog.locator("textarea");
  const apply = dialog.getByRole("button", { name: "Apply", exact: true });
  const block = editor.locator(
    ".latent-math-block[data-equation-engine=katex]",
  );
  const article = editor.locator("[data-tex-output][data-article]");
  const slash = async (command) => {
    await page.keyboard.type("/" + command, { delay: 40 });
    const selected = page
      .locator('.slash-palette [aria-selected="true"]')
      .first();
    await expect(selected).toContainText(
      { latex: "Block equation", tex: "LaTeX document", "inline equation": "Inline equation" }[
        command
      ],
    );
    await page.keyboard.press("Enter");
    await expect(field).toBeFocused();
  };
  const file = async (button, extension) => {
    const downloading = page.waitForEvent("download");
    await button.click();
    const item = await downloading;
    assert.equal(item.suggestedFilename(), "LaTeX." + extension);
    const bytes = await readFile(await item.path());
    if (extension === "pdf")
      assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
    else assert.equal(bytes.toString(), doc);
    await item.delete();
  };
  const afterSave = async (applyEdit) => {
    const savedArticle = page.waitForResponse(
      (response) =>
        response.url() === new URL("/api/desktop/document", page.url()).href &&
        response.request().headers()["x-latent-page"] === "cdesktoptex" &&
        response.request().method() === "POST" &&
        response.request().postData()?.includes("documentclass") === true,
    );
    await applyEdit();
    // Cached page chrome may still say "Saved" before the debounce fires.
    // Wait for this specific document's confirmed write before navigating.
    const saved = await savedArticle;
    assert.ok(saved.ok());
    const receipt = await saved.json();
    assert.equal(receipt.ok, true);
    assert.ok(Number.isFinite(Date.parse(receipt.updatedAt)));
    await expect(page.getByTestId("page-title-bar")).toHaveAttribute("data-page-updated", receipt.updatedAt);
    await expect(
      page.getByText("Saved", { exact: true }).first(),
    ).toBeVisible();
    await page.waitForLoadState("networkidle");
  };
  try {
    await page.goto(url + "/w/personal/cdesktoptex", {
      waitUntil: "networkidle",
    });
    await editor.locator("p").first().click();
    await page.keyboard.insertText(line);
    await page.keyboard.press("Enter");
    await slash("latex");
    await field.fill(integral);
    await apply.click();
    await expect(block.locator(".katex-display")).toBeVisible();
    const height = await block.evaluate((node) => node.offsetHeight);
    assert.ok(height > 85 && height < 120);
    // A horizontally scrollable equation must not trap vertical wheel input.
    const mathScroll = block.locator(".latent-math-render");
    await expect(mathScroll).toHaveCSS("overscroll-behavior-x", "contain");
    await expect(mathScroll).toHaveCSS("overscroll-behavior-y", "auto");
    await expect(editor).toBeFocused();
    await page.keyboard.insertText("After display math.");
    await expect(block).toHaveAttribute("data-latex", integral);
    await block.click();
    await expect(field).toHaveValue(integral);
    await expect
      .poll(() => field.evaluate((e) => [e.selectionStart, e.selectionEnd]))
      .toEqual([0, integral.length]);
    await field.fill("\\frac{x}{");
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(apply).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // A second command-right at the end must not select the next formula.
    await editor.locator("p").first().click();
    await page.keyboard.press("Meta+ArrowRight");
    await page.keyboard.press("Meta+ArrowRight");
    await page.keyboard.insertText(" Given ");
    await slash("inline equation");
    await field.fill("T=\\frac{1}{f}");
    await apply.click();
    await expect(editor).toBeFocused();
    await page.keyboard.insertText(", solve.");
    await expect(block).toHaveAttribute("data-latex", integral);
    await expect(editor.locator(".latent-math-inline .katex")).toBeVisible();
    assert.equal(calls.length, 0, "ordinary equations stay synchronous");
    await block.click();
    await dialog
      .getByRole("button", { name: "Expand editor", exact: true })
      .click();
    const force = dialog.getByRole("button", {
      name: "Use XeLaTeX",
      exact: true,
    });
    await force.click();
    await expect(force).toHaveAttribute("aria-pressed", "true");
    await expect(field).toHaveValue("% !TeX program = xelatex\n" + integral);
    await expect(dialog.locator(".tex-sheet")).toHaveCSS("overscroll-behavior-y", "auto");
    await expect(dialog.locator(".tex-sheet canvas")).toBeVisible({
      timeout: 30000,
    });
    await expect
      .poll(() => dialog.locator(".tex-sheet canvas").evaluate((c) => c.width))
      .toBeGreaterThan(100);
    // The outside 1pt border of an embedded formula must not paint an
    // opaque rectangle over the dark theme or over a colored callout.
    expect(
      await dialog
        .locator(".tex-sheet canvas")
        .evaluate(
          (canvas) => canvas.getContext("2d").getImageData(0, 0, 1, 1).data[3],
        ),
    ).toBe(0);
    await force.click();
    await expect(field).toHaveValue(integral);
    await expect(dialog.locator(".katex-display")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await editor.getByText("After display math.").click();
    await page.keyboard.press("Meta+ArrowRight");
    await page.keyboard.press("Enter");
    await slash("tex");
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "waves.tex",
      mimeType: "application/x-tex",
      buffer: Buffer.from(doc),
    });
    await expect(field).toHaveValue(doc);
    const start = time();
    await expect(apply).toBeEnabled({ timeout: 30000 });
    await expect(dialog.locator(".pdf-stage canvas")).toBeVisible({
      timeout: 15000,
    });
    const preview = Math.round(time() - start);
    await dialog
      .getByRole("button", { name: "Next page", exact: true })
      .click();
    await expect(
      dialog.getByRole("textbox", { name: "Page number" }),
    ).toHaveValue("2");
    await dialog
      .getByRole("button", { name: "Full screen", exact: true })
      .click();
    await expect(page.locator(".pdf-modal canvas")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".pdf-modal")).toHaveCount(0);
    await expect(field).toHaveValue(doc);
    await file(
      dialog.getByRole("button", { name: "Download .tex source" }),
      "tex",
    );
    await file(dialog.getByRole("button", { name: "Download PDF" }), "pdf");
    await afterSave(async () => {
      await apply.click();
      await expect(article.locator("canvas")).toBeVisible({ timeout: 15000 });
    });
    await page.reload({ waitUntil: "networkidle" });
    await expect(article.locator("canvas")).toBeVisible({ timeout: 20000 });
    await expect(editor.locator(".katex")).toHaveCount(2);
    await article
      .getByRole("button", { name: "Next page", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    await article
      .getByRole("button", { name: "Edit LaTeX source", exact: true })
      .click();
    await expect(field).toHaveValue(doc);
    await expect(field).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await page.evaluate(() =>
      window.dispatchEvent(new CustomEvent("latent:shell:settings")),
    );
    const settings = page.locator(".settings-window");
    const search = settings.locator(".settings-search input");
    await expect(search).toBeFocused({ timeout: 15000 });
    await search.fill("xelatex");
    await search.press("Enter");
    await settings.locator('[data-setting="latex"] button').click();
    await expect(settings.locator(".tex-setup-ready")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(settings).not.toBeVisible();
    await page.evaluate(
      (threadId) =>
        window.dispatchEvent(
          new CustomEvent("latent:open-chat", { detail: { threadId } }),
        ),
      latexThread.id,
    );
    const panel = page.locator("aside#assistant-panel");
    // Opening a stored answer with no model must not reserve an empty
    // execution row. The model-enabled case is covered by checkComposer.
    await expect(panel.locator(".chat-execution-row")).toHaveCount(0);
    await expect(panel.locator("textarea.assistant-input")).toHaveCSS("height", "40px");
    await expect(panel.locator(".assistant-composer")).toHaveCSS("height", "96px");
    await expect(
      panel.locator(".answer-equation:not(.display-equation) .katex"),
    ).toBeVisible({
      timeout: 15000,
    });
    const answer = panel.locator("[data-tex-output][data-article]");
    await answer.scrollIntoViewIfNeeded();
    await expect(answer.locator("canvas")).toBeVisible({ timeout: 15000 });
    await answer
      .getByRole("button", { name: "Next page", exact: true })
      .click();
    await expect(
      answer.getByRole("textbox", { name: "Page number" }),
    ).toHaveValue("2");
    await expect(
      panel.locator("pre").filter({ hasText: "\\frac" }),
    ).toHaveCount(1);
    const bar = answer.locator(".latent-pdf-bar");
    expect(
      await bar.evaluate(
        (el) => el.scrollWidth <= el.clientWidth && el.offsetHeight <= 42,
      ),
    ).toBe(true);
    const mod = process.platform === "darwin" ? "Meta" : "Control";
    await answer
      .getByRole("button", { name: "Insert into page", exact: true })
      .click();
    await expect(article).toHaveCount(2);
    await expect(editor).toBeFocused();
    await expect(
      editor.locator(".latent-math-block[data-equation-engine=latex]").last(),
    ).toHaveAttribute("data-latex", doc);
    await page.keyboard.press(mod + "+z");
    await expect(article).toHaveCount(1);
    await page.keyboard.press(mod + "+Shift+z");
    await expect(article).toHaveCount(2);
    await page.keyboard.press(mod + "+z");
    await expect(article).toHaveCount(1);
    // The editor is inert behind full-screen chat. A successful insert
    // reveals it and the next Cmd+Z must undo the insert, not edit a draft.
    await panel.getByRole("button", { name: "Chat actions" }).click();
    await page
      .getByRole("menuitem", { name: "Full screen", exact: true })
      .click();
    await expect(page.locator("#main")).toHaveJSProperty("inert", true);
    const formula = panel.locator(".answer-equation-block");
    await formula.hover();
    await formula
      .getByRole("button", { name: "Insert into page", exact: true })
      .click();
    await expect(block).toHaveCount(2);
    await expect(block.last()).toHaveAttribute("data-latex", "E=mc^2");
    await expect(page.locator("#main")).toHaveJSProperty("inert", false);
    await expect(page.locator(".assistant-dock")).toHaveCSS("width", "360px");
    await expect(editor).toBeFocused();
    await page.keyboard.press(mod + "+z");
    await expect(block).toHaveCount(1);
    await expect(block).toHaveAttribute("data-latex", integral);
    await afterSave(async () => {
      await answer
        .getByRole("button", { name: "Insert into page", exact: true })
        .click();
      await expect(article).toHaveCount(2);
      await expect(editor).toBeFocused();
    });
    await page.reload({ waitUntil: "networkidle" });
    await expect(article).toHaveCount(2);
    await expect(
      editor.locator(".latent-math-block[data-equation-engine=latex]").last(),
    ).toHaveAttribute("data-latex", doc);
    await expect(block).toHaveCount(1);
    await expect(block).toHaveAttribute("data-latex", integral);
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpected, []);
    return {
      preview,
      blockHeight: height,
      requests: calls.length,
      pages: 2,
      sourcePreserved: true,
      sidebarPreview: true,
      insertAndUndo: true,
      fullScreenInsert: true,
      downloads: 2,
      aiRequests: 0,
    };
  } finally {
    await context.close();
  }
}
