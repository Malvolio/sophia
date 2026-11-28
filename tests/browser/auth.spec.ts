import { test, expect } from "@playwright/test";
import { mockAuthenticatedSession } from "./auth-fixture";

for (const path of ["/sophia", "/match", "/pitch", "/pitch/?from=test#start", "/match/"]) {
  test(`${path} redirects anonymous users to Google sign-in`, async ({ page }) => {
    await page.route("**/api/auth/get-session**", (route) => route.fulfill({ json: null }));
    await page.goto(path);
    await expect(page).toHaveURL(new RegExp("/sign-in\\?"));
    expect(new URL(page.url()).searchParams.get("returnTo")).toBe(path.replace("/?", "?"));
    await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Start conversation", exact: true })).toHaveCount(0);
  });
}
test("authenticated users reach a protected page after reload", async ({ page }) => {
  await mockAuthenticatedSession(page);
  await page.goto("/match");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Let's start with you." })).toBeVisible();
});
test("OAuth failures explain provisioning and retry preserves the destination", async ({ page }) => {
  await page.goto("/sign-in?error=SIGN_UP_NOT_ALLOWED&returnTo=%2Fpitch");
  await expect(page.getByRole("alert")).toContainText("provision your Google email address");
  await page.route("**/api/auth/sign-in/social", async (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ provider: "google", callbackURL: "/pitch" });
    await route.fulfill({ status: 503, json: { message: "Unavailable" } });
  });
  await page.getByRole("button", { name: "Sign in with Google" }).click();
  await expect(page.getByText("Could not start Google sign-in. Please try again.")).toBeVisible();
});
test("session errors fail closed", async ({ page }) => {
  await page.route("**/api/auth/get-session**", (route) => route.fulfill({ status: 503, json: { message: "Unavailable" } }));
  await page.goto("/pitch");
  await expect(page.getByRole("alert")).toContainText("temporarily unavailable");
});

test("OAuth state failures show their actual cause instead of provisioning advice", async ({ page }) => {
  await page.goto("/sign-in?error=state_mismatch&returnTo=%2Fconsult");
  await expect(page.getByRole("alert")).toContainText("browser cookie could not be matched");
  await expect(page.getByRole("alert")).toContainText("Error code: state_mismatch");
  await expect(page.getByRole("alert")).not.toContainText("provision");
});

for (const destination of ["/sophia?from=login#start", "/pitch?from=login#start", "/match"]) {
  test(`email login returns to ${destination}`, async ({ page }) => {
    await mockAuthenticatedSession(page);
    await page.route("**/api/auth/sign-in/email", async (route) => {
      expect(route.request().postDataJSON()).toMatchObject({ email: "test@example.com", password: "test-password-123" });
      await route.fulfill({ json: { redirect: false, token: "test-token", user: { id: "test-user" } } });
    });
    await page.goto(`/sign-in?returnTo=${encodeURIComponent(destination)}`);
    await page.getByLabel("Email", { exact: true }).fill("Test@Example.com");
    await page.getByLabel("Password", { exact: true }).fill("test-password-123");
    await page.getByLabel("Password", { exact: true }).press("Enter");
    await expect(page).toHaveURL(new URL(destination, page.url()).toString());
    await expect(page.getByRole("button", { name: "Start conversation", exact: true })).toBeVisible();
  });
}

test("invalid credentials and network failures allow retry without exposing the password", async ({ page }) => {
  let status = 401;
  await page.route("**/api/auth/sign-in/email", (route) => route.fulfill({ status, json: { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" } }));
  await page.goto("/sign-in?returnTo=%2Fpitch");
  await page.getByLabel("Email", { exact: true }).fill("test@example.com");
  for (const message of ["Invalid email or password.", "Sign-in is temporarily unavailable. Please try again."]) {
    await page.getByLabel("Password", { exact: true }).fill("test-password-123");
    await page.getByRole("button", { name: "Sign in with email" }).click();
    await expect(page.getByRole("alert")).toContainText(message);
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
    await expect(page.getByRole("button", { name: "Sign in with email" })).toBeEnabled();
    status = 503;
  }
});

test("Schema rejects invalid sign-in fields before contacting authentication", async ({ page }) => {
  const requests: string[] = [];
  await page.route("**/api/auth/sign-in/email", (route) => {
    requests.push(route.request().url());
    return route.fulfill({ status: 401, json: { message: "Invalid credentials" } });
  });
  await page.goto("/sign-in");
  await page.getByLabel("Email", { exact: true }).fill("not-an-email");
  await page.getByRole("button", { name: "Sign in with email" }).click();
  await expect(page.getByText("Enter a valid email address.")).toBeVisible();
  await expect(page.getByText("Enter your password.")).toBeVisible();
  expect(requests).toEqual([]);
  await page.getByLabel("Email", { exact: true }).fill("test@example.com");
  await page.getByLabel("Password", { exact: true }).fill("test-password-123");
  await page.getByRole("button", { name: "Sign in with email" }).click();
  await expect(page.getByRole("alert")).toHaveText("Invalid email or password.");
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue("test@example.com");
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
  expect(requests).toHaveLength(1);
});
