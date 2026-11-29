import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { startAsGuest } from "./helpers";

// A PNG's width and height, from its header.
function pngSize(file: string) {
  const b = readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

async function drawRectangle(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.getByTitle(/^Rectangle/).click();
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
}

async function openExport(page: Page, { expectPreview = true } = {}) {
  await page.mouse.move(20, 300); // the side menu opens on hover
  await page.getByText("Export image", { exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Export image" });
  if (expectPreview) await expect(dialog.getByRole("img", { name: "Preview of the exported image" })).toBeVisible();
  return dialog;
}

test.beforeEach(async ({ page }) => {
  await startAsGuest(page);
});

test("exports the canvas as a PNG at 100%, however it's zoomed, and twice as big at 2x", async ({ page }) => {
  await drawRectangle(page, { x: 450, y: 250 }, { x: 650, y: 350 }); // 200 x 100 on screen at 100%
  // zoomed out (Ctrl + scroll): the picture is still drawn at 100%
  await page.mouse.move(700, 600);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 300);
  await page.keyboard.up("Control");

  const dialog = await openExport(page);
  await dialog.getByRole("radio", { name: "1×" }).click();
  const [one] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: /PNG/ }).click()]);
  expect(one.suggestedFilename()).toMatch(/^free-form-\d{4}-\d{2}-\d{2}\.png$/);
  const size1 = pngSize(await one.path());
  // the rectangle plus a margin on each side, give or take its stroke
  expect(size1.w).toBeGreaterThan(240);
  expect(size1.w).toBeLessThan(270);
  expect(size1.h).toBeGreaterThan(140);
  expect(size1.h).toBeLessThan(170);

  await dialog.getByRole("radio", { name: "2×" }).click();
  const [two] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: /PNG/ }).click()]);
  const size2 = pngSize(await two.path());
  expect(size2.w).toBe(size1.w * 2);
  expect(size2.h).toBe(size1.h * 2);
});

test("only selected crops to the selection; with nothing drawn there's nothing to export", async ({ page }) => {
  const dialog0 = await openExport(page, { expectPreview: false });
  await expect(dialog0.getByText("Nothing on the canvas to export yet.")).toBeVisible();
  await expect(dialog0.getByRole("button", { name: /PNG/ })).toBeDisabled();
  await dialog0.getByRole("button", { name: "Close" }).click();

  await drawRectangle(page, { x: 450, y: 250 }, { x: 550, y: 300 });
  await drawRectangle(page, { x: 700, y: 400 }, { x: 900, y: 550 });
  await page.keyboard.press("Escape");
  await page.mouse.click(451, 275); // select the small one

  const dialog = await openExport(page);
  const width = () => dialog.getByRole("img").evaluate((i: HTMLImageElement) => i.naturalWidth);
  await expect.poll(width).toBeLessThan(160); // just the small rectangle
  await dialog.getByText("Only selected").click();
  await expect.poll(width).toBeGreaterThan(450); // both
});
