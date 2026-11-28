import type { frontend } from "../../alchemy.run";

// Static assets and SPA navigation normally bypass this script at the CDN.
// All API requests use the private backend binding, including Google callbacks.
export default {
  fetch(request: Request, bindings: typeof frontend.Env): Promise<Response> | Response {
    const path = new URL(request.url).pathname;
    if (path === "/api" || path.startsWith("/api/")) {
      return bindings.API.fetch(request);
    }
    return bindings.ASSETS.fetch(request);
  },
};
