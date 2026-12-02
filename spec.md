# AI Voice Matchmaking — High-Level Design Handoff

## 1. Product

The product is an AI-augmented **concierge matchmaking service**, closer to Tawkify/Three Day Rule than a swipe app.

**Terminology:** People using Match mode are **clients**. Use “client” consistently in Match-specific documentation and prompt prose. “User” refers to generic authentication or shared application behavior; “participant” is reserved for shared Interviewing concepts spanning modes. People using Pitch mode are **pitchees**. Technical identifiers such as `auth.users`, `user_id`, and shared participant APIs retain their existing names.

Basic loop:

1. A client has a voice consultation about themselves and what they want.
2. System identifies promising matches.
3. Each client independently accepts or declines a proposed match.
4. Mutual acceptance results in arranging a real-world date.
5. After the date, each client has another voice consultation.
6. The system learns from actual dating outcomes and uses that information in future matching.
7. Clients may mutually request second, third, etc. dates.

Post-date evidence should eventually matter more than initial stated preferences. Research suggests stated preferences are relatively weak predictors of actual attraction.

The system makes **no architectural distinction between men and women**. Sex, gender, sexual orientation, etc. are ordinary person attributes and partner preferences/requirements. Matching mechanics are symmetric.

---

## 2. Principal Intelligent Components

There are four distinct AI roles with deliberately different information and capabilities.

### Interviewing: shared Consultation and Summarization

**Interviewing** is a reusable process with two halves:

* **Consultation:** prepare the prompt, connect the user to the voice-AI Consultant, and save new transcript entries.
* **Summarization:** read a user's pending transcripts from the database, prepare a summarizer prompt, send that prompt and the transcripts to an LLM, and save its results JSON.

The current modes are **Pitch** (`pitch`), **Match** (`match`), and **Sophia** (`sophia`, specified below). Pitch explains Yente to investors, partners, and other interested people and records listener preferences, referrals, and feedback. Match is the actual matchmaking service. The Consultant and Summarizer described below are the Match instance of this pattern; Pitch has its own instance of the same two roles. Further modes use the same Interviewing implementation. Match mode is distinct from the separate Matcher role.

Each mode supplies an `InterviewMode` object. Shared orchestration selects it through an `InterviewModes[mode]` registry, never through conditionals comparing mode names. The Worker contract is generic in the mode's Effect results schema:

```typescript
interface InterviewMode<S extends ResultsSchema> {
  resultsSchema: S;
  prepareConsultantPrompt(user): Effect<ConsultantPrompt>;
  prepareSummarizerPrompt(user, transcripts): Effect<Prompt>;
  saveSummaryResults(user, results: S["Type"]): Effect<void>;
}
```

This is a conceptual signature; implementation includes typed errors, injected service requirements, and capability metadata. **The LLM interprets transcripts.** The mode's prompt function directs that interpretation and requests results JSON; the mode's persistence function writes validated results to the database. The mode does not implement transcript interpretation or make the LLM request. Shared Summarization owns the LLM call and the processing lifecycle.

The schema determines the persistence function's input type. Results cross the heterogeneous registry as untrusted JSON and are strictly decoded with the selected mode's schema before its typed writer is called. Malformed JSON, wrong field types, and unknown properties fail without applying updates. No assertion or universal union of Pitch and Match fields substitutes for validation.

Definitions are split by execution environment: **Shared** owns the mode identifier schema, common mode participation policy, and opening instructions. **Worker** owns prompt preparation, results schemas, and persistence. **Web** owns its mode interface and registry, including labels, presentation, and demo behavior. The Worker does not import Web mode definitions. Server prompts, private context, and database capabilities do not enter the browser bundle. Dependencies are injected with Effect services and Layers.

Information segregation and the choice of what feeds into a later Consultation remain the responsibility of each mode's functions and domain capabilities. Interviewing has no separate public/private memory model. The information-access requirements elsewhere in this specification still apply.

Summarization batches all eligible pending conversations for **one user and one mode** into one request, retaining conversation boundaries and transcript order. A conversation is eligible when closed or inactive for ten minutes; fresh active conversations remain pending. The complete transcript of a pending conversation is supplied, including prior segments when late entries reopen it. Already completed conversations are not included unless reopened. Modes must merge corrections without duplicating saved facts.

