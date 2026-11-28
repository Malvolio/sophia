import { expect, it, vi } from "vitest";
import { Schema } from "effect";
import type { SqlClient } from "effect/sql";
import { AuthConfigSchema } from "@worker/auth/config";
import { authOptions } from "@worker/auth/options";
import { getCookies } from "better-auth/cookies";
import edge from "../packages/web/edge";

it("forwards every API path unchanged and preserves errors instead of serving SPA HTML", async () => {
  const response = Response.json({ message: "Not found" }, { status: 404 });
  const fetch = vi.fn(async () => response);
  const assets = vi.fn();
  const env = { API: { fetch }, ASSETS: { fetch: assets } } as Parameters<typeof edge.fetch>[1];
  for (const path of ["/api", "/api/participant", "/api/session", "/api/transcripts", "/api/conversations/close", "/api/unknown"]) {
    const request = new Request(`https://yente.online${path}`, {
      method: "POST", headers: { Cookie: "session=example", "Content-Type": "application/json" }, body: "{}",
    });
    expect(await edge.fetch(request, env)).toBe(response);
    expect(fetch).toHaveBeenLastCalledWith(request);
  }
  expect(assets).not.toHaveBeenCalled();
});
it("forwards OAuth callbacks and preserves redirects and cookies", async () => {
  const request = new Request("https://yente.online/api/auth/callback/google?code=example&state=example");
  const fetch = vi.fn(async () => new Response(null, { status: 302, headers: { Location: "/pitch", "Set-Cookie": "session=example; Secure; HttpOnly" } }));
  const env = { API: { fetch } } as Parameters<typeof edge.fetch>[1];
  const response = await edge.fetch(request, env);
  expect(fetch).toHaveBeenCalledWith(request);
  expect(response.status).toBe(302);
  expect(response.headers.get("Location")).toBe("/pitch");
  expect(response.headers.get("Set-Cookie")).toBe("session=example; Secure; HttpOnly");
});
it("leaves non-API navigation to the SPA-configured assets binding", async () => {
  const response = new Response("<html>SPA</html>");
  const fetch = vi.fn(async () => response);
  const api = vi.fn();
  const env = { API: { fetch: api }, ASSETS: { fetch } } as Parameters<typeof edge.fetch>[1];
  for (const path of ["/", "/pitch", "/match", "/unknown", "/apiary"]) {
    const request = new Request(`https://yente.online${path}`);
    expect(await edge.fetch(request, env)).toBe(response);
    expect(fetch).toHaveBeenLastCalledWith(request);
  }
  expect(api).not.toHaveBeenCalled();
});
it("uses secure host-only production session cookies", () => {
  const config = Schema.decodeUnknownSync(AuthConfigSchema)({ BETTER_AUTH_URL: "https://yente.online",
    BETTER_AUTH_SECRET: "a".repeat(32), GOOGLE_CLIENT_ID: "test", GOOGLE_CLIENT_SECRET: "test",
  });
  const sql = { withoutTransforms() { return this; } } as SqlClient.SqlClient;
  const production = authOptions(sql, config);
  expect(production.baseURL).toBe("https://yente.online");
  const attributes = getCookies(production).sessionToken.attributes;
  expect(attributes).toMatchObject({ secure: true, httpOnly: true, sameSite: "lax" });
  expect(attributes.domain).toBeUndefined();
});
