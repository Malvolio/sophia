import { reflectedActivity } from "@worker/telephone/audio";
import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { Effect, Layer, Redacted, Schema } from "effect";
import type { DurableObjectState } from "@cloudflare/workers-types";
import { TelephoneCall } from "@worker/telephone/controller";
import { TelephoneBackend, TelephoneGateway } from "@worker/telephone/backend";
import { TelephoneAccess } from "@worker/telephone/access";
import { TelephoneHttp, telephoneHttpLayer, makeTelephoneApi } from "@worker/telephone/http";
import { telephoneConfigLayer } from "@worker/telephone/config";
import { verifyOpenAI, verifyTwilio } from "@worker/telephone/signatures";
import { dialXml, gatherXml } from "@worker/telephone/twiml";
import { telephoneSession } from "@worker/telephone/prompt";
import { TelephoneIdentity } from "@shared/telephone";
import { ConversationRef } from "@shared/transcripts";

const bindings = {
  TWILIO_ACCOUNT_SID: `AC${"1".repeat(32)}`, TWILIO_AUTH_TOKEN: "test-token", TWILIO_PHONE_NUMBER: "+14155550123",
  OPENAI_API_KEY: "test-openai-key", OPENAI_PROJECT_ID: "proj_test", OPENAI_WEBHOOK_SECRET: `whsec_${Buffer.from("webhook-secret").toString("base64")}`,
  TELEPHONE_PUBLIC_URL: "https://yente.online",
};
const call = `CA${"2".repeat(32)}`;
const identity = Schema.decodeUnknownSync(TelephoneIdentity)({ id: "11111111-1111-4111-8111-111111111111", user_id: "user-test", mode: "sophia" });
const conversation = Schema.decodeUnknownSync(ConversationRef)({ id: "22222222-2222-4222-8222-222222222222", user_id: identity.user_id });
const configuration = telephoneSession({ instructions: "Discuss architecture", delegationInstructions: "Tools", tools: [] }, "sophia");
const signTwilio = (url: string, params: URLSearchParams) => createHmac("sha1", bindings.TWILIO_AUTH_TOKEN)
  .update(url + [...params.keys()].sort().map((name) => name + params.get(name)).join("")).digest("base64");

it("validates provider signatures against exact URL/body and rejects stale OpenAI webhooks", async () => {
  const params = new URLSearchParams({ Digits: "012345", CallSid: call });
  const url = "https://yente.online/api/telephone/passcode";
  const signature = signTwilio(url, params);
  expect(await Effect.runPromise(verifyTwilio(url, params, signature, Redacted.make(bindings.TWILIO_AUTH_TOKEN)))).toBe(true);
  expect(await Effect.runPromise(verifyTwilio(url + "?other=1", params, signature, Redacted.make(bindings.TWILIO_AUTH_TOKEN)))).toBe(false);
  params.set("Digits", "654321");
  expect(await Effect.runPromise(verifyTwilio(url, params, signature, Redacted.make(bindings.TWILIO_AUTH_TOKEN)))).toBe(false);
  const now = Date.now(); const timestamp = String(Math.floor(now / 1000)); const body = '{"type":"live.transport.incoming"}';
  const signed = createHmac("sha256", "webhook-secret").update(`id.${timestamp}.${body}`).digest("base64");
  const headers = new Headers({ "webhook-id": "id", "webhook-timestamp": timestamp, "webhook-signature": `v1,${signed}` });
  expect(await Effect.runPromise(verifyOpenAI(body, headers, Redacted.make(bindings.OPENAI_WEBHOOK_SECRET), now))).toBe(true);
  expect(await Effect.runPromise(verifyOpenAI(body + " ", headers, Redacted.make(bindings.OPENAI_WEBHOOK_SECRET), now))).toBe(false);
  expect(await Effect.runPromise(verifyOpenAI(body, headers, Redacted.make(bindings.OPENAI_WEBHOOK_SECRET), now + 301000))).toBe(false);
});
it("collects exact keypad lengths and configures telephone-only capabilities", () => {
  expect(gatherXml("access")).toContain('numDigits="8"');
  expect(gatherXml("passcode")).toContain('numDigits="6"');
  const xml = dialXml("proj_test", Redacted.make("token<&"));
  expect(xml).toContain("transport=tls;secure=true");
  expect(xml).toContain("x-yente-handoff=token%3C%26");
  expect(configuration.delegation.responses.tools.map((tool) => tool.name)).toEqual(["end_conversation"]);
  expect(configuration.instructions).not.toContain("End conversation button");
  expect(configuration.client).toBeUndefined();
});
it("rejects unsigned requests before authentication and binds successful handoff to a controller", async () => {
  const begin = vi.fn(() => Effect.void);
  const claim = vi.fn(() => Effect.succeed(null));
  const access = Layer.succeed(TelephoneAccess, {
    begin, select: () => Effect.succeed(true), verify: () => Effect.succeed(Redacted.make("handoff")), claim,
    current: () => Effect.succeed(identity), close: () => Effect.void, canRetry: () => Effect.succeed(false),
  });
  const gateway = Layer.succeed(TelephoneGateway, { accept: () => Effect.void, reject: () => Effect.void, hangup: () => Effect.void, attach: () => Effect.fail(new Error("unused") as never) });
  const run = (request: Request, action: string) => Effect.runPromise(Effect.flatMap(TelephoneHttp, (http) => http.handle(request, action)).pipe(
    Effect.provide(telephoneHttpLayer({ TELEPHONE_CALLS: { idFromName: (name: string) => name, get: () => ({ fetch: () => Promise.resolve(new Response("OK")) }) } })),
    Effect.provide(Layer.mergeAll(telephoneConfigLayer(bindings), access, gateway)),
  ));
  const params = new URLSearchParams({ AccountSid: bindings.TWILIO_ACCOUNT_SID, CallSid: call, To: bindings.TWILIO_PHONE_NUMBER, From: "+84912345678", Digits: "012345" });
  const url = "https://yente.online/api/telephone/passcode";
  expect((await run(new Request(url, { method: "POST", body: params.toString() }), "passcode")).status).toBe(403);
  expect(begin).not.toHaveBeenCalled();
  const response = await run(new Request(url, { method: "POST", body: params.toString(), headers: { "x-twilio-signature": signTwilio(url, params) } }), "passcode");
  expect(response.status).toBe(200);
  expect(await response.text()).toContain("x-yente-handoff=handoff");
  expect(claim).not.toHaveBeenCalled();
});