Shared orchestration durably claims the batch, prevents concurrent summarizations of the same user/mode, and performs no external LLM I/O inside a database transaction. It validates every claimed conversation's transcript revision and attempt before committing mode-specific writes and batch completion atomically. A changed revision requeues the still-owned batch without applying its results. A manual reset resets the entire user/mode batch and fences obsolete results. Failures remain visible and require manual reset under the current recovery policy. Empty batches of conversations can complete without an LLM call.

On Cloudflare, successful transcript inserts and conversation closure enqueue a user-scoped summary notification immediately, plus a delayed check after ten minutes to cover abandoned conversations. Queue consumers retain the eligibility and claim rules above. An hourly Cron Trigger enqueues a sweep notification; its consumer discovers eligible pending users and enqueues their jobs. Queue payloads contain only a job discriminator and, for user jobs, the branded auth user ID. Delivery failures retry with exhausted messages retained in a dead-letter queue; failed or interrupted claimed summaries still require manual reset. Notifications occur after database commits. If enqueueing fails, saved transcripts remain acknowledged and the hourly sweep recovers eligible pending work.

Pitch and Match both implement Consultation and Summarization through the shared lifecycle. Match maintains the current client’s six domain snapshots. Matching, meet-up workflows, cross-client writes, and safety policies remain deferred.

Match is available at `/match`. API and database mode identifiers are `match`, `pitch`, and `sophia`; `interview.conversations.mode` holds this discriminator, and transcript rows inherit it through their conversation. Existing pages must be refreshed after deploying this change.

### Consultant

The Consultant is the only conversational AI.

It conducts voice conversations with a client concerning:

* the client's attributes, requirements, and preferences ("Facts");
* proposed/potential matches;
* dates the client has had;
* whether the client wants another date with someone.

The Consultant should initially receive **conservative access** to information.

It uses only tightly controlled user-tools. It does not directly update durable domain data. Instead, conversations are transcribed and submitted for later processing by the Summarizer.

The Consultant may access:

* the client's current facts, requirements, preferences, consultant_notes, and public_notes, supplied as initial context; never matcher_notes;
* public summaries of people with whom the client has an appropriately pending match;
* public summaries of meet-ups involving the client;
* other information deliberately exposed through user-tools.

User-tools enforce information visibility. The Consultant must not receive secret information and then be instructed not to reveal it.

### Summarizer

The Summarizer is non-interactive.

It reads consultation transcripts and converts what was learned into durable structured information and summaries.

Its responsibilities include:

* updating Facts about the speaking client;
* updating/superseding appropriate summaries;
* processing post-date reports;
* recording a client's desire for another date;
* maintaining summaries concerning recent dating interactions and meet-ups.

When deriving a Fact, the system records the evidence/reason for the decision. It does **not** normally ask the client to reconfirm the Summarizer's interpretation. Ambiguity should instead be resolved conversationally by the Consultant before the transcript reaches the Summarizer.

The Summarizer may eventually consist of several separately permissioned capabilities rather than one omnipotent service.

A major unresolved issue is **cross-person inference**. Example:

> Three consecutive dates independently report, "I wasn't attracted to her." Should her matcher-only summary acquire an inference such as "probably not conventionally attractive"?

This is intentionally unresolved because it is simultaneously a core potential competitive advantage and a substantial business, ethical, data-protection, and defamation issue.

Safety reports must ultimately have a separate path. A credible allegation of aggression, coercion, harassment, etc. must not simply wait for ordinary corroboration before anything can happen.

### Matcher

The Matcher is a non-interactive LLM process.

It can read matching-relevant private information across clients but cannot:

* modify clients' records;
* communicate with clients;
* generate explanations for clients.

Its output is an opaque compatibility score, possibly accompanied by confidence. No natural-language rationale or underlying matching information is exposed to user-tools.

Matching occurs in two stages.

**Stage 1: deterministic eligibility.**

For pair `(A, B)`:

* A's partner Requirements must be satisfied by B's Facts.
* B's partner Requirements must be satisfied by A's Facts.

Failure in either direction hard-excludes the pair. The LLM does not decide whether a hard requirement matters.

