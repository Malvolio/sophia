import { mockAuthenticatedSession } from "./auth-fixture";
import { test, expect, type Page } from "@playwright/test";

test.beforeEach(async ({ page }) => { await mockAuthenticatedSession(page); });

declare global {
  interface Window {
    liveTest: {
      inputLevel?: number;
      outputLevel?: number;
      meterClosed?: boolean;
      commands: Array<{ type: string; event_id?: string }>;
      offerSteps: string[];
      tracksStopped: number;
      peersClosed: number;
      send: (event: object | string) => void;
      disconnect: () => void;
    };
  }
}

async function mockWebRtc(page: Page) {
  await page.addInitScript(() => {
    let channel: FakeChannel;
    let peer: FakePeer;
    window.liveTest = { commands: [], offerSteps: [], tracksStopped: 0, peersClosed: 0,
      send: (event) => channel.onmessage?.({ data: typeof event === "string" ? event : JSON.stringify(event) }),
      disconnect: () => { peer.connectionState = "disconnected"; peer.onconnectionstatechange?.(); },
    };
    class FakeChannel {
      readyState = "open";
      onmessage?: (event: { data: unknown }) => void;
      onclose?: () => void;
      onerror?: () => void;
      send(value: string) { window.liveTest.commands.push(JSON.parse(value)); }
      close() { this.readyState = "closed"; this.onclose?.(); }
    }
    class FakePeer extends EventTarget {
      connectionState = "connected";
      iceGatheringState = "complete";
      localDescription: { sdp: string } | null = null;
      onconnectionstatechange?: () => void;
      ontrack?: (event: { track: MediaStreamTrack }) => void;
      constructor() { super(); peer = this; }
      addTrack() { window.liveTest.offerSteps.push("track"); }
      createDataChannel(label: string) { window.liveTest.offerSteps.push(label); channel = new FakeChannel(); return channel; }
      createOffer() { window.liveTest.offerSteps.push("offer"); return Promise.resolve({ sdp: "fake-offer", type: "offer" }); }
      setLocalDescription(offer: { sdp: string }) { this.localDescription = offer; return Promise.resolve(); }
      setRemoteDescription(answer: { sdp: string }) {
        window.liveTest.offerSteps.push(answer.sdp);
        return Promise.resolve();
      }
      close() { window.liveTest.peersClosed++; }
    }
    Object.defineProperty(window, "RTCPeerConnection", { value: FakePeer });
    const track = { readyState: "live", enabled: true, muted: false, stop: () => window.liveTest.tracksStopped++ };
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: () => Promise.resolve({
      getTracks: () => [track], getAudioTracks: () => [track],
    }) });
  });
}
const started = { type: "session.started", session: { id: "live_mock" } };
const fragment = (who: "input" | "output", id: string, text: string, start: number, end: number) => ({
  type: `session.${who}_transcript.delta`, event_id: id, delta: text, start_ms: start, end_ms: end,
});

async function connect(page: Page, mode: "match" | "pitch" | "sophia" = "match") {
  await mockWebRtc(page);
  await page.route("**/api/session", async (route) => {
    expect(route.request().postDataJSON()).toEqual({ sdp: "fake-offer", mode });
    await route.fulfill({ status: 201, json: { conversation: { id: "30000000-0000-4000-8000-000000000001", user_id: "00000000-0000-4000-8000-000000000001" }, session: { id: "live_mock" }, transport: { type: "webrtc", sdp: "fake-answer" } } });
  });
  await page.goto(({ pitch: "/pitch", match: "/match", sophia: "/sophia" })[mode]);
  await page.getByRole("button", { name: "Start conversation", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.liveTest.offerSteps)).toEqual(["track", "oai-events", "offer", "fake-answer"]);
  expect(await page.evaluate(() => window.liveTest.commands)).toEqual([]);
  await page.evaluate((event) => window.liveTest.send(event), started);
  await expect(page.getByRole("status").first()).toHaveText(({ pitch: "Connected", match: "Connected · Listening", sophia: "Connected · Listening" })[mode]);
}

