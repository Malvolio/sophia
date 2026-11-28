/** getUserMedia errors describe browser/OS access, not backend authentication. */
export function microphoneErrorMessage(error: unknown, origin: string): string {
  const name = error instanceof Error ? error.name : "UnknownError";
  const detail = error instanceof Error ? error.message : "";
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
      return /system|operating/i.test(detail)
        ? `Your operating system blocked this browser's microphone access. Check the browser's microphone permission in system privacy settings, then reopen the browser and try again. (${name})`
        : `The browser blocked microphone access for ${origin}. Check this site's microphone permission and your operating system's microphone privacy settings. Permissions for localhost and 127.0.0.1 are separate. (${name})`;
    case "NotFoundError":
      return "No microphone was found. Connect or enable an audio input device and try again. (NotFoundError)";
    case "NotReadableError":
    case "AbortError":
      return `The microphone could not be opened. Check the selected input device and whether another application or the operating system is blocking it. (${name})`;
    case "SecurityError":
      return "Microphone access is disabled by this browser or page's security policy. Open the app directly in a browser tab. (SecurityError)";
    default:
      return "Could not access a microphone. Check that one is connected and available.";
  }
}
