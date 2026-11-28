import { mockAuthenticatedSession } from "./auth-fixture";
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => { await mockAuthenticatedSession(page); });

test("demo finishes with both speakers and starts over cleanly", async ({ page }) => {
  await page.goto("/match?demo=1");
  await expect(page.getByText("UI demo · simulated")).toBeVisible();
  await page.getByRole("button", { name: "Start conversation", exact: true }).click();
  await expect(page.getByRole("status").first()).toHaveText("Connected · Listening");
  await page.waitForTimeout(2100);
  await expect(page.getByRole("heading", { name: "Your conversation" })).toHaveCount(0);
  await page.getByRole("button", { name: "End conversation" }).click();
  await expect(page.getByRole("heading", { name: "Your conversation" })).toBeVisible();
  await expect(page.getByText("Hi, I'm your AI consultant. What brings you here?", { exact: true })).toBeVisible();
  await expect(page.getByText("I'd like to meet someone who enjoys the little things.", { exact: true })).toBeVisible();
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download transcript" }).click();
  expect((await downloaded).suggestedFilename()).toBe("match.txt");
  await page.getByRole("button", { name: "Start a new conversation" }).click();
  await page.getByRole("button", { name: "End conversation" }).click();
  await expect(page.getByText("No speech transcript was received.")).toBeVisible();
  expect(await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length, cookie: document.cookie }))).toEqual({ local: 0, session: 0, cookie: "" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("denied microphone is understandable and retryable", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { value: () => Promise.reject(new DOMException("Denied", "NotAllowedError")) });
  });
  await page.goto("/match");
  await page.getByRole("button", { name: "Start conversation", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("The browser blocked microphone access");
  await expect(page.getByRole("button", { name: "Start a new conversation" })).toBeEnabled();
});
