import type { HttpClientError } from "effect/http";
import type { Schema } from "effect";
import type { AuthenticationError, AuthenticationUnavailableError } from "@shared/live";
import type { ParticipantLookupError } from "@shared/participant";

/** Preserve typed server failures instead of disguising every failure as missing ownership. */
export const participantRequestError = (error: AuthenticationError | AuthenticationUnavailableError | ParticipantLookupError | HttpClientError.HttpClientError | Schema.SchemaError) => {
  switch (error._tag) {
    case "AuthenticationError":
    case "AuthenticationUnavailableError":
    case "ParticipantLookupError": return new Error(error.message);
    case "SchemaError": return new Error("The server returned an invalid participation response. Refresh the page and try again.");
    case "HttpClientError": {
      const status = error.response?.status;
      if (status === 401) return new Error("Your sign-in session has expired. Sign in again to continue.");
      if (status && status >= 500) return new Error(`The server could not load your participation (HTTP ${status}). The database or server may be temporarily unavailable. Please try again.`);
      if (status && (status < 200 || status >= 300)) return new Error(`The participation request failed (HTTP ${status}). Please try again.`);
      if (error.reason._tag === "DecodeError") return new Error("The server returned an unreadable participation response. Refresh the page and try again.");
      return new Error("The server could not be reached. Check your connection and that the local server is running, then try again.");
    }
  }
};
