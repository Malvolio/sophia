import { test, expect } from "@playwright/test";
import type { makeRuntimeHarness } from "./fixtures/runtime-harness";

declare global {
  interface Window { runtimeHarness: ReturnType<typeof makeRuntimeHarness> }
}

test("context-injected runtime survives StrictMode/remounts and finalizes only at teardown", async ({ page }) => {
  // Home mounts no conversation. Test setup installs its own runtime, not the singleton.
  await page.goto("/?demo=1");
  await page.route("https://images.unsplash.com/**", (route) => route.fulfill({
    contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="teal"/></svg>',
  }));
  const fixture = `/@fs${process.cwd()}/tests/browser/fixtures/runtime-harness.tsx`;
  await page.evaluate(async (url) => {
    const { makeRuntimeHarness } = await import(url);
    window.runtimeHarness = makeRuntimeHarness();
    window.runtimeHarness.mount();
  }, fixture);
  try {
    await page.getByRole("button", { name: "Start conversation", exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.runtimeHarness.counts)).toEqual({ acquired: 1, released: 0, started: 1, ended: 0 });
    await page.getByRole("button", { name: "Image 1", exact: true }).click();
    await expect(page.getByRole("img")).toHaveCount(1);
    await page.evaluate(() => window.runtimeHarness.unmount());
    await expect.poll(() => page.evaluate(() => window.runtimeHarness.counts.ended)).toBe(1);
    await expect(page.getByRole("img")).toHaveCount(0);
    await page.evaluate(() => window.runtimeHarness.mount());
    await page.getByRole("button", { name: "Start conversation", exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.runtimeHarness.counts)).toEqual({ acquired: 1, released: 0, started: 2, ended: 1 });
    // The retained service must use the new mount's image presenter/state setter.
    await page.getByRole("button", { name: "Image 1", exact: true }).click();
    await expect(page.getByRole("img")).toHaveCount(1);
  } finally {
    await page.evaluate(() => window.runtimeHarness.dispose());
  }
  await expect.poll(() => page.evaluate(() => window.runtimeHarness.counts)).toEqual({ acquired: 1, released: 1, started: 2, ended: 2 });
});