const harness = () => {
  const memory = new Map<string, unknown>();
  let alarmAt: number | null = null;
  const tasks: Promise<unknown>[] = [];
  const storage = {
    get: (key: string) => Promise.resolve(structuredClone(memory.get(key))),
    put: (key: string, value: unknown) => { memory.set(key, structuredClone(value)); return Promise.resolve(); },
    list: ({ prefix, limit }: { prefix: string; limit: number }) => Promise.resolve(new Map([...memory].filter(([key]) => key.startsWith(prefix)).sort(([a], [b]) => a.localeCompare(b)).slice(0, limit))),
    delete: (keys: string[]) => { keys.forEach((key) => memory.delete(key)); return Promise.resolve(keys.length); },
    setAlarm: (value: number) => { alarmAt = value; return Promise.resolve(); },
    deleteAlarm: () => { alarmAt = null; return Promise.resolve(); },
    transaction: <A>(operation: (value: unknown) => Promise<A>) => operation(storage),
  };
  const ctx = { storage, waitUntil: (promise: Promise<unknown>) => { tasks.push(promise); } } as unknown as DurableObjectState;
  let receive: (event: string) => void = () => {};
  let disconnect: () => void = () => {};
  const send = vi.fn<(event: object) => Effect.Effect<void>>(() => Effect.void);
  const accept = vi.fn<typeof TelephoneGateway.Service.accept>(() => Effect.void);
  const save = vi.fn<typeof TelephoneBackend.Service.save>(() => Effect.void);
  const finish = vi.fn(() => Effect.void);
  const hangup = vi.fn(() => Effect.void);
  const services = Layer.mergeAll(
    Layer.succeed(TelephoneBackend, { prepare: () => Effect.succeed({ identity, conversation, configuration }), authorized: () => Effect.succeed(true), save, finish }),
    Layer.succeed(TelephoneGateway, { accept, hangup, reject: () => Effect.void,
      attach: (_session, incoming, disconnected) => Effect.sync(() => { receive = incoming; disconnect = disconnected; return { send, close: () => {} }; }),
    }),
    Layer.succeed(TelephoneAccess, { begin: () => Effect.void, select: () => Effect.succeed(false), verify: () => Effect.succeed(null), claim: () => Effect.succeed(null), current: () => Effect.succeed(identity), close: () => Effect.void, canRetry: () => Effect.succeed(false) }),
  );
  const create = () => new TelephoneCall(ctx, bindings, services);
  const controller = create();
  const drain = async () => { while (tasks.length) await Promise.all(tasks.splice(0)); };
  const emit = async (event: object) => { receive(JSON.stringify(event)); await drain(); };
  const start = () => controller.fetch(new Request("https://controller/start", { method: "POST", body: JSON.stringify({ call, session: "live_test" }) }));
  return { controller, create, memory, start, emit, drain, save, finish, accept, send, hangup, disconnect: () => disconnect(), alarm: () => alarmAt };
};
const delta = (id: string, text: string) => ({ type: "session.input_transcript.delta", event_id: id, delta: text, start_ms: 0, end_ms: 1000 });
describe("telephone controller", () => {
  it("deduplicates startup and transcript replay and drains final events before completion", async () => {
    const h = harness();
    expect((await h.start()).status).toBe(200); await h.drain();
    await h.start(); await h.drain(); expect(h.accept).toHaveBeenCalledTimes(1);
    await h.emit(delta("event1", "first")); await h.emit(delta("event1", "first"));
    await h.controller.alarm();
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(h.save.mock.calls[0]?.[1]).toHaveLength(1);
    await h.controller.fetch(new Request("https://controller/finish", { method: "POST" }));
    await h.emit(delta("event2", "last"));
    expect(h.finish).not.toHaveBeenCalled();
    await h.emit({ type: "session.closed", reason: "close_requested" });
    expect(h.save).toHaveBeenCalledTimes(2);
    expect(h.finish).toHaveBeenCalledTimes(1);
  });
  it("retains stable pending events through database failure and controller replacement", async () => {
    const h = harness(); await h.start(); await h.drain(); await h.emit(delta("event1", "retained"));
    h.save.mockImplementationOnce(() => Effect.fail(new Error("offline")));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await h.controller.alarm();
    expect([...h.memory.keys()].some((key) => key.startsWith("segment:"))).toBe(true);
    expect(h.alarm()).not.toBeNull();
    const replacement = h.create(); await replacement.alarm();
    expect(h.save.mock.calls[0]?.[1]).toEqual(h.save.mock.calls[1]?.[1]);
    expect([...h.memory.keys()].some((key) => key.startsWith("segment:"))).toBe(false);
    warn.mockRestore();
  });
  it("continues a tool response once and leaves ordinary responses alone", async () => {
    const h = harness(); await h.start(); await h.drain();
    const wrap = (event: object) => ({ type: "response.event", delegation_id: "delegation1", event });
    await h.emit(wrap({ type: "response.completed" }));
    expect(h.send.mock.calls.some(([event]) => (event as { type: string }).type === "response.create")).toBe(false);
    await h.emit(wrap({ type: "response.output_item.done", item: { type: "function_call", call_id: "tool1", name: "end_conversation", arguments: "{}" } }));
    await h.emit(wrap({ type: "response.completed" }));
    expect(h.memory.get("state")).toMatchObject({ endingAt: expect.any(Number) });
    await h.emit(wrap({ type: "response.completed" }));
    expect(h.send.mock.calls.filter(([event]) => (event as { type: string }).type === "response.create")).toHaveLength(1);
  });
});

