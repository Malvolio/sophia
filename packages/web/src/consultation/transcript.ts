import type { TranscriptDelta, LiveEventId } from "@shared/live";

export type Speaker = "user" | "assistant";
export type Fragment = TranscriptDelta & { readonly sequence: number };
export interface Utterance {
  readonly id: typeof LiveEventId.Type;
  readonly speaker: Speaker;
  readonly text: string;
  readonly start: number;
  readonly end: number;
}
export const speakerOf = (event: TranscriptDelta): Speaker => event.type === "session.input_transcript.delta" ? "user" : "assistant";

export function appendFragment(fragments: ReadonlyArray<Fragment>, event: TranscriptDelta): ReadonlyArray<Fragment> {
  if (fragments.some((fragment) => fragment.event_id === event.event_id)) return fragments;
  return [...fragments, { ...event, sequence: fragments.length }];
}

// Live has no turn IDs/done events. These are revisable display groups, not semantic turns.
// Keep originals and exact text. A 1.2s gap separates same-speaker groups; overlapping
// backchannels don't split an ongoing row. A completed intervening utterance does.
export function reconstruct(fragments: ReadonlyArray<Fragment>): ReadonlyArray<Utterance> {
  const groups: Array<Utterance & { fragments: Fragment[] }> = [];
  const ordered = [...fragments].sort((a, b) => a.start_ms - b.start_ms || a.sequence - b.sequence);
  for (const fragment of ordered) {
    const speaker = speakerOf(fragment);
    const prior = [...groups].reverse().find((row) => row.speaker === speaker);
    const intervening = prior && ordered.some((other) => speakerOf(other) !== speaker &&
      other.start_ms >= prior.end && other.end_ms <= fragment.start_ms);
    if (prior && fragment.start_ms - prior.end <= 1200 && !intervening) {
      const index = groups.indexOf(prior);
      const parts = [...prior.fragments, fragment].sort((a, b) => a.sequence - b.sequence);
      groups[index] = { ...prior, end: Math.max(prior.end, fragment.end_ms), fragments: parts,
        text: parts.map((part) => part.delta).join("") };
    } else {
      groups.push({ id: fragment.event_id, speaker, text: fragment.delta,
        start: fragment.start_ms, end: fragment.end_ms, fragments: [fragment] });
    }
  }
  return groups;
}
export const transcriptText = (fragments: ReadonlyArray<Fragment>, assistantLabel = "Consultant") => reconstruct(fragments)
  .map((row) => `${row.speaker === "assistant" ? assistantLabel : "You"}\n${row.text}`).join("\n\n");