test("Live greeting waits for startup and acknowledgment; close drains transcript", async ({ page }) => {
  await connect(page);
  await expect.poll(() => page.evaluate(() => window.liveTest.commands.map((e) => e.type))).toEqual(["session.instructions.append"]);
  await page.evaluate(() => window.liveTest.send({ type: "session.instructions.appended", client_event_id: "unrelated" }));
  expect(await page.evaluate(() => window.liveTest.commands.length)).toBe(1);
  await page.evaluate(() => window.liveTest.send({ type: "session.instructions.appended", client_event_id: window.liveTest.commands[0]?.event_id }));
  await expect.poll(() => page.evaluate(() => window.liveTest.commands.map((e) => e.type))).toEqual(["session.instructions.append", "session.commentary.append"]);
  await page.evaluate((e) => window.liveTest.send(e), fragment("output", "a", "Welcome. ", 0, 300));
  await page.evaluate((e) => window.liveTest.send(e), fragment("output", "b", "Tell me about yourself.", 300, 600));
  await page.evaluate((e) => window.liveTest.send(e), fragment("input", "c", "I'm here to meet ", 700, 1000));
  await page.getByRole("button", { name: "End conversation" }).click();
  expect(await page.evaluate(() => window.liveTest.tracksStopped)).toBe(0);
  await page.evaluate((e) => window.liveTest.send(e), fragment("input", "d", "someone.", 1000, 1300));
  await page.evaluate(() => window.liveTest.send({ type: "session.closed", reason: "close_requested" }));
  await expect(page.getByText("I'm here to meet someone.", { exact: true })).toBeVisible();
  await expect(page.getByText("Welcome. Tell me about yourself.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.liveTest.commands.at(-1)?.type)).toBe("session.close");
  expect(await page.evaluate(() => [window.liveTest.tracksStopped, window.liveTest.peersClosed])).toEqual([1, 1]);
});

test("malformed events warn, unknown events are tolerated, disconnect retains text", async ({ page }) => {
  const warnings: string[] = [];
  page.on("console", (message) => { if (message.type() === "warning") warnings.push(message.text()); });
  await connect(page);
  await page.evaluate(() => { window.liveTest.send({ type: "new.future.event" }); window.liveTest.send("{bad-json"); });
  await expect(page.getByText(/unreadable Live event/)).toBeVisible();
  await expect.poll(() => warnings.some((message) => message.includes("[Live event rejected]"))).toBe(true);
  await page.evaluate(() => window.liveTest.send({ type: "response.event", delegation_id: "diagnostic_test", event: {
    type: "response.created", response: { id: "response_bad", status: 123 },
  } }));
  await expect(page.getByText(/Live tool event \(response.created\)/)).toBeVisible();
  await page.evaluate((e) => window.liveTest.send(e), fragment("input", "a", "Keep this text.", 0, 400));
  await page.evaluate(() => window.liveTest.disconnect());
  await expect(page.getByRole("alert")).toContainText("voice connection was lost");
  await expect(page.getByText("Keep this text.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.liveTest.tracksStopped)).toBe(1);
});

test("backend failure releases the microphone and permits retry", async ({ page }) => {
  await mockWebRtc(page);
  await page.route("**/api/session", (route) => route.fulfill({ status: 502, json: { _tag: "SessionError", message: "OpenAI rejected the server credential." } }));
  await page.goto("/match");
  await page.getByRole("button", { name: "Start conversation", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("OpenAI rejected");
  await expect(page.getByRole("button", { name: "Start a new conversation" })).toBeEnabled();
  expect(await page.evaluate(() => [window.liveTest.tracksStopped, window.liveTest.peersClosed])).toEqual([1, 1]);
});

for (const scenario of [
  { name: "invalid answer", status: 201, body: '{"transport":{"type":"webrtc","sdp":"answer"}}', message: "invalid Live session answer" },
  { name: "unreadable answer", status: 201, body: "{bad-json", message: "invalid Live session answer" },
  { name: "unexpected status", status: 503, body: "Unavailable", message: "HTTP 503" },
  { name: "network failure", status: 0, body: "", message: "server could not be reached" },
]) {
  test(`typed signaling handles ${scenario.name}`, async ({ page }) => {
    await mockWebRtc(page);
    await page.route("**/api/session", (route) => scenario.status === 0
      ? route.abort("failed")
      : route.fulfill({ status: scenario.status, contentType: "application/json", body: scenario.body }));
    await page.goto("/match");
    await page.getByRole("button", { name: "Start conversation", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText(scenario.message);
    await expect(page.getByRole("button", { name: "Start a new conversation" })).toBeEnabled();
    expect(await page.evaluate(() => [window.liveTest.tracksStopped, window.liveTest.peersClosed])).toEqual([1, 1]);
  });
}

test("cancelling a permission request stops a microphone granted later", async ({ page }) => {
  await mockWebRtc(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: () => { window.liveTest.offerSteps.push("permission-requested"); return new Promise((resolve) => setTimeout(() => resolve({
      getTracks: () => [{ stop: () => window.liveTest.tracksStopped++ }],
    }), 1200)); } });
  });
  await page.goto("/match");
  await page.getByRole("button", { name: "Start conversation", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.liveTest.offerSteps)).toContain("permission-requested");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("button", { name: "Start a new conversation" })).toBeEnabled({ timeout: 500 });
  await expect.poll(() => page.evaluate(() => window.liveTest.tracksStopped)).toBe(1);
});

test("missing finalization times out without losing received text", async ({ page }) => {
  await connect(page);
  await page.clock.install();
  await page.evaluate((e) => window.liveTest.send(e), fragment("input", "last", "Before timeout.", 0, 400));
  await page.getByRole("button", { name: "End conversation" }).click();
  await page.clock.fastForward(15_100);
  await expect(page.getByRole("alert")).toContainText("did not confirm completion");
  await expect(page.getByText("Before timeout.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.liveTest.tracksStopped)).toBe(1);
});

const delegated = (event: object) => ({ type: "response.event", delegation_id: "delegation_images", event });
async function imageCall(page: Page, id: string, number: unknown, complete = true) {
  await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.created", response: { id, status: "in_progress" } }));
  const call = delegated({ type: "response.output_item.done", output_index: 0, sequence_number: 3, item: {
    type: "function_call", call_id: `call_${id}`, name: "show_image", arguments: JSON.stringify({ image_number: number }),
  } });
  await page.evaluate((e) => { window.liveTest.send(e); window.liveTest.send(e); }, call);
  if (complete) await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.completed", response: { id, status: "completed", output: [] } }));
}
const imageStub = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="teal"/></svg>';

test("show_image displays the chosen URL, reports loading, closes with zero, and deduplicates calls", async ({ page }) => {
  await page.route("https://**.unsplash.com/**", (route) => route.fulfill({ contentType: "image/svg+xml", body: imageStub }));
  await connect(page);
  await imageCall(page, "response_image", 1, false);
  await expect(page.getByRole("img")).toHaveCount(0);
  const completed = delegated({ type: "response.completed", response: { id: "response_image", status: "completed", output: [] } });
  await page.evaluate((e) => { window.liveTest.send(e); window.liveTest.send(e); }, completed);
  await expect(page.getByRole("img", { name: "Requested image 1" })).toBeVisible();
  await expect(page.getByRole("img")).toHaveAttribute("src", /photo-1560087637-bf797bc7796a/);
  await expect.poll(() => page.evaluate(() => window.liveTest.commands.filter((e) => e.type === "response.item.create").length)).toBe(1);
  const commands = await page.evaluate(() => window.liveTest.commands);
  expect(commands.find((e) => e.type === "response.item.create")).toMatchObject({ item: { call_id: "call_response_image", output: JSON.stringify({ status: "displayed", image_number: 1 }) } });
  expect(commands.at(-1)?.type).toBe("response.create");
  await imageCall(page, "response_switch", 5);
  await expect(page.getByRole("img", { name: "Requested image 5" })).toBeVisible();
  await expect(page.getByRole("img")).toHaveAttribute("src", /photo-1544717305-2782549b5136/);
  await imageCall(page, "response_close", 0);
  await expect(page.getByRole("img")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.liveTest.commands.filter((e) => e.type === "response.item.create").length)).toBe(3);
  expect(await page.evaluate(() => window.liveTest.commands.filter((e) => e.type === "response.item.create").at(-1))).toMatchObject({ item: { output: JSON.stringify({ status: "closed", image_number: 0 }) } });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("invalid numbers and failed image loads produce honest tool results", async ({ page }) => {
  await page.route("https://**.unsplash.com/**", (route) => route.abort());
  await connect(page);
  await imageCall(page, "invalid_image", 6);
  await expect(page.getByRole("img")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.liveTest.commands.filter((e) => e.type === "response.item.create").length)).toBe(1);
  expect(JSON.stringify(await page.evaluate(() => window.liveTest.commands))).toContain("image_number must be an integer");
  await imageCall(page, "failed_image", 2);
  await expect(page.getByText("Image #2 could not be loaded.")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.liveTest.commands.filter((e) => e.type === "response.item.create").length)).toBe(2);
  expect(await page.evaluate(() => window.liveTest.commands.filter((e) => e.type === "response.item.create").at(-1))).toMatchObject({ item: { output: JSON.stringify({ status: "failed", image_number: 2 }) } });
});

test("ending cancels image work and a new conversation has no image", async ({ page }) => {
  await connect(page);
  await imageCall(page, "closing_image", 0);
  await page.getByRole("button", { name: "End conversation" }).click();
  const before = await page.evaluate(() => window.liveTest.commands.length);
  await imageCall(page, "late_image", 1);
  expect(await page.evaluate(() => window.liveTest.commands.length)).toBe(before);
  await page.evaluate(() => window.liveTest.send({ type: "session.closed", reason: "close_requested" }));
  await expect(page.getByRole("img")).toHaveCount(0);
  await page.getByRole("button", { name: "Start a new conversation" }).click();
  await expect(page.getByRole("img")).toHaveCount(0);
});

test("tool batches return every result before one continuation; failed batches do not execute", async ({ page }) => {
  await connect(page);
  await imageCall(page, "batch", 0, false);
  await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.output_item.done", output_index: 1, sequence_number: 4, item: {
    type: "function_call", call_id: "call_extra", name: "show_image", arguments: '{"image_number":0}',
  } }));
  await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.completed", response: { id: "batch", status: "completed", output: [] } }));
  await expect.poll(() => page.evaluate(() => window.liveTest.commands.filter((e) => e.type.startsWith("response.")).map((e) => e.type))).toEqual(["response.item.create", "response.item.create", "response.create"]);
  await imageCall(page, "failed_batch", 1, false);
  await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.failed", response: { id: "failed_batch", status: "failed", output: [] } }));
  await expect(page.getByRole("img")).toHaveCount(0);
  await expect(page.getByText("The tool request could not be completed. Please ask again.")).toBeVisible();
  expect(await page.evaluate(() => window.liveTest.commands.filter((e) => e.type.startsWith("response.")).length)).toBe(3);
});


test("pitch greeting respects the listener language and buffers transcript chunks", async ({ page }) => {
  await page.clock.install();
  const saved: any[] = [];
  await page.route("**/api/transcripts", async (route) => {
    saved.push(...route.request().postDataJSON().segments);
    await route.fulfill({ json: { inserted: 1 } });
  });
  await connect(page, "pitch");
  const greeting = JSON.stringify(await page.evaluate(() => window.liveTest.commands[0]));
  expect(greeting).toContain("listener’s preferred language");
  const event = fragment("input", "saved1", "Let's speak English.", 0, 1000);
  await page.evaluate((event) => window.liveTest.send(event), event);
  await page.evaluate((event) => window.liveTest.send(event), event);
  expect(saved).toHaveLength(0);
  await page.clock.runFor(10_001);
  await expect.poll(() => saved.length).toBe(1);
  expect(saved[0]).toMatchObject({ conversation_id: "30000000-0000-4000-8000-000000000001", sequence: 0, event: { type: "transcript.chunk", events: [event] } });
  expect(saved[0].id).toMatch(/^[a-f0-9-]{36}$/);
  expect(saved[0].created_at).toMatch(/^\d{4}-/);
});

test("unacknowledged chunks survive reload and retry with the same identity", async ({ page }) => {
  await page.clock.install();
  const attempts: any[] = [];
  let fail = true;
  await page.route("**/api/transcripts", async (route) => {
    attempts.push(...route.request().postDataJSON().segments);
    await route.fulfill(fail ? { status: 503, json: { _tag: "TranscriptError", message: "offline" } } : { json: { inserted: 0 } });
  });
  await connect(page, "pitch");
  await page.evaluate((event) => window.liveTest.send(event), fragment("input", "retry1", "Please remember this.", 0, 1000));
  await page.clock.runFor(10_001);
  await expect.poll(() => attempts.length).toBe(1);
  const original = attempts[0];
  await expect(page.getByText(/Transcript delivery or conversation closure is pending/)).toBeVisible();
  fail = false;
  await page.reload();
  await page.getByRole("button", { name: "Start conversation", exact: true }).click();
  await expect.poll(() => attempts.length).toBeGreaterThan(1);
  expect(attempts.at(-1)).toEqual(original);
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("yente-conversation-outbox-v3:")).length)).toBe(0);
});