**Stage 2: LLM compatibility evaluation.**

For eligible pairs requiring reconsideration, the Matcher considers both clients':

* factual attributes;
* partner preferences;
* appropriate private summaries.

It produces one compatibility score for the pair, currently envisioned as something like 1–10, although the scale is not settled.

A pair requires rescoring if it has never been scored or relevant information for either client has changed since the previous evaluation. Per-client matching revisions can support this without eagerly invalidating every pair.

Exactly how scores become actual match proposals remains to be designed.

### Appointment Secretary

The Appointment Secretary is non-conversational and has **plenary scheduling authority**.

Once authorized to arrange a meet-up, it may:

* inspect the clients' scheduling/first-date preferences;
* inspect their calendars;
* choose a time;
* choose a venue;
* create calendar invitations/appointments;
* observe acceptance/rejection;
* use rejection reasons when making another scheduling attempt.

Its communication with clients is through **calendar invitations**, not conversational messaging.

It should receive only information needed for scheduling. It does not need general matcher-only private information.

Calendar and venue/place capabilities should be explicit capabilities available to the Appointment Secretary.

---

## 3. Voice Architecture

The current MVP choice is the **OpenAI Realtime API**.

The browser connects directly to OpenAI through WebRTC rather than maintaining a persistent server-side audio relay.

At session creation, the server mints two distinct short-lived credentials:

1. an OpenAI ephemeral Realtime credential, with system instructions and function/tool definitions established server-side;
2. a separately scoped application JWT authorizing calls from the browser to the application's backend.

Tool flow:

```text
OpenAI
   ↓ function_call over WebRTC data channel
Browser
   ↓ authenticated HTTP request
Application backend
   ↓ validated result
Browser
   ↓ function_call_output
OpenAI
```

OpenAI does not directly invoke application backend tools. The browser relays tool calls.

The backend treats these endpoints as public attack surfaces. Model-produced arguments never establish authorization. User identity and scope are re-derived from the authenticated application credential.

Transcripts also arrive through the browser's Realtime connection and must be forwarded for durable persistence.

For the current Live implementation, the browser displays each transcript event immediately and durably buffers the original events locally. It sends one database chunk after 30 seconds from the first buffered event or 10 seconds without a new event, whichever occurs first; exceptionally large buffers may flush earlier. Conversation end and page departure also finalize the current buffer, with best-effort delivery on departure. Browser suspension may delay timers. Each finalized chunk has a stable ID and immutable event list for safe retries. Active drafts are protected against concurrent recovery by another browser tab.

The shared summarizer expands chunk rows and existing single-event rows before invoking mode prompt preparation. It preserves speakers, event IDs, exact deltas, audio timestamps, and conversation boundaries. Storage chunk boundaries do not imply completed turns. This uses the existing transcript JSON column and requires no schema migration or database reset.


User speech transcription must be explicitly enabled. Model speech transcripts are available from the Realtime response events.

The voice-provider boundary should remain replaceable. Voice technology is not considered a differentiated part of the business.

---

## 4. Persistent Person Information

Authentication tables belong to `auth`. Match-specific tables belong to `match`, with each Match client represented by a row in `match.clients` (`client_id`). Pitch-specific tables belong to `pitch`, with the Pitch user called a **pitchee** (`pitch.pitchees`, `pitchee_id`). Shared conversations and transcripts belong to `interview`.

A client or pitchee row's `id` is its primary key and a foreign key to `auth.users.id`: all three IDs use the same value for a person. The participant rows are independent and optional. Only an active participant row, together with an active authenticated user, authorizes access to that mode. There is no `can_match` flag. Nullable `pitch_prompt` belongs to `pitch.pitchees` and does not decide access. Mode-specific profile data never belongs on the auth user.

Provisioning atomically creates or updates the auth identity and explicitly requested mode rows. Omitted mode flags preserve existing access. Revocation soft-deletes the relevant row; explicit regrant restores it without replacing its ID. Database setup creates a fresh schema directly, with no migration from the discarded database. For databases initialized before Match domain tables were enabled, `db:setup-match` adds those tables atomically without replacing existing data.


The interview Facts schema is defined in `packages/worker/db/facts.sql` and validated by `packages/shared/src/match.ts`. Deterministic matching semantics remain deferred.

