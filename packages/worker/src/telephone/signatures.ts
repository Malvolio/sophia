import { Effect, Redacted } from "effect";
import { TelephoneError } from "@shared/telephone";
const bytes = (text: string) => new TextEncoder().encode(text);
const decode64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const verifyHmac = (algorithm: "SHA-1" | "SHA-256", key: Uint8Array, text: string, signature: string) => Effect.tryPromise({
  try: async () => {
    const cryptoKey = await crypto.subtle.importKey("raw", new Uint8Array(key), { name: "HMAC", hash: algorithm }, false, ["verify"]);
    return crypto.subtle.verify("HMAC", cryptoKey, decode64(signature), bytes(text));
  },
  catch: () => new TelephoneError({ message: "Invalid webhook signature." }),
}).pipe(Effect.catch(() => Effect.succeed(false)));

export const verifyTwilio = (url: string, params: URLSearchParams, signature: string, secret: Redacted.Redacted<string>) => {
  const names = [...new Set(params.keys())].sort();
  const text = url + names.flatMap((name) => [...new Set(params.getAll(name))].sort().map((value) => name + value)).join("");
  return verifyHmac("SHA-1", bytes(Redacted.value(secret)), text, signature);
};
export const verifyOpenAI = (body: string, headers: Headers, secret: Redacted.Redacted<string>, now = Date.now()) => Effect.gen(function* () {
  const id = headers.get("webhook-id");
  const timestamp = headers.get("webhook-timestamp");
  const signatures = headers.get("webhook-signature");
  if (!id || !timestamp || !signatures || !/^\d+$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > 300) return false;
  const key = yield* Effect.try(() => decode64(Redacted.value(secret).replace(/^whsec_/, ""))).pipe(Effect.catch(() => Effect.succeed(new Uint8Array())));
  if (!key.length) return false;
  for (const part of signatures.split(" ")) {
    const [version, signature] = part.split(",");
    if (version === "v1" && signature && (yield* verifyHmac("SHA-256", key, `${id}.${timestamp}.${body}`, signature))) return true;
  }
  return false;
});