for (const failure of [
  { status: 503, body: { _tag: "ParticipantLookupError", message: "The database could not load your participation. Please try again." }, expected: "The database could not load your participation. Please try again." },
  { status: 503, body: { _tag: "AuthenticationUnavailableError", message: "The server could not check your sign-in session. Please try again." }, expected: "The server could not check your sign-in session. Please try again." },
  { status: 401, body: { _tag: "AuthenticationError", message: "Sign in to continue." }, expected: "Sign in to continue." },
]) test(`transcript startup explains ${failure.body._tag} instead of hiding the cause`, async ({ page }) => {
  await mockWebRtc(page);
  await page.goto("/pitch");
  await expect(page.getByRole("button", { name: "Start conversation", exact: true })).toBeEnabled();
  await page.route("**/api/participant", (route) => route.fulfill({ status: failure.status, json: failure.body }));
  await page.getByRole("button", { name: "Start conversation", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(failure.expected);
  expect(await page.evaluate(() => window.liveTest.offerSteps)).toEqual([]);
});

test("closes the minted conversation only after final transcript writes are acknowledged", async ({ page }) => {
  let acknowledge!: () => void;
  const acknowledgment = new Promise<void>((resolve) => { acknowledge = resolve; });
  const saved: Array<{ conversation_id: string }> = [];
  const closed: Array<{ conversation_id: string }> = [];
  await page.route("**/api/transcripts", async (route) => {
    saved.push(...route.request().postDataJSON().segments);
    await acknowledgment;
    await route.fulfill({ json: { inserted: 1 } });
  });
  await page.route("**/api/conversations/close", async (route) => {
    closed.push(route.request().postDataJSON());
    await route.fulfill({ json: { closed: true } });
  });
  await connect(page, "pitch");
  await page.evaluate((event) => window.liveTest.send(event), fragment("input", "final1", "One last thought.", 0, 1000));
  expect(saved).toHaveLength(0);
  await page.getByRole("button", { name: "End conversation" }).click();
  await page.evaluate(() => window.liveTest.send({ type: "session.closed", reason: "close_requested" }));
  await expect(page.getByRole("button", { name: "Start a new conversation" })).toBeEnabled();
  await expect.poll(() => saved.length).toBe(1);
  expect(closed).toHaveLength(0);
  acknowledge();
  await expect.poll(() => closed.length).toBe(1);
  expect(closed[0]!.conversation_id).toBe(saved[0]!.conversation_id);
});

test("retries a failed conversation close after reload", async ({ page }) => {
  const closed: Array<{ conversation_id: string }> = [];
  let fail = true;
  await page.route("**/api/conversations/close", async (route) => {
    closed.push(route.request().postDataJSON());
    await route.fulfill(fail ? { status: 503, json: { _tag: "TranscriptError", message: "unavailable" } } : { json: { closed: true } });
  });
  await connect(page, "pitch");
  await page.getByRole("button", { name: "End conversation" }).click();
  await page.evaluate(() => window.liveTest.send({ type: "session.closed", reason: "close_requested" }));
  await expect(page.getByText(/conversation closure is pending/)).toBeVisible();
  const first = closed[0];
  fail = false;
  await page.reload();
  await page.getByRole("button", { name: "Start conversation", exact: true }).click();
  await expect.poll(() => closed.length).toBeGreaterThan(1);
  expect(closed.at(-1)).toEqual(first);
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("yente-conversation-outbox-v3:")).length)).toBe(0);
});

