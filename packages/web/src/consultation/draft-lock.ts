import { Effect } from "effect";
import type { ConversationId } from "@shared/transcripts";

/** Native Promise boundary. Web Locks disappear when a tab crashes, so another
 * tab can recover its draft without ever sealing a live tab's mutable buffer. */
export const acquireDraftLock = (conversation: typeof ConversationId.Type) => Effect.acquireRelease(
  Effect.tryPromise({
    try: () => new Promise<(() => void) | null>((resolve, reject) => {
      if (!globalThis.navigator?.locks) {
        reject(new Error("This browser does not support safe transcript buffering. Use a current browser on HTTPS or localhost."));
        return;
      }
      void navigator.locks.request(`yente-transcript-draft:${conversation}`, { ifAvailable: true }, (lock) => {
        if (!lock) { resolve(null); return; }
        return new Promise<void>((release) => resolve(release));
      }).catch(reject);
    }),
    catch: () => new Error("Could not lock the transcript buffer. Use a current browser on HTTPS or localhost."),
  }),
  (release) => Effect.sync(() => release?.()),
);
