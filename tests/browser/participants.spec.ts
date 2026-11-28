import { test, expect } from "@playwright/test";
import { mockAuthenticatedSession } from "./auth-fixture";
for (const [path, participant] of [
  ["/match", { client_id: null, pitchee_id: "00000000-0000-4000-8000-000000000001", pitch_prompt: "Listener" }],
  ["/pitch", { client_id: "00000000-0000-4000-8000-000000000001", pitchee_id: null, pitch_prompt: null }],
  ["/sophia", { client_id: "00000000-0000-4000-8000-000000000001", pitchee_id: "00000000-0000-4000-8000-000000000001", pitch_prompt: "Listener" }],
  ["/match", null],
] as const) {
  test(`${path} denies ${participant === null ? "missing participation" : "unavailable permission"}`, async ({ page }) => {
    await mockAuthenticatedSession(page);
    await page.route("**/api/participant", route => route.fulfill({ json: participant === null ? null : { id: "00000000-0000-4000-8000-000000000001", name: "Test", sophia_id: null, ...participant } }));
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Conversation unavailable" })).toBeVisible();
    if (path === "/sophia") await expect(page.locator("main")).toContainText("not provisioned for Sophia");
    await expect(page.getByRole("button", { name: "Start conversation", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Log out", exact: true })).toBeVisible();
  });
}
test("logout preserves the pitch destination through the next Google sign-in", async ({ page }) => {
  await mockAuthenticatedSession(page);
  await page.route("**/api/auth/sign-out", route => route.fulfill({ json: { success: true } }));
  await page.goto("/pitch/?from=logout#start");
  await page.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in/);
  expect(new URL(page.url()).searchParams.get("returnTo")).toBe("/pitch?from=logout#start");
  await page.route("**/api/auth/sign-in/social", async route => {
    expect(route.request().postDataJSON().callbackURL).toBe("/pitch?from=logout#start");
    await route.fulfill({ status: 503, json: { message: "test" } });
  });
  await page.getByRole("button", { name: "Sign in with Google" }).click();
  await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
});
test("failed logout keeps the page and explains the failure", async ({ page }) => {
  await mockAuthenticatedSession(page);
  await page.route("**/api/auth/sign-out", route => route.fulfill({ status: 500, json: { message: "Unavailable" } }));
  await page.goto("/pitch");
  await page.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Could not sign out");
  await expect(page).toHaveURL(/\/pitch$/);
});