test("pitch page keeps ready, connecting, and connected copy separate", async ({ page }) => {
  await mockWebRtc(page);
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/session", async (route) => {
    await waiting;
    await route.fulfill({ status: 201, json: {
      conversation: { id: "30000000-0000-4000-8000-000000000001", user_id: "00000000-0000-4000-8000-000000000001" },
      session: { id: "live_mock" }, transport: { type: "webrtc", sdp: "fake-answer" },
    } });
  });
  await page.goto("/pitch");
  await expect(page.getByRole("heading", { name: "Talk about Project Yente" })).toBeVisible();
  await expect(page.getByText(/We’ll talk back and forth/)).toBeVisible();
  await page.getByRole("button", { name: "Start conversation", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Connecting…" })).toBeVisible();
  await expect(page.getByText(/We’ll talk back and forth/)).toHaveCount(0);
  await expect(page.getByText(/Speak normally/)).toHaveCount(0);
  await expect(page.locator(".orb")).toHaveCount(0);
  release();
  await expect.poll(() => page.evaluate(() => window.liveTest.offerSteps)).toContain("fake-answer");
  await page.evaluate((event) => window.liveTest.send(event), started);
  await expect(page.getByRole("heading", { name: "Connected", exact: true })).toBeVisible();
  await expect(page.locator(".voice-ripples")).toBeVisible();
  expect((await page.locator(".voice-ripples").boundingBox())!.width).toBeGreaterThanOrEqual(144);
  await expect(page.getByText("Speak normally. You can ask questions or interrupt at any time.")).toBeVisible();
  await expect(page.getByRole("button", { name: "End conversation" })).toBeEnabled();
  const greeting = JSON.stringify(await page.evaluate(() => window.liveTest.commands[0]));
  expect(greeting).toContain("resolved listener preferences from your session instructions");
  expect(greeting).toContain("honor their resolved opening style");
  expect(greeting).toContain("first conversation versus a returning listener based on the saved summary");
  expect(greeting).not.toContain("preferred language specified in your recipient description");
});