it("preserves raw webhook bytes and XML responses through Effect HttpApi", async () => {
  const handle = vi.fn((request: Request) => Effect.promise(async () => new Response(await request.text(), { headers: { "Content-Type": "application/xml" } })));
  const api = makeTelephoneApi(Layer.succeed(TelephoneHttp, { handle }));
  try {
    const response = await api.handler(new Request("https://yente.online/api/telephone/access", { method: "POST", body: "Digits=00001234&From=%2B14155550123", headers: { "Content-Type": "application/x-www-form-urlencoded" } }));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/xml");
    expect(await response.text()).toBe("Digits=00001234&From=%2B14155550123");
  } finally { await api.dispose(); }
});
it("measures reflected PCM without interpreting silence as speech", () => {
  const samples = Buffer.alloc(480);
  expect(reflectedActivity({ type: "session.input_audio.append", audio: samples.toString("base64") })).toEqual({ output: false, active: false });
  for (let offset = 0; offset < samples.length; offset += 2) samples.writeInt16LE(5000, offset);
  expect(reflectedActivity({ type: "session.output_audio.delta", delta: samples.toString("base64"), start_ms: 0, end_ms: 10 })).toEqual({ output: true, active: true });
  expect(reflectedActivity({ type: "session.input_audio.append", audio: "malformed%%" })).toBeUndefined();
});
it("recovers acceptance after a lost response without issuing a competing decision", async () => {
  const h = harness();
  h.accept.mockImplementationOnce(() => Effect.fail(new Error("response lost") as never));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await h.start(); await h.drain();
    expect(h.memory.get("state")).toMatchObject({ accepted: false, acceptAttempted: true });
    await h.controller.alarm();
    expect(h.memory.get("state")).toMatchObject({ accepted: true, incomplete: true });
    expect(h.accept).toHaveBeenCalledTimes(1);
  } finally { warn.mockRestore(); }
});
it("records incomplete finalization after draining deadline expires", async () => {
  const h = harness(); await h.start(); await h.drain();
  await h.controller.fetch(new Request("https://controller/finish", { method: "POST" }));
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now + 20000);
  try {
    await h.controller.alarm();
    expect(h.memory.get("state")).toMatchObject({ closed: true, incomplete: true });
    expect(h.finish).toHaveBeenCalledTimes(1);
  } finally { clock.mockRestore(); }
});
