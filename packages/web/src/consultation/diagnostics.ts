import { Schema, type SchemaIssue } from "effect";

const Metadata = Schema.Struct({
  type: Schema.optional(Schema.String),
  event_id: Schema.optional(Schema.String),
  delegation_id: Schema.optional(Schema.String),
  event: Schema.optional(Schema.Struct({ type: Schema.optional(Schema.String) })),
});

function issues(issue: SchemaIssue.Issue, path: ReadonlyArray<PropertyKey> = []): Array<{ path: string; problem: string }> {
  if (issue._tag === "Pointer") return issues(issue.issue, [...path, ...issue.path]);
  if ("issues" in issue) return issue.issues.flatMap((child) => issues(child, path));
  if ("issue" in issue) return issues(issue.issue, path);
  return [{ path: path.map(String).join(".") || "(event)", problem: issue._tag }];
}

// Do not dump raw events or Error objects: they can contain transcript, prompt,
// tool arguments, or credentials. Log protocol metadata and validation paths.
export function reportEventFailure(data: unknown, error: unknown): string {
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(Metadata))(data);
  const metadata = decoded._tag === "Some" ? decoded.value : undefined;
  const eventType = metadata?.event?.type ?? metadata?.type ?? "unknown event";
  console.warn("[Live event rejected]", {
    type: metadata?.type ?? "unknown",
    nestedType: metadata?.event?.type,
    eventId: metadata?.event_id,
    delegationId: metadata?.delegation_id,
    validation: Schema.isSchemaError(error) ? issues(error.issue) : [{ path: "(handler)", problem: "Unexpected failure" }],
  });
  if (metadata?.type === "response.event") {
    return `A Live tool event (${eventType}) could not be processed. The image request may be incomplete. See the browser console for details.`;
  }
  return `An unreadable Live event (${eventType}) was skipped. The transcript may have a gap. See the browser console for details.`;
}