test("end_conversation returns the tool result, waits for continuation, and drains final transcripts", async ({ page }) => {
  await connect(page, "pitch");
  await page.clock.install();
  await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.created", response: { id: "hangup", status: "in_progress" } }));
  const call = delegated({ type: "response.output_item.done", item: { type: "function_call", call_id: "end_call", name: "end_conversation", arguments: "{}" } });
  await page.evaluate(e => { window.liveTest.send(e); window.liveTest.send(e); }, call);
  await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.completed", response: { id: "hangup", status: "completed" } }));
  await expect.poll(() => page.evaluate(() => window.liveTest.commands.filter(e => e.type === "response.item.create").length)).toBe(1);
  await page.clock.runFor(2500);
  expect(await page.evaluate(() => window.liveTest.commands.some(e => e.type === "session.close"))).toBe(false);
  await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.created", response: { id: "hangup_done", status: "in_progress" } }));
  await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.completed", response: { id: "hangup_done", status: "completed" } }));
  await page.clock.runFor(2500);
  await expect.poll(() => page.evaluate(() => window.liveTest.commands.filter(e => e.type === "session.close").length)).toBe(1);
  expect(await page.evaluate(() => window.liveTest.tracksStopped)).toBe(0);
  await page.evaluate((e) => window.liveTest.send(e), fragment("output", "farewell", "Goodbye!", 0, 300));
  await page.evaluate(() => window.liveTest.send({ type: "session.closed", reason: "close_requested" }));
  await expect(page.getByText("Goodbye!", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.liveTest.tracksStopped)).toBe(1);
});