`packages/worker/db/facts.sql` defines six Match tables with three shapes: `facts`; structurally identical `requirements` and `preferences`; and structurally identical `consultant_notes`, `matcher_notes`, and `public_notes`. Fresh database setup installs all six, including PostGIS. Requirements are hard eligibility criteria; preferences are soft compatibility criteria. The Consultant receives only the current client's facts, requirements, preferences, consultant notes, and public notes; its store never queries matcher notes. The Summarizer reads and writes all six current-client tables.

All six tables retain prior rows, mark them with `superseded_at`, and link complete replacements through `supersedes`, with nonempty transcript evidence and an interpretation `reason`. Each table has at most one current snapshot per client. Null output for a table leaves it unchanged; a non-null output replaces its complete snapshot. Stored domain rows follow the explicit revision exception to LCS soft deletes below. Auth, participation, and source transcript/conversation reads still exclude deleted records.

Unknown fields remain null. JSON ranges have inclusive `lower`/`upper` endpoints; null endpoints are unbounded. Persistence converts to/from PostgreSQL canonical ranges. Location uses validated longitude/latitude; place names remain in notes until trusted coordinates are available, with no invented geocoding. Distances are kilometers and heights centimeters. Enumerations and ISO-639-1 codes are validated. The old root `summarizer_prompt.md` is historical, not the runtime contract: its combined required/preferences buckets, delta updates, exclusive JSON ranges, identity output, and distance wording are superseded by this six-table contract.

Post-date summarization may eventually update BOTH matcher_notes AND public_notes for other clients involved in a trusted meet-up, but never their facts, requirements, preferences, or consultant_notes. Cross-client writes are inactive until trusted relationship authorization exists. Model-provided identities or names cannot authorize a write. Public notes require particular care with negative impressions, allegations, and personal information; preserve attribution and uncertainty, distinguish reports from established facts, and omit content when sharing is inappropriate or uncertain. Permission to update public notes does not settle cross-person inference or disclosure policy.

Conceptually, each client has database-backed:

### Facts

Structured factual descriptions in three broad categories:

* attributes about themselves;
* attributes they prefer in a partner;
* attributes they **require** in a partner.

Facts will include geographic and language information, among other things.

Requirements participate in deterministic eligibility filtering. Detailed requirement representation/semantics remain to be designed.

### Summaries

There need not be one monolithic "private summary." Summaries should be purpose-specific so processes can receive only what they need.

At minimum, private information needs to represent:

* **what the client is like**;
* **what the client likes in a partner**;
* **what the client enjoys/wants on a first date**.

The Matcher needs the first two kinds.

The Appointment Secretary principally needs the scheduling/first-date information and should not thereby gain access to unrelated candid matcher information.

There are both **private** and **public** summaries.

"Public" does **not** mean Internet-public. It means information deliberately made available to authorized other clients/Consultants under the match lifecycle.

Private summaries are available only to privileged internal processes with a need for that particular summary type.

Summary revisions should retain provenance sufficient to reconstruct why consequential information was produced.

---

### Profile photos — planned capability

This is an agreed product requirement, not an implemented feature. The consulting page will support image uploads. Successful uploads will trigger backend image processing with two separate assessments:

1. **Publication eligibility.** Evaluate the photo against explicit application photo requirements, including a no-nudity rule. Return `approved`, `rejected`, or `needs_review`, with specific reasons. Generic provider moderation signals may inform this decision but do not substitute for the application's rules. Processing failures and uncertain decisions must leave the photo private.
2. **Suitability advice.** Evaluate the photograph's usefulness for a dating profile: lighting, sharpness, framing, face visibility, distracting backgrounds, and whether multiple people make the subject unclear. Prefer concrete observations and actionable suggestions over a single score. Assess presentation rather than ranking the person's attractiveness or promising more matches. Suitability concerns alone do not block publication unless they also violate an explicit photo requirement.

Uploads remain private while processing. Only an approved photo becomes eligible for disclosure, and normal match-lifecycle authorization still applies. Here, “public” means visible to authorized potential matches and their permitted Consultants, not accessible to everyone on the Internet. The backend enforces this gate; neither the browser nor the conversational AI can override it.

