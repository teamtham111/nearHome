import { test, expect } from "@playwright/test";

test.describe("Homepage feature cards", () => {
  test("show the four features and lead to the full sample comparison", async ({ page }) => {
    await page.goto("/");
    const features = page.locator("#features");
    await expect(features.getByRole("heading", { level: 3 })).toHaveText(["Public transport connectivity", "Driving connectivity", "Value for money", "Investment potential"]);
    await expect(features.getByText("Areas you can reach by direct bus")).toBeVisible();

    await features.getByRole("link", { name: "See a full sample comparison" }).click();
    await expect(page).toHaveURL(/\/sample-comparison$/);
    await expect(page.getByRole("heading", { level: 1, name: "What your comparison looks like" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Investment potential" })).toBeVisible();
  });

  test("the investment slider and growth buttons change the gain", async ({ page }) => {
    await page.goto("/");
    const card = page.getByRole("article", { name: "Investment potential" });
    await card.scrollIntoViewIfNeeded();
    await card.getByRole("slider", { name: /Years until you sell/ }).fill("5");
    await expect(card.locator(".nh-vc-gain")).toHaveText("+6.0%");
    await card.getByRole("button", { name: "Fast 4.2%" }).click();
    await expect(card.locator(".nh-vc-gain")).toHaveText("+15.6%");
  });

  test("shows finished graphics without animation when motion is reduced", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    const card = page.getByRole("article", { name: "Investment potential" });
    await expect(card.locator(".nh-vc-gain")).toHaveText("+7.5%");
    await expect(page.getByRole("button", { name: /^Replay/ })).toHaveCount(0);
  });
});