async function mockAudioMeter(page: Page) {
  await page.addInitScript(() => {
    class MeterContext {
      state = "running";
      count = 0;
      createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
      createAnalyser() {
        const input = this.count++ === 0;
        return { fftSize: 2048, disconnect() {}, getFloatTimeDomainData(values: Float32Array) {
          values.fill((input ? window.liveTest.inputLevel : window.liveTest.outputLevel) ?? 0);
        } };
      }
      resume() { return Promise.resolve(); }
      close() { window.liveTest.meterClosed = true; return Promise.resolve(); }
    }
    Object.defineProperty(window, "AudioContext", { value: MeterContext });
  });
}
async function enableMeter(page: Page) {
  await page.evaluate(() => {
    const audio = document.querySelector("audio")!;
    const stream = new MediaStream();
    Object.defineProperty(stream, "getAudioTracks", { value: () => [{ readyState: "live", enabled: true, muted: false }] });
    audio.srcObject = stream;
    Object.defineProperty(audio, "paused", { configurable: true, value: false });
  });
}
test("measured silence prompts once, waits for check-in audio, then closes and releases the meter", async ({ page }) => {
  await page.clock.install();
  await mockAudioMeter(page);
  await connect(page, "pitch");
  await enableMeter(page);
  await page.clock.runFor(61_000);
  const checks = () => page.evaluate(() => window.liveTest.commands.filter(e => e.type === "session.commentary.append").length);
  expect(await checks()).toBe(1);
  // A missing or delayed spoken check-in must not hang up on the listener.
  await page.clock.runFor(61_000);
  expect(await page.evaluate(() => window.liveTest.commands.some(e => e.type === "session.close"))).toBe(false);
  await page.evaluate(() => { window.liveTest.outputLevel = 0.05; });
  await page.clock.runFor(2000);
  await page.evaluate(() => { window.liveTest.outputLevel = 0; });
  await page.clock.runFor(59_000);
  expect(await page.evaluate(() => window.liveTest.commands.some(e => e.type === "session.close"))).toBe(false);
  await page.clock.runFor(2000);
  expect(await page.evaluate(() => window.liveTest.commands.at(-1)?.type)).toBe("session.close");
  expect(await checks()).toBe(1);
  await page.evaluate(() => window.liveTest.send({ type: "session.closed", reason: "close_requested" }));
  await expect.poll(() => page.evaluate(() => window.liveTest.meterClosed)).toBe(true);
});
test("speech and blocked playback prevent an inactivity hangup", async ({ page }) => {
  await page.clock.install();
  await mockAudioMeter(page);
  await connect(page, "pitch");
  await enableMeter(page);
  await page.evaluate(() => { window.liveTest.inputLevel = 0.05; });
  await page.clock.runFor(61_000);
  expect(await page.evaluate(() => window.liveTest.commands.filter(e => e.type === "session.commentary.append").length)).toBe(0);
  await page.evaluate(() => { window.liveTest.inputLevel = 0; Object.defineProperty(document.querySelector("audio")!, "paused", { value: true }); });
  await page.clock.runFor(121_000);
  expect(await page.evaluate(() => window.liveTest.commands.some(e => e.type === "session.close" || e.type === "session.commentary.append"))).toBe(false);
});