Persist both assessments with the photo and the provenance of the decision, including the applicable policy/model versions. Notify the active Consultant after results are saved, supplying the publication decision, reasons, and suitability observations as factual context. If the conversation has ended, retain the results for a later consultation. The Consultant need not receive the raw image to explain the findings and must not invent visual details beyond the supplied results.

The Consultant should distinguish acceptance from advice. For example: “That photo meets our requirements. A solo photo would make it clearer which person is you.” A rejection should be direct and respectful: “That photo contains nudity, so we can't use it. Please upload a clothed photo.” Avoid sexual compliments or personal judgments. Cite Terms of Service only when an actual adopted term supports the decision. Image analysis can be mistaken, including about the number of people; preserve uncertainty rather than presenting guesses as facts.

The complete photo policy, review/recourse workflow, storage and retention details, and model selection remain to be designed. This requirement does not authorize implementing the upload or analysis pipeline yet.

---

## 5. Reports About Other People

Post-date consultation can generate information about:

* the speaking client;
* the person they dated;
* the meet-up itself;
* whether they want another date.

Information one person supplies about another is particularly sensitive.

Subject-about-another-person information should be **append-only/superseding rather than destructively overwritten**, preserving historical evidence and supporting later dispute review.

Previously discussed tentative corroboration rules such as "two matching reports" are **not considered settled**. Factual/behavioral allegations and subjective character judgments probably require different treatment.

Cross-person inference policy remains explicitly deferred.

---

## 6. Match Identity and Lifecycle

Clients in a Match are designated **left** and **right**.

Assignment is arbitrary but deterministic, canonical, and immutable. It must not depend on gender, who was proposed first, who responded first, etc.

Conceptual match states include:

```text
proposed
left-accepted
right-accepted
matched
declined
```

A second acceptance transitions the Match to `matched`.

Critically, unilateral acceptance is **not visible to the other client**.

For example, if the internal state is:

```text
left-accepted
```

the right client's tools continue to expose only that a match has been proposed. The right client must not learn that the left client already accepted before making their own decision.

This privacy behavior is enforced by backend views/capabilities, not Consultant instructions.

A declined pair is not necessarily excluded forever. After sufficient time, sufficiently weak rejection, and/or sufficiently meaningful changes, the pair may become eligible for reconsideration. Exact policy is deferred.

Match scoring history should be retained rather than simply overwritten.

Additional lifecycle details such as expiration, withdrawal, closure, and whether reconsideration creates a new Match episode remain to be settled.

---

## 7. Meet-Ups

A Match and a MeetUp are different domain concepts.

**Match:** Do these two people mutually want to meet?

**MeetUp:** When and where will a particular encounter between them happen?

A matched pair can have multiple MeetUps: first date, second date, third date, etc.

Meet-up mechanics and detailed lifecycle are deliberately deferred.

For the **first date**, mutual Match acceptance deterministically authorizes/creates the first MeetUp. This should be ordinary domain workflow, not an LLM decision.

For subsequent dates:

1. Consultants separately ask clients during post-date conversations whether they want another date.
2. Summarizers extract and record those intentions.
3. When ordinary domain logic sees mutual desire for another date, it authorizes/creates another MeetUp.
4. Appointment Secretary schedules it.

Thus:

> LLMs interpret human statements; deterministic domain logic performs known workflow transitions when interpreted facts satisfy established conditions.

MeetUps themselves need summaries.

### Meet-up private summary

Operational information useful for scheduling, such as scheduling/venue constraints learned from rejected invitations.

### Meet-up public summary

Information that allows each client's Consultant to discuss the encounter with that client.

---

## 8. Subject-Scoped Information

Information should be understood as authored information concerning a canonical subject rather than arbitrary transcript chunks.

Subjects can include:

* the client themself;
* another identifiable client;
* a meet-up;
* potentially a venue.

Subject identity must be canonical. Spoken names are never trusted as database identity.

Author-scoped information can only be read or modified through capabilities appropriate to that authenticated author, except for explicitly privileged internal processes such as the Summarizer and Matcher.

General-purpose vector/RAG storage is **not** the primary fact store.

Structured information with defined semantics uses structured fields/direct lookup. Vector retrieval may later be added narrowly for genuinely open-ended narrative material.

