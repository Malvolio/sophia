import { Schema } from "effect";
const ReflectedInput = Schema.Struct({ type: Schema.Literal("session.input_audio.append"), audio: Schema.String });
const ReflectedOutput = Schema.Struct({ type: Schema.Literal("session.output_audio.delta"), delta: Schema.String, start_ms: Schema.Number, end_ms: Schema.Number });
/** Reflected audio is PCM16LE / 24 kHz. Retain only activity measurements, never the audio. */
export const reflectedActivity = (value: unknown): { output: boolean; active: boolean } | undefined => {
  const input = Schema.decodeUnknownOption(ReflectedInput)(value);
  const output = Schema.decodeUnknownOption(ReflectedOutput)(value);
  if (input._tag === "None" && output._tag === "None") return;
  const encoded = input._tag === "Some" ? input.value.audio : output._tag === "Some" ? output.value.delta : "";
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 !== 0 || encoded.length > 256000) return;
  const raw = atob(encoded);
  if (raw.length < 2 || raw.length % 2) return;
  let sum = 0;
  for (let offset = 0; offset < raw.length; offset += 2) {
    const unsigned = raw.charCodeAt(offset) | (raw.charCodeAt(offset + 1) << 8);
    const sample = (unsigned >= 32768 ? unsigned - 65536 : unsigned) / 32768;
    sum += sample * sample;
  }
  return { output: output._tag === "Some", active: Math.sqrt(sum / (raw.length / 2)) > 0.015 };
};