test("invalid end arguments and failed continuations cannot hang up", async ({ page }) => {
  await page.clock.install();
  await connect(page, "pitch");
  for (const [id, args, status] of [["invalid", '{"reason":"silence"}', "completed"], ["failed", "{}", "failed"]]) {
    await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.created", response: { id, status: "in_progress" } }));
    await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.output_item.done", item: { type: "function_call", call_id: `call_${id}`, name: "end_conversation", arguments: args } }));
    await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.completed", response: { id, status: "completed" } }));
    await expect.poll(() => page.evaluate(() => window.liveTest.commands.filter(e => e.type === "response.create").length)).toBe(id === "invalid" ? 1 : 2);
    await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.created", response: { id: `${id}_done`, status: "in_progress" } }));
    await page.evaluate((e) => window.liveTest.send(e), delegated({ type: `response.${status}`, response: { id: `${id}_done`, status } }));
    await page.clock.runFor(7500);
    expect(await page.evaluate(() => window.liveTest.commands.some(e => e.type === "session.close"))).toBe(false);
  }
});

test("oversized transcript events are rejected at ingress without breaking subsequent delivery", async ({ page }) => {
  await connect(page);
  await page.evaluate((event) => window.liveTest.send(event), fragment("input", "oversized", "x".repeat(16001), 0, 100));
  await expect(page.getByRole("status").filter({ hasText: "unreadable" })).toBeVisible();
  await page.evaluate((event) => window.liveTest.send(event), fragment("input", "valid-after-oversized", "Still recording.", 100, 200));
  await page.evaluate(() => window.liveTest.send({ type: "session.closed", reason: "close_requested" }));
  await expect(page.getByRole("button", { name: "Start a new conversation" })).toBeEnabled();
  await expect(page.getByText("Still recording.", { exact: true })).toBeVisible();
});

