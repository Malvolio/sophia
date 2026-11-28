# Lorton CloudFlare Stack (LCS)

A reusable specification for developing and deploying TypeScript web applications on Cloudflare Workers using Effect as the application framework.

This document defines the stack, conventions, and constraints that apply to every LCS application. Individual application specifications extend this document with their own purpose, domain model, and feature requirements. Where an individual spec conflicts with LCS, the individual spec takes precedence and the deviation should be noted explicitly.

---

# 1. Overview

LCS applications are:

* TypeScript, strictly typed throughout
* Effect-first — Effect is the application framework, not a utility library
* Deployed to Cloudflare Workers via Alchemy
* Optionally equipped with a React front-end
* Optionally backed by a relational database (Neon PostgreSQL or Cloudflare D1)

The back-end section applies to all LCS applications that need a back-end.
The front-end section applies to applications with a UI.
The deployment section applies to all LCS applications.

---

# 2. Back-End

## 2.1 Effect-first

**This is an Effect application.**

Effect is not a utility library wrapped around the edges of a conventional TypeScript codebase. It is the application framework. Every part of the application that Effect can express idiomatically, Effect should express.

Use Effect idiomatically and visibly throughout:

* Effect services and Layers for all application and infrastructure components
* Effect Schema for all boundary validation and domain types
* `Redacted` for all secrets
* Branded types for all domain IDs and semantically significant primitives
* Typed errors — no thrown exceptions in application code
* Scoped resources
* Effect SQL for database access
* Effect HttpApi for all application-owned HTTP endpoints
* `effect/ai` where AI capabilities are required
* Effect Atom for meaningful client-side reactive state (see front-end section)
* Compositional Effect workflows throughout

Avoid in application code:

* Raw Promises
* `async`/`await` application workflows
* `try`/`catch` and thrown exceptions
* Singleton infrastructure clients
* Module-level mutable state
* Untyped environment access
* Independent validation or type systems where Effect Schema can express the contract (do not introduce Zod or equivalent)

Third-party Promise-based APIs may be wrapped at infrastructure boundaries.

---

## 2.2 Dependency Injection

**All application services and infrastructure capabilities MUST be injected from request surfaces using Effect services and Layers.**

Request surfaces are composition roots. Examples:

* HTTP request handlers
* Webhook handlers
* Cloudflare Queue consumers
* Other Cloudflare Worker entry points

A request surface constructs and provides the Layer required by the Effect program it executes.

Application and domain services MUST NOT:

* Instantiate infrastructure clients themselves
* Directly access Cloudflare bindings
* Directly read environment variables or secrets
* Construct implementations of their own dependencies
* Rely on hidden global infrastructure state

When there is reasonable doubt about whether something should be an injected service, prefer injection.

Conceptual structure:

```text
Request surface
      |
      +-- ApplicationLive
             |
             +-- DomainService(s)
             |      +-- InfrastructureService(s)
             |
             +-- Database
             +-- ObjectStore (if used)
             +-- Configuration
```

The dependency graph is a feature of the application and should remain visible.

---

## 2.3 Schema-First Boundaries

**Effect Schema is the authoritative schema and validation system.**

Use Schema wherever data crosses a meaningful boundary, including:

* HTTP request parameters and bodies
* HTTP responses
* Webhook payloads from external systems
* Structured AI output
* Persisted structured data
* Browser localStorage data
* Queue message payloads — IDs in queue payloads remain branded domain types after decoding
* Configuration values
* External API data the application relies upon

Do not trust a TypeScript type assertion as runtime validation.

Decode untrusted data at the boundary. Once successfully decoded, application code operates on the validated domain representation and does not repeatedly re-validate the same data.

Reuse schemas across forms, API boundaries, persistence, queue payloads, and application code where doing so does not improperly couple distinct concerns. Do not duplicate the same business invariant in multiple unrelated validation definitions.

---

## 2.4 Branded Domain Types

**Use branded types liberally for values whose accidental interchange would represent a programming error.**

All domain IDs MUST be branded. A `UserId` must not be assignable to a `ResourceId` merely because both are strings.

