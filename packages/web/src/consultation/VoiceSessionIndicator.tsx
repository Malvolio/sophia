export function VoiceSessionIndicator({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center justify-center text-teal-800">
      <span className="voice-ripples" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
      <span className="sr-only">{label}</span>
    </span>
  );
}
