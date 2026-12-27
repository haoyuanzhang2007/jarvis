import { expect, type Page } from "@playwright/test";

/** Go through the same slash command and transient picker as a user. */
export async function attachmentPicker(page: Page, kind: "image" | "pdf") {
  const editor = page.locator(".ProseMirror").first();
  await editor.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/" + kind);
  const option = page
    .getByRole("option", { name: kind === "image" ? /^Image\b/i : /^PDF\b/i })
    .first();
  await expect(option).toBeVisible();
  await option.click();
  const input = page.locator('.media-picker input[type="file"]');
  await expect(input).toHaveCount(1);
  return input;
}

export async function editImageCaption(page: Page) {
  const image = page.locator(".ProseMirror .latent-image-block").last();
  await expect(image).toBeVisible({ timeout: 30_000 });
  await image.hover();
  await image.getByRole("button", { name: "Image caption" }).click();
  return image.getByRole("textbox", { name: "Image caption" });
}

export async function alignImage(
  page: Page,
  align: "left" | "center" | "right",
) {
  const block = page.locator(".ProseMirror .latent-image-block").first();
  await block.hover();
  await block.getByRole("button", { name: "Image alignment" }).click();
  await page.getByTestId("image-align-" + align).click();
}
