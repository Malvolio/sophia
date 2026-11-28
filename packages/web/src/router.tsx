import type { InterviewModeName } from "@shared/interview";
import { ParticipantError } from "./auth/ParticipantError";
import { LogoutButton } from "./auth/LogoutButton";
import type { AppRuntime } from "./runtime/RuntimeContext";
import { routeAuthorization, safeReturnTo } from "./auth/guard";
import { SignIn } from "./auth/SignIn";
import { createRootRouteWithContext, createRoute, createRouter, Outlet } from "@tanstack/react-router";
import { Home } from "./Home";
import { App } from "./consultation/App";

const root = createRootRouteWithContext<{ runtime: AppRuntime }>()({ component: Outlet, notFoundComponent: () => <main className="p-10"><h1>Page not found</h1></main> });
const home = createRoute({ getParentRoute: () => root, path: "/", component: Home });
const beforeLoad = (mode: InterviewModeName) => ({ location, context, abortController }: { location: { href: string }; context: { runtime: AppRuntime }; abortController: AbortController }) =>
  context.runtime.runPromise(routeAuthorization(mode, location.href), { signal: abortController.signal });
const signIn = createRoute({ getParentRoute: () => root, path: "/sign-in", validateSearch: (search: Record<string, unknown>) => ({ returnTo: safeReturnTo(search.returnTo), error: typeof search.error === "string" ? search.error : undefined }), component: SignIn });
const match = createRoute({ getParentRoute: () => root, path: "/match", beforeLoad: beforeLoad("match"), errorComponent: ParticipantError, component: () => <><LogoutButton /><App key="match" mode="match" /></> });
const pitch = createRoute({ getParentRoute: () => root, path: "/pitch", beforeLoad: beforeLoad("pitch"), errorComponent: ParticipantError, component: () => <><LogoutButton /><App key="pitch" mode="pitch" /></> });
const sophia = createRoute({ getParentRoute: () => root, path: "/sophia", beforeLoad: beforeLoad("sophia"), errorComponent: ParticipantError, component: () => <><LogoutButton /><App key="sophia" mode="sophia" /></> });
export const makeRouter = (runtime: AppRuntime) => createRouter({ context: { runtime }, routeTree: root.addChildren([home, match, pitch, sophia, signIn]) });
declare module "@tanstack/react-router" { interface Register { router: ReturnType<typeof makeRouter> } }