Prefer Schema-defined brands so runtime decoding and static domain typing derive from the same definition.

Other semantically significant primitive values should be branded where useful:

* Opaque public or session identifiers
* Externally assigned identifiers
* Other primitives where category errors are plausible

Do not brand ordinary strings solely for ceremony. Branding should prevent real, plausible mistakes.

---

## 2.5 Secrets

**All secrets MUST be represented by Effect's `Redacted` type within the application.**

Secrets become `Redacted` as soon as they enter the application and remain `Redacted` until the narrow infrastructure operation that genuinely requires the raw value.

Secrets MUST NOT be:

* Logged or interpolated into diagnostic messages
* Exposed through HTTP errors
* Exposed to browser code
* Accidentally serialized

Application service APIs should accept `Redacted` values rather than plain strings.

Unredacting a secret should be rare, local, and immediately adjacent to the operation that requires the raw value.

---

## 2.6 Configuration

**Configuration is acquired and validated when Live services are constructed, never during request processing.**

Configuration errors are Layer-construction errors, not request-time errors.

Each Live Layer acquires and validates all configuration it requires during construction. Once the service exists, its operations must not fail due to missing or invalid configuration.

Conceptual lifecycle:

```text
Worker / composition root
        |
        v
Read configuration
        |
        v
Schema / Config validation
        |
        v
Construct Live Layers
        |
        v
Application ready
        |
        v
Requests
```

Forbidden pattern:

```text
Request
   |
   v
Application service
   |
   v
Config.string("SOME_SETTING")   ← never here
   |
   v
ConfigError
```

No `ConfigError` should be possible from an ordinary request-time service operation.

The environment should be validated with its original names, like this:
```
const AppConfigSchema = Schema.Struct({
 APP_SIGNING_SECRET: Schema.RedactedFromValue(Schema.String)
});
...
  const config = yield* Schema.decodeUnknownEffect(AppConfigSchema)(env).pipe(
        Effect.mapError(
          (schemaError) =>
            new ConfigurationError({
              field: "worker configuration",
              message: `Required Worker configuration is missing or invalid: ${schemaError.message}`,
            }),
        ),
        Effect.map(( { APP_SIGNING_SECRET }) => ({ appSigningSecret : APP_SIGNING_SECRET})));
```
The important thing is that the error message contain the actual name of the missing environment 
variable, even if it desireable to rename it later.

---

## 2.7 HTTP API

**Application-owned HTTP endpoints MUST use Effect's typed HTTP API facilities.**

Specifically: `HttpApi`, `HttpApiGroup`, `HttpApiEndpoint`, and `HttpApiBuilder` from `effect/http-api` (the Effect 4 successor to `@effect/platform`).

Do not introduce:

* tRPC
* A parallel API-schema system
* Hand-written untyped route handlers where HttpApi can reasonably express the endpoint

Do not introduce GraphQL unless directed to..

Effect Schema describes API inputs, outputs, and expected errors.

Intended model:

```text
Effect Schema
      |
      v
HttpApi contract
      |
      v
HttpApiBuilder handler
      |
      v
Injected application services
      |
      v
Typed success / typed errors
```

Generate and expose OpenAPI documentation from the Effect API definition where useful.

---

## 2.8 Database

Choose one of two database options based on application requirements:

### Option A — Neon PostgreSQL (default for data-intensive applications)

Use when the application requires:

* Complex relational queries
* Vector search (pgvector)
* High write volume or large data sets
* Full SQL expressiveness

Components:

* Neon PostgreSQL
* Cloudflare Hyperdrive (always used on the Neon path — routes Worker connections through Hyperdrive)
* `@effect/sql-pg` for database access

### Option B — Cloudflare D1 / SQLite (for lighter applications)

Use when the application has modest data requirements and does not need vector search or complex relational queries.

Components:

* Cloudflare D1
* `effect/sql` with a Cloudflare D1-compatible driver (SQLite dialect)

### Common conventions (both options)

Do not introduce an ORM. Prefer explicit SQL and typed repository services.