---

## 9. Information Isolation

This is a central architectural property.

The major principals intentionally have different capabilities:

```text
                         Matcher
                  cross-client matching reads
                     │          │
                     │        score
                     ▼          ▼
Client ←→ Consultant → Match workflow
          │                 │
          │ transcript      │ successful match
          ▼                 ▼
      Summarizer      Appointment Secretary
          │                 │
          ▼                 ▼
 Facts / Summaries     Calendar / Places
```

The design principle is:

> Do not give an AI information it must merely be instructed not to disclose.

Information restrictions should instead be implemented by data views, service interfaces, authorization, and separate process capabilities.

An explicit read/write **information-access matrix** for Client, Consultant, Summarizer, Matcher, Appointment Secretary, and future safety/review processes remains to be produced. This is an important next design artifact.

---

## 10. Provenance and Auditability

Consequential AI-derived information should retain enough internal provenance to reconstruct its origin.

Likely provenance includes:

* source transcript/report;
* evidence/reason for an inferred Fact or summary claim;
* timestamp;
* model;
* prompt/schema/model version;
* superseded revision.

This information is for auditability and dispute handling. It is not automatically client-visible.

AI operations should be retryable without causing duplicate or partial state changes.

---

## 11. Important Business/Product Risks

### Matching quality

Initial stated preferences are not assumed to predict attraction particularly well. Actual post-date outcomes should become increasingly important matching evidence.

### Liquidity

Cold-start local density is probably a larger business risk than interview or LLM quality. The service requires enough simultaneously available compatible people in a geographic market.

### Safety

Arranging real-world meetings creates meaningful duty-of-care concerns. Identity verification, vetting, reporting, and emergency/safety workflows require deliberate design.

Safety reports require a path separate from ordinary compatibility summarization. A single credible serious allegation may justify human review or temporarily stopping matching/meet-ups without waiting for corroboration.

### Hidden third-party information

The system may influence a person's dating opportunities using information supplied by previous dates that the subject cannot see. This creates substantial legal, ethical, and product-policy questions.

### Public summaries and recourse

Whether a person may inspect or challenge claims in their own client-visible public summary remains unresolved.

### Cross-person inference

Whether and how multiple subjective reports may be aggregated into inferred characteristics of another real person is deliberately unresolved and requires business, ethical, and legal analysis.

---

## 12. Security Principles Specific to This Application

The browser-mediated Realtime tool architecture means backend tool endpoints are effectively public attack surfaces.

Therefore:

* authorization never depends on model-supplied identity;
* authenticated identity/scope is derived server-side;
* tool schemas are validation aids, not security boundaries;
* the session-mint endpoint needs strong cost-abuse/rate-limit protection;
* third-party secrets remain server-side;
* prompt injection cannot grant capabilities unavailable to the authenticated user-tool;
* privileged internal processes receive separate, minimal capabilities.

This application handles exceptionally sensitive information: romantic/sexual preferences and identifiable reports about real people. Breach impact and indirect disclosure risk should influence the architecture from the beginning.

---

## 13. Important Deferred Design Areas

The following are intentionally **not yet settled** and should not be silently invented during implementation:

1. Further evolution of Facts fields and deterministic matching semantics.
2. Deterministic Requirement eligibility semantics beyond interview extraction.
3. Match score scale/prompt and scoring methodology.
4. Policy turning compatibility scores into Match proposals.
5. Limits on simultaneous proposals/matches.
6. Full Match lifecycle, expiration and reconsideration rules.
7. Detailed MeetUp lifecycle and rescheduling mechanics.
8. Cross-person inference/corroboration policy.
9. Client visibility, correction and dispute policy.
10. Safety/human-review procedures.
11. Calendar provider and exact calendar permissions.
12. Venue/place provider and reservation mechanics.
13. Retention/deletion policies.
14. Authentication and identity-verification mechanics.
15. Detailed account lifecycle.
16. Exact consultation initiation/follow-up mechanics.
17. Exact information-access matrix.

---

## 14. Next High-Level Design Work

Before detailed implementation design, the most useful next artifacts are:

