import type { Page } from "@playwright/test";
export async function mockAuthenticatedSession(page: Page) {
  await page.route("**/api/conversations/close", (route) => route.fulfill({ json: { closed: true } }));
  await page.route("**/api/transcripts", (route) => route.fulfill({ json: { inserted: route.request().postDataJSON().segments.length } }));
  await page.route("**/api/participant", (route) => route.fulfill({ json: { id: "00000000-0000-4000-8000-000000000001", name: "Test", client_id: "00000000-0000-4000-8000-000000000001", sophia_id: "00000000-0000-4000-8000-000000000001", pitchee_id: "00000000-0000-4000-8000-000000000001", pitch_prompt: "Test listener" } }));
  await page.route("**/api/auth/get-session**", (route) => route.fulfill({ json: {
    user: { id: "test-user", email: "test@example.com", name: "Test", emailVerified: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    session: { id: "test-session", userId: "test-user", token: "test-token", expiresAt: new Date(Date.now() + 3600000).toISOString(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
  } }));
}
