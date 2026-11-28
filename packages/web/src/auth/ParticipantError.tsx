import { LogoutButton } from "./LogoutButton";
export function ParticipantError({ error }: { error: unknown }) {
  return <><LogoutButton /><main className="mx-auto max-w-lg p-8"><h1 className="text-3xl font-semibold">Conversation unavailable</h1><p role="alert" className="mt-4">{error instanceof Error ? error.message : "Could not load your participation. Please try again."}</p></main></>;
}
