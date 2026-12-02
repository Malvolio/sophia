import type { DurableObjectNamespace } from "@cloudflare/workers-types";
import { Context, Effect, Layer, Redacted, Schema } from "effect";
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http";
import { TelephoneError, TelephoneForm } from "@shared/telephone";
import { LiveSessionId } from "@shared/voice-events";
import { TelephoneAccess } from "./access";
import { TelephoneGateway } from "./gateway";
import { TelephoneConfig, telephoneConfigLayer } from "./config";
import { verifyTwilio, verifyOpenAI } from "./signatures";
import { gatherXml, goodbyeXml, dialXml, responseXml } from "./twiml";
import { telephoneServices } from "./layers";

const Namespace = Schema.declare<Pick<DurableObjectNamespace, "idFromName" | "get">>((value): value is Pick<DurableObjectNamespace, "idFromName" | "get"> =>
  typeof value === "object" && value !== null && "get" in value && typeof value.get === "function" && "idFromName" in value && typeof value.idFromName === "function");
const NamespaceConfig = Schema.Struct({ TELEPHONE_CALLS: Namespace });
const IncomingCall = Schema.Struct({ type: Schema.Literals(["live.transport.incoming", "live.call.incoming"]), data: Schema.Struct({
  session_id: LiveSessionId, type: Schema.optional(Schema.Literal("sip")),
  sip_headers: Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
}) });
export class TelephoneHttp extends Context.Service<TelephoneHttp, {
  handle: (request: Request, action: string) => Effect.Effect<Response, TelephoneError>;
}>()("TelephoneHttp") {}
const xmlResponse = (body: string) => new Response(body, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store" } });
export const telephoneHttpLayer = (bindings: unknown) => Layer.effect(TelephoneHttp, Effect.gen(function* () {
  const config = yield* TelephoneConfig;
  const access = yield* TelephoneAccess;
  const gateway = yield* TelephoneGateway;
  const { TELEPHONE_CALLS } = yield* Schema.decodeUnknownEffect(NamespaceConfig)(bindings);
  const controller = (name: string, action: string, body?: object) => Effect.tryPromise({
    try: () => TELEPHONE_CALLS.get(TELEPHONE_CALLS.idFromName(name)).fetch(`https://controller/${action}`, {
      method: "POST", body: body ? JSON.stringify(body) : undefined,
    }),
    catch: () => new TelephoneError({ message: "Telephone controller unavailable." }),
  });
  return {
    handle: (request, action) => Effect.gen(function* () {
      const body = yield* Effect.tryPromise(() => request.text());
      if (body.length > 65536) return new Response("Request too large", { status: 413 });
      if (action === "openai") {
        if (!(yield* verifyOpenAI(body, request.headers, config.OPENAI_WEBHOOK_SECRET))) return new Response("Unauthorized", { status: 403 });
        const envelope = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({ type: Schema.String })))(body);
        if (envelope.type !== "live.transport.incoming" && envelope.type !== "live.call.incoming") return new Response("OK");
        const incoming = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(IncomingCall))(body);
        const values = incoming.data.sip_headers.filter((header) => header.name.toLowerCase() === "x-yente-handoff");
        const claimed = values.length === 1 ? yield* access.claim(Redacted.make(values[0]!.value), incoming.data.session_id) : null;
        if (!claimed) {
          yield* gateway.reject(incoming.data.session_id);
          return new Response("OK");
        }
        const result = yield* controller(claimed.call, "start", { call: claimed.call, session: incoming.data.session_id });
        return new Response(result.ok ? "OK" : "Call setup unavailable", { status: result.ok ? 200 : 503 });
      }
      const form = new URLSearchParams(body);
      const publicURL = config.TELEPHONE_PUBLIC_URL + new URL(request.url).pathname + new URL(request.url).search;
      if (!(yield* verifyTwilio(publicURL, form, request.headers.get("x-twilio-signature") ?? "", config.TWILIO_AUTH_TOKEN))) return new Response("Unauthorized", { status: 403 });
      const input = yield* Schema.decodeUnknownEffect(TelephoneForm)(Object.fromEntries(form));
      if (input.AccountSid !== config.TWILIO_ACCOUNT_SID || input.To !== config.TWILIO_PHONE_NUMBER) return new Response("Unauthorized", { status: 403 });
      if (action === "incoming") {
        yield* access.begin(input.CallSid);
        return xmlResponse(gatherXml("access"));
      }
      if (action === "access") {
        const selected = yield* access.select(input.CallSid, Redacted.make(input.Digits ?? ""), input.From);
        if (selected) return xmlResponse(gatherXml("passcode"));
        if (yield* access.canRetry(input.CallSid, "access")) return xmlResponse(gatherXml("access", true));
        yield* access.close(input.CallSid);
        return xmlResponse(goodbyeXml("We could not verify your access. Goodbye."));
      }
      if (action === "passcode") {
        const token = yield* access.verify(input.CallSid, Redacted.make(input.Digits ?? ""));
        if (token) return xmlResponse(dialXml(config.OPENAI_PROJECT_ID, token, config.TELEPHONE_MAX_CALL_SECONDS));
        if (yield* access.canRetry(input.CallSid, "passcode")) return xmlResponse(gatherXml("passcode", true));
        yield* access.close(input.CallSid);
        return xmlResponse(goodbyeXml("We could not verify your access. Goodbye."));
      }
      if (action === "finished" || (action === "status" && ["completed", "failed", "busy", "no-answer", "canceled"].includes(input.CallStatus ?? ""))) {
        const result = yield* controller(input.CallSid, "finish");
        if (!result.ok) return new Response("Completion unavailable", { status: 503 });
        // Controller owns active session completion; close also fences an unclaimed handoff.
        yield* access.close(input.CallSid);
        return xmlResponse(responseXml("<Hangup/>"));
      }
      return new Response("OK");
    }).pipe(Effect.mapError(() => new TelephoneError({ message: "Telephone request could not be processed." }))),
  };
}));

