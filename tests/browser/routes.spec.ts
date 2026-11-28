import { mockAuthenticatedSession } from "./auth-fixture";
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => { await mockAuthenticatedSession(page); });

test("home is informational and all three pages are reachable only by URL", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Matchmaking that gets to know you." })).toBeVisible();
  await expect(page.getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("link")).toHaveCount(0);
  await page.goto("/match");
  await expect(page.getByRole("heading", { name: "Let's start with you." })).toBeVisible();
  await expect(page.getByRole("link")).toHaveCount(0);
  await page.goto("/pitch");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Talk about Project Yente" })).toBeVisible();
  await expect(page.getByRole("link")).toHaveCount(0);
});

test("pitch demo uses a project conversation", async ({ page }) => {
  await page.goto("/pitch?demo=1");
  await page.getByRole("button", { name: "Start conversation", exact: true }).click();
  await expect(page.getByRole("status").first()).toHaveText("Connected");
  await page.waitForTimeout(1000);
  await page.getByRole("button", { name: "End conversation" }).click();
  await expect(page.getByText(/Project Yente explores personal matchmaking/)).toBeVisible();
  await expect(page.locator(".transcript li").first()).toContainText("Project Yente");
});
