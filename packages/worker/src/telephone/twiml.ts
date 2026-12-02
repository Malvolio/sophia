import { Redacted } from "effect";
export const xml = (text: string) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("'", "&apos;");
export const responseXml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;
export const goodbyeXml = (message = "We could not connect your call. Please try again later.") => responseXml(`<Say>${xml(message)}</Say><Hangup/>`);
export const gatherXml = (step: "access" | "passcode", retry = false) => responseXml(
  `<Gather input="dtmf" numDigits="${step === "access" ? 8 : 6}" finishOnKey="#" timeout="10" action="/api/telephone/${step}" method="POST" actionOnEmptyResult="true"><Say>${retry ? "Please try again. " : ""}Please enter your ${step === "access" ? "eight digit access code" : "six digit passcode"}.</Say></Gather>`,
);
export const dialXml = (project: string, token: Redacted.Redacted<string>, maxSeconds = 1800) => responseXml(
  `<Say>Connecting you now.</Say><Dial action="/api/telephone/finished" method="POST" timeout="25" timeLimit="${maxSeconds}"><Sip>${xml(`sip:${project}@sip.api.openai.com;transport=tls;secure=true?x-yente-handoff=${encodeURIComponent(Redacted.value(token))}`)}</Sip></Dial>`,
);
