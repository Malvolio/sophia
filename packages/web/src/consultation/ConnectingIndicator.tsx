export function ConnectingIndicator() {
  return (
    <span>
      <span className="sr-only">Connecting…</span>
      <span aria-hidden="true">Connecting<span className="connection-dots"><span>.</span><span>.</span><span>.</span></span></span>
    </span>
  );
}
