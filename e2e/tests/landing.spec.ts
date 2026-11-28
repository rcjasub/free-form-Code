import { expect, test } from "@playwright/test";
import { USER_STATE } from "../global-setup";

test("the first page is a canvas to draw on, not a sign-in form", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/canvas\/local$/);
  await expect(page.getByTitle(/^Rectangle/)).toBeVisible();
  // signing in is still a click away
  await page.goto("/login");
  await expect(page.getByRole("button", { name: "Register" })).toBeVisible();
});

test.describe("signed in", () => {
  test.use({ storageState: USER_STATE });

  test("the first page is your canvases", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/dashboard$/);
  });
});