1. **Information-access matrix** — rows for every information category and columns for Client/Consultant/Summarizer/Matcher/Appointment Secretary/safety processes, specifying read/write/derived-view access.

2. **Domain lifecycle diagrams** — Account, Consultation, Match, MeetUp and post-date review.

3. **Event/workflow map** — transcript completed → summarization → matching invalidation → rescoring → proposal → mutual acceptance → MeetUp → scheduling → calendar response → date → post-date consultation.

4. **Failure/idempotency rules** for each asynchronous intelligent operation.

These should expose most remaining architectural holes before detailed schemas or implementation begin.


### Summarizer domain revisions and transcript evidence

All domain records produced by summarization use `superseded_at` and a required,
nonempty `from_transcript` UUID array of supporting `interview.transcripts.id`
values. They have neither `updated_at` nor `deleted_at`. This is an explicit
application-specific exception to the generic soft-delete convention in LCS.md.
Conversation processing state is bookkeeping, not a domain result, and keeps its
existing lifecycle timestamps and soft deletion.

The domain output tables are `pitch.summary`, `pitch.referrals`, `pitch.feedback`,
and all six Match tables described above. Each emitted result,
including the summary, must supply its supporting transcript IDs. Prompts explain
that these are stored row IDs: all fragments expanded from a buffered chunk cite
the same chunk ID, never a provider event ID. A replacement supplies a complete
record and cites evidence from the current batch; it may also retain supporting
citations from the record it replaces. Unchanged records are omitted.

The mode's `InterviewMode.saveSummaryResults` implementation validates evidence
and owns supersession: stamp the current record's `superseded_at`, then insert a
new UUID row linked to its predecessor by `supersedes`. Preserve old content and
citations, and carry forward human follow-up fields. Only current records are
loaded into prompts. Reject stale or foreign targets, duplicate targets, and
citations outside the supplied batch or target's existing evidence. Every source
must belong to an active transcript/conversation for the same user and mode.
The entire result batch and conversation completion commit atomically.

### Sophia InterviewMode

Sophia (`sophia`, `/sophia`) discusses the Sophia architectural pattern itself:
conversation → interpretation → durable state → action → feedback → better
conversation. Its Consultant explains the separation of conversation from
interpretation, explores applications, and invites criticism. It has no knowledge
of Yente or other modes' memory. Dating is merely one possible application. Its
only tool ends the conversation. It explains the real feedback-to-email process
and may lightly acknowledge the irony of discussing its own working architecture,
without forcing a joke or claiming self-awareness or confirmed email delivery.

Participation is represented by `sophia.prospect`, keyed by the auth user ID and
maintained exclusively by provisioning. Its `prompt` describes the prospect; it
has the normal participation timestamps and soft-deletion behavior. The CLI
supports `--sophia true|false` and `--sophia-prompt "Description"`. Supplying a prompt
alone grants/restores access; omitted flags preserve existing values. Revocation
and restoration retain all state and feedback. A prompt cannot accompany revocation.

The Summarizer maintains `sophia.prospect_state`: a short `employer_project`,
long-form `notes`, and nonempty `from_transcript` evidence. This follows the normal
complete-state revision mechanism: a new UUID row, `supersedes` pointing to the
prior row, `superseded_at` marking the old row, and one current state per prospect.
Unknown state may be absent before the first summarized conversation. Every
replacement must identify the current row and validate current-batch evidence.

`sophia.feedback` records substantive feedback and any request for human attention.
The Summarizer combines related issues from the same conversation when appropriate,
preserving all actionable points and conversation boundaries. Each row contains an
explanation, required transcript evidence, and nullable human-written `response`.
**Explicit exception to the general domain revision rule:** feedback has no
supersedes mechanism. Its content is sent outward by email and remains unchanged;
substantive corrections are new follow-ups. The model must compare all saved
feedback before emitting anything and avoid duplicate issues on reprocessing.
Exact repeats with the same explanation and evidence are suppressed by the writer.
The AI cannot write response, provisioning data, or email bookkeeping.

Every new Consultant session receives the prospect description, current state,
and all feedback with human responses. State history remains stored for provenance
but only the current state is supplied. Both state and feedback use the same
`from_transcript` evidence column as Pitch and Match.