**Soft deletes:** Tables representing durable application records MUST include a nullable `deleted_at` column. Queries loading active records MUST exclude soft-deleted rows explicitly with `WHERE deleted_at IS NULL`. Foreign keys preserve historical relationships and MUST NOT use cascading deletes as the normal cleanup mechanism.

**Timestamps:** Use ordinary SQL `timestamp` columns for application timestamps. Do not use `timestamptz`.

---

## 2.9 Cloudflare Services

Use the following Cloudflare services where the application requires them:

* **R2** — object/file storage (PDFs, images, uploads, static assets)
* **Queues** — asynchronous background processing; Queue payloads MUST be defined and decoded with Effect Schema; Queue-consumer dependencies are injected at the consumer request surface
* **Hyperdrive** — required when using Neon PostgreSQL (see §2.8)

None of these are mandatory for every application. Include what the application needs.

---

## 2.10 AI

Use `effect/ai` for AI capabilities where required.

Wrap external AI provider APIs at infrastructure boundaries as injected Effect services. Application and domain code interacts with typed Effect service interfaces, not raw provider clients.

Include AI dependencies only where the application requires them.

---

## 2.11 Testing

* **Vitest** and **`@effect/vitest`** for unit and integration tests
* **Playwright** for browser and end-to-end flows (required when a front-end is present)

Important application logic MUST be testable using replacement Layers rather than live external services. This is a design requirement, not just a testing convenience — it is a consequence of correct dependency injection (§2.2).

---

# 3. Front-End

Applies to LCS applications that include a user-facing UI.

## 3.1 Stack

* **React**
* **Vite**
* **Tailwind CSS**
* **Effect**
* **shadcn/ui**
* **TanStack Router** if the application needs a router
* **Lucide** if the application needs icons
* **`lucas-barake/effect-form`** if the application needs forms

Do not introduce another general-purpose client state framework (Redux, Zustand, etc.).

Do not introduce TanStack Query unless a concrete requirement cannot reasonably be satisfied using Effect and Effect Atom.

---

## 3.2 Client State

**Use Effect Atom (`@effect/atom-react`) for meaningful client-side reactive state.**

Effect Atom is the required state management solution, whenever state management is needed beyond what `useState` can provide.

Do not use Redux, Zustand, Jotai, or another state framework alongside Effect Atom.

---

## 3.3 Forms and Validation

Use `lucas-barake/effect-form` for user-facing forms.

Effect Schema is authoritative for validation. Derive form validation from domain schemas where doing so does not improperly couple distinct concerns.

Do not duplicate the same validation invariant in a separate form-specific library.

---

## 3.4 Testing

* Vitest and `@effect/vitest` for component and unit tests
* Playwright for important browser flows and end-to-end scenarios
* A system with a back-end should have a “dummy” back-end built into the front end, for testing and demo purposes.  If possible, every feature, even things like login, should be runnable without a back-end, even if in some simplified way.  Use Effect dependency injection to switch between real and dummy back-end.
 
---

## 3.5 React Effect Runtime Lifetime

Compose the browser application's shared layers at module scope into an `AppLayer`, using `Layer.mergeAll(...)`, and create one `ManagedRuntime.make(AppLayer)` per application lifetime. Do not construct or provision these layers in components, `useMemo`, or event handlers; renders, route changes, and remounts must not rebuild their resources.

Expose the runtime through a React `RuntimeContext` and `useRuntime()` hook. Only the application composition root imports the singleton. Components execute effects through the injected runtime's `runPromise` or `runFork` methods rather than combining inline `Effect.provide(layer)` with global execution methods.

Keep operation-specific resources scoped to each operation. Completing or cancelling an operation, or unmounting its owning view, must cancel its fibers and release its resources without disposing the shared runtime. Services containing React state callbacks must be supplied to the individual operation rather than captured by an application-lifetime layer. Preserve individual layer definitions unless their lifetime or captured state causes the problem.

The ordinary application provider does not own the runtime's lifetime: React StrictMode and provider remounts must not dispose it. If a runtime belongs to a shorter-lived tenant or embedded application, its owner must call `runtime.dispose()` at actual teardown. Dispose replaced runtimes during development module replacement as well.

