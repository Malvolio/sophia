import { Context, Effect, Layer, Redacted } from "effect";
import { TelephoneError } from "@shared/telephone";
import { LiveSessionId } from "@shared/voice-events";
import { HttpClient, HttpClientRequest } from "effect/http";
import type { telephoneSession } from "./prompt";
import { TelephoneConfig } from "./config";

export interface SessionSocket {
  readonly send: (event: object) => Effect.Effect<void, TelephoneError>;
  readonly close: () => void;
}
export class TelephoneGateway extends Context.Service<TelephoneGateway, {
  accept: (session: typeof LiveSessionId.Type, configuration: ReturnType<typeof telephoneSession>) => Effect.Effect<void, TelephoneError>;
  hangup: (session: typeof LiveSessionId.Type) => Effect.Effect<void, TelephoneError>;
  reject: (session: typeof LiveSessionId.Type) => Effect.Effect<void, TelephoneError>;
  attach: (session: typeof LiveSessionId.Type, receive: (value: string) => void, disconnected: () => void) => Effect.Effect<SessionSocket, TelephoneError>;
}>()("TelephoneGateway") {}
export const TelephoneGatewayLive = Layer.effect(TelephoneGateway, Effect.gen(function* () {
  const config = yield* TelephoneConfig;
  const client = yield* HttpClient.HttpClient;
  const action = (session: typeof LiveSessionId.Type, method: string, body?: object) => Effect.gen(function* () {
    const request = HttpClientRequest.post(`https://api.openai.com/v1/live/sessions/${encodeURIComponent(session)}/${method}`).pipe(
      HttpClientRequest.setHeader("Authorization", `Bearer ${Redacted.value(config.OPENAI_API_KEY)}`),
    );
    const prepared = body ? yield* HttpClientRequest.bodyJson(request, body) : request;
    const response = yield* client.execute(prepared);
    // A repeated hangup/reject after a completed call is harmless.
    if ((method === "hangup" || method === "reject") && response.status === 404) return;
    if (response.status < 200 || response.status >= 300) return yield* new TelephoneError({ message: `OpenAI telephone ${method} failed (HTTP ${response.status}).` });
  }).pipe(Effect.timeout("20 seconds"), Effect.mapError(() => new TelephoneError({ message: `OpenAI telephone ${method} failed.` })));
  return {
    accept: (session, configuration) => action(session, "accept", { session: configuration }),
    reject: (session) => action(session, "reject", { status_code: 403 }),
    hangup: (session) => action(session, "hangup"),
    attach: (session, receive, disconnected) => Effect.tryPromise({
      // Cloudflare's authenticated outbound WebSocket upgrade is an infrastructure boundary.
      try: async () => {
        const response = await fetch(`https://api.openai.com/v1/live/sessions/${encodeURIComponent(session)}/attach`, {
          headers: { Upgrade: "websocket", Authorization: `Bearer ${Redacted.value(config.OPENAI_API_KEY)}` },
        });
        const socket = (response as Response & { webSocket?: WebSocket & { accept: () => void } }).webSocket;
        if (!socket || response.status !== 101) throw new Error("WebSocket upgrade rejected.");
        socket.accept();
        socket.addEventListener("message", (event) => { if (typeof event.data === "string") receive(event.data); });
        socket.addEventListener("close", disconnected);
        socket.addEventListener("error", disconnected);
        return {
          send: (event: object) => Effect.try({ try: () => socket.send(JSON.stringify(event)), catch: () => new TelephoneError({ message: "Telephone event connection closed." }) }),
          close: () => socket.close(1000, "Call controller closed"),
        };
      },
      catch: () => new TelephoneError({ message: "Could not attach to telephone session." }),
    }).pipe(Effect.timeout("10 seconds"), Effect.mapError(() => new TelephoneError({ message: "Could not attach to telephone session." }))),
  };
}));