test("accepted voice hangup completes when the backend continuation never arrives", async ({ page }) => {
  await page.clock.install();
  await connect(page, "pitch");
  await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.created", response: { id: "missing_final", status: "in_progress" } }));
  await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.output_item.done", item: { type: "function_call", call_id: "end_missing_final", name: "end_conversation", arguments: "{}" } }));
  await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.completed", response: { id: "missing_final", status: "completed" } }));
  await expect.poll(() => page.evaluate(() => window.liveTest.commands.filter(e => e.type === "response.create").length)).toBe(1);
  await page.clock.runFor(7500);
  expect(await page.evaluate(() => window.liveTest.commands.filter(e => e.type === "session.close").length)).toBe(1);
  await page.evaluate(() => window.liveTest.send({ type: "session.closed", reason: "close_requested" }));
  await expect(page.getByRole("button", { name: "Start a new conversation" })).toBeEnabled();
  expect(await page.evaluate(() => window.liveTest.tracksStopped)).toBe(1);
});


test("accepted voice hangup is bounded even with continuous microphone noise", async ({ page }) => {
  await page.clock.install();
  await mockAudioMeter(page);
  await connect(page, "pitch");
  await enableMeter(page);
  await page.evaluate(() => { window.liveTest.inputLevel = 0.02; });
  await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.created", response: { id: "noisy_end", status: "in_progress" } }));
  await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.output_item.done", item: { type: "function_call", call_id: "end_noisy", name: "end_conversation", arguments: "{}" } }));
  await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.completed", response: { id: "noisy_end", status: "completed" } }));
  await expect.poll(() => page.evaluate(() => window.liveTest.commands.filter(e => e.type === "response.create").length)).toBe(1);
  await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.created", response: { id: "noisy_done", status: "in_progress" } }));
  await page.evaluate((e) => window.liveTest.send(e), delegated({ type: "response.completed", response: { id: "noisy_done", status: "completed" } }));
  await page.clock.runFor(10500);
  expect(await page.evaluate(() => window.liveTest.commands.filter(e => e.type === "session.close").length)).toBe(1);
  await page.evaluate(() => window.liveTest.send({ type: "session.closed", reason: "close_requested" }));
  await expect(page.getByRole("button", { name: "Start a new conversation" })).toBeEnabled();
});


test("Sophia connects with its own mode and architecture introduction", async ({ page }) => {
  await connect(page, "sophia");
  await expect(page.getByRole("heading", { name: "Let's talk about Sophia." })).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Yente");
  const opening = await page.evaluate(() => JSON.stringify(window.liveTest.commands));
  expect(opening).toContain("Sophia");
  expect(opening).not.toContain("Yente");
});