Tests needing fresh services or mocks must create a separate `ManagedRuntime` from a `TestLayer` in test setup, inject it through the same React context, and dispose it during teardown. Do not restore per-render layer construction for test isolation. Verify that layers initialize once across remounts, operation-specific resources still finalize, and runtime resources release at teardown. After runtime changes, search for remaining component-level layer construction and run the existing tests and type-checking.

---

# 4. Deployment

## 4.1 Runtime and Tooling

* **Bun** — package management and local tooling
* **Cloudflare Workers** — deployed execution environment
* **TypeScript** with strict type checking throughout

---

## 4.2 Infrastructure as Code

**Alchemy is the infrastructure and deployment definition system.**

Alchemy provisions and configures Cloudflare infrastructure. Do not maintain parallel hand-written deployment systems when Alchemy can express the resource.

Resources that Alchemy should manage include:

* Workers
* R2 buckets
* Cloudflare Queues
* Hyperdrive configurations
* D1 databases
* Secrets and environment bindings

---

## 4.3 Project Structure

LCS applications use a monorepo layout with separable packages for worker, front-end, and shared code. Canonical structure:

```text
/
├── packages/
│   ├── worker/        # Cloudflare Worker — HTTP handlers, queue consumers, webhooks
│   ├── web/           # React front-end (if present)
│   └── shared/        # Shared domain schemas, branded types, utilities
├── scripts/           # any scripts needed to build, deploy, or manage the system (invoked through package.json)
├── alchemy.run.ts     # Alchemy infrastructure definition
├── package.json
└── bun.lockb
```

Shared domain types, Effect Schema definitions, and branded IDs live in `shared` and are imported by both `worker` and `web`. This makes domain boundaries visible and prevents duplication.

Break down code files sensibly.  In web, every component should be in its own file, unless it is completely trivial.

Directories should be a single purpose rather than a single type.  Instead of `services/`, `api/`, `db/` with a file about the users objects in each, there should be a directory called `users/` with files about services, api, and database.

---

# 5. Coding-Agent Constraints

Implementation agents must treat the application specification (this document plus the app-specific spec) as authoritative.

Before modifying the repository, an agent MUST:

1. Read the full specification
2. Inspect the existing repository
3. Understand existing Effect services and Layers
4. Verify current Effect API versions rather than copying outdated examples
5. Run existing tests and type-checking where practical
6. Make the smallest coherent architectural increment
7. Add or update tests
8. Leave the repository runnable and type-safe

Do not silently replace architectural decisions with more familiar libraries or patterns.

Agents MUST NOT "simplify" the application by replacing:

* Effect services with imported singleton clients
* Effect workflows with broad `async`/`await` orchestration
* Effect Schema with Zod or ad-hoc validation
* Branded IDs with interchangeable strings
* `Redacted` secrets with ordinary strings
* Construction-time configuration with request-time `Config` access
* Effect HttpApi with GraphQL, tRPC, or untyped route handlers
* Effect Atom with another state framework
* Alchemy with unrelated deployment machinery
* The chosen database option with an unspecified alternative

If a specified library proves technically incompatible with another required component, stop and document the incompatibility rather than silently redesigning the system.

Because Effect evolves, API names may drift between versions. If an exact API named in this document or the app spec has changed, use its direct successor while preserving the architectural intent, and document the change.

---

# 6. Definition of Done

*This section is completed in each application's individual specification.*

At minimum, every LCS application is complete when:

- [ ] Services are consistently injected through Effect Layers from request-surface composition roots
- [ ] All domain IDs are branded types
- [ ] All meaningful external and persistence boundaries are validated with Effect Schema
- [ ] Secrets are represented with `Redacted`
- [ ] Live services acquire and validate configuration during Layer construction
- [ ] No `ConfigError` is possible during normal request-time service operations
- [ ] Application HTTP endpoints are defined using Effect HttpApi
- [ ] Important application logic can be tested with replacement Layers
- [ ] The application deploys through Alchemy to the intended Cloudflare infrastructure
- [ ] Soft-delete and timestamp conventions are applied to all durable database tables