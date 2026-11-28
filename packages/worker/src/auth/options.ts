import type { BetterAuthOptions } from "better-auth";
import { Redacted } from "effect";
import type { SqlClient } from "effect/sql";
import { effectSqlAdapter, signInPolicy } from "better-auth-effect-sql";
import { authStorage, type AuthConfig } from "./config";

export function authOptions(sql: SqlClient.SqlClient, config: AuthConfig): BetterAuthOptions {
  return {
    baseURL: config.BETTER_AUTH_URL,
    secret: Redacted.value(config.BETTER_AUTH_SECRET),
    database: effectSqlAdapter(sql, authStorage),
    trustedOrigins: [config.BETTER_AUTH_URL],
    emailAndPassword: { enabled: true, disableSignUp: config.AUTH_MODE === "sign-in-only" },
    socialProviders: {
      google: { clientId: config.GOOGLE_CLIENT_ID, clientSecret: Redacted.value(config.GOOGLE_CLIENT_SECRET) },
      // Not configured: add server-side configuration fields before enabling.
      // facebook: { clientId: config.FACEBOOK_CLIENT_ID, clientSecret: Redacted.value(config.FACEBOOK_CLIENT_SECRET) },
      // github: { clientId: config.GITHUB_CLIENT_ID, clientSecret: Redacted.value(config.GITHUB_CLIENT_SECRET) },
    },
    // Verified provider email can link a pre-provisioned user; never trust an unverified email.
    account: { accountLinking: { enabled: true, trustedProviders: [], requireLocalEmailVerified: false } },
    session: { cookieCache: { enabled: false } },
    onAPIError: { errorURL: `${config.BETTER_AUTH_URL}/sign-in` },
    ...signInPolicy(config.AUTH_MODE),
  };
}