There is no `feedback_delivery` table. Feedback commits with summary completion;
email is dispatched afterward. `email_status`, `email_claim`, and `email_claimed_at`
on feedback support retries and expiring concurrency claims. These operational
fields are excluded from AI context/output. Sender and destination are deployment
configuration, not AI-selected. Effect layers inject the Cloudflare native email
adapter or Bun's no-send adapter. Bun marks delivery skipped. Queue retry and
hourly discovery recover pending sends independently of interpretation. A crash
after email acceptance but before acknowledgment can still produce a duplicate
bearing the same feedback ID.

Fresh setup installs the final schema; `db:setup-sophia` adds it to databases
without Sophia. Existing original Sophia installations use `db:upgrade-sophia`
with old application/summary workers stopped. The atomic upgrade preserves
identities, state evidence, feedback content, replies, and completed delivery
status while splitting `users` into `prospect` and `prospect_state`, removing
feedback supersession, and dropping the delivery table. Old unsent superseded
feedback is skipped; all old feedback records are retained. Missing evidence for
nonempty legacy state blocks the upgrade without altering data.

### Sign-in form implementation

The email/password sign-in form uses controlled React fields and Effect Schema validation, with decoded passwords represented by `Redacted`. This is an explicit application-specific exception to LCS §3.3: do not add Effect Form for these two fields. Preserve email on retry and clear the password after authentication attempts.

### Telephone consultations

Telephone consultations use Twilio Programmable Voice for keypad authentication,
then GPT-Live SIP for audio and a server-owned sideband WebSocket for events.
This extends §3 with a telephone transport. The browser's WebRTC transport remains
supported. Shared mode opening instructions are now owned by Shared; Web retains
presentation and browser demo behavior.

A caller enters an eight-digit access code and a six-digit passcode. Codes are
strings, preserving leading zeros. The access code selects a user and interview
mode; the stored telephone number is contact information and does not restrict
which number may call. An active `auth.telephone_access` row and active mode
participation are both required. Passcodes are salted password hashes. Codes,
passcodes, and authentication exchanges are excluded from Consultant context and
consultation transcripts. Administration can grant, revoke, restore, change the
contact number, rotate either code, list access, and clear an access-code lockout.

Defaults are three attempts per call, ten PIN attempts per access code and twenty
access-code submissions per originating number in fifteen minutes. These limits
are enforced in shared PostgreSQL state before password verification. Per-call
state expires for authentication after five minutes. Revocation and credential
changes fence pending authentication and handoff state through a credential
revision. Active controllers recheck authorization on their recovery alarm.

Successful authentication produces a random, single-use, sixty-second SIP handoff
token. The server binds it atomically to one OpenAI session, while allowing retries
for that same session. Provider signatures are verified before processing inputs.
The incoming OpenAI webhook must present the validated handoff before private
context is prepared. Caller metadata does not establish authorization.

One SQLite-backed Durable Object per Twilio call owns session setup, the sideband,
greeting, telephone tools, transcript persistence and finalization. It stores each
received transcript event durably under its own key, retaining stable row UUIDs
and sequence numbers for database retries. Existing transcript storage accepts
these single-event rows. Five-second alarms flush pending rows, recheck access,
and recover interrupted setup or connections. Each write and conversation closure
notifies the existing summary queue; summarization remains isolated by user/mode.

Only `end_conversation` is supplied on the telephone channel. Shared inactivity
logic is driven by measured reflected PCM audio; unavailable measurements disable
silence-based termination. Audio samples are used transiently for activity
measurement. The default maximum call duration is thirty minutes. After requesting
hang-up, the controller drains events until `session.closed` or a fifteen-second
finalization deadline. Interrupted capture and missing finalization are recorded
as incomplete in controller state. A sideband reattachment can recover only the
provider's short replay window, so complete capture after a disconnection cannot
be guaranteed. Actual farewell playback and SIP interoperability require a live
acceptance call.

Telephone setup is additive (`db:setup-telephone`); fresh setup includes it.
`TELEPHONE_ENABLED` defaults to false, and telephone credentials are optional for
the browser deployment. Alchemy owns the Durable Object namespace and migration.
Telephone attempt counters and call-association rows are operational bookkeeping,
separate from summarizer-owned revisioned domain records.