class TelephoneApi extends HttpApi.make("TelephoneApi").add(HttpApiGroup.make("telephone").add(
  HttpApiEndpoint.post("incoming", "/api/telephone/incoming", { success: Schema.String }),
  HttpApiEndpoint.post("access", "/api/telephone/access", { success: Schema.String }),
  HttpApiEndpoint.post("passcode", "/api/telephone/passcode", { success: Schema.String }),
  HttpApiEndpoint.post("finished", "/api/telephone/finished", { success: Schema.String }),
  HttpApiEndpoint.post("status", "/api/telephone/status", { success: Schema.String }),
  HttpApiEndpoint.post("openai", "/api/telephone/openai", { success: Schema.String }),
)) {}
const routes = HttpApiBuilder.group(TelephoneApi, "telephone", (handlers) => Effect.gen(function* () {
  const service = yield* TelephoneHttp;
  const handler = (action: string) => () => Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const web = yield* HttpServerRequest.toWeb(request);
    const response = yield* service.handle(web, action);
    return HttpServerResponse.fromWeb(response);
  }).pipe(Effect.catch(() => Effect.succeed(HttpServerResponse.text(goodbyeXml(), { status: 503, contentType: "application/xml" }))));
  return handlers.handleRaw("incoming", handler("incoming")).handleRaw("access", handler("access"))
    .handleRaw("passcode", handler("passcode")).handleRaw("finished", handler("finished"))
    .handleRaw("status", handler("status")).handleRaw("openai", handler("openai"));
}));
export const makeTelephoneApi = (service: Layer.Layer<TelephoneHttp, unknown>) => HttpRouter.toWebHandler(
  HttpApiBuilder.layer(TelephoneApi).pipe(Layer.provide(routes), Layer.provide(service), Layer.provide(HttpServer.layerServices)),
  { disableLogger: true },
);
export const handleTelephoneRequest = (request: Request, bindings: unknown): Promise<Response> => {
  const dependencies = Layer.mergeAll(telephoneConfigLayer(bindings), telephoneServices(bindings));
  const api = makeTelephoneApi(telephoneHttpLayer(bindings).pipe(Layer.provide(dependencies)));
  return api.handler(request).finally(() => api.dispose());
};
