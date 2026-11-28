import { test, expect } from "@playwright/test";
import { mockAuthenticatedSession } from "./auth-fixture";

test("compiled frontend keeps API and authentication requests on its own origin", async ({ page }) => {
  test.skip(process.env.PLAYWRIGHT_PRODUCTION !== "1", "Production build check");
  await page.addInitScript(() => {
    const original = window.fetch;
    const requests: { url: string; credentials?: RequestCredentials }[] = [];
    Object.assign(window, { observedFetches: requests });
    Object.defineProperty(window, "fetch", { value: (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), credentials: init?.credentials });
      return original(input, init);
    } });
  });
  await mockAuthenticatedSession(page);
  await page.goto("/pitch");
  await expect(page.getByRole("button", { name: "Start conversation", exact: true })).toBeVisible();
  const requests = await page.evaluate(() => Reflect.get(window, "observedFetches") as { url: string; credentials?: string }[]);
  const participant = requests.find((request) => new URL(request.url, page.url()).pathname === "/api/participant");
  expect(participant).toBeDefined();
  expect(new URL(participant!.url, page.url()).origin).toBe(new URL(page.url()).origin);
  expect(participant!.credentials ?? "same-origin").toBe("same-origin");
  const auth = requests.find((request) => request.url.includes("/api/auth/get-session"));
  expect(auth).toBeDefined();
  expect(new URL(auth!.url, page.url()).origin).toBe(new URL(page.url()).origin);
});


test("production deep links reload through the SPA fallback", async ({ page }) => {
  test.skip(process.env.PLAYWRIGHT_PRODUCTION !== "1", "Production build check");
  await mockAuthenticatedSession(page);
  for (const path of ["/pitch", "/match"]) {
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    await page.reload();
    await expect(page.getByRole("button", { name: "Start conversation", exact: true })).toBeVisible();
  }
});
