import { vi } from "vitest";

/** Build a JSON response with the given body and status. */
export function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Replace the global fetch with a stub that calls the implementation. */
export function stubFetch(
  implementation: (request: Request) => Promise<Response>,
) {
  const stub = vi.fn(implementation);
  vi.stubGlobal("fetch", stub);
  return stub;
}

/** Set the csrftoken cookie, or delete it when the value is null. */
export function setCsrfCookie(value: string | null) {
  document.cookie = `csrftoken=${value ?? "; max-age=0"}; path=/`;
}

type Handler = (request: Request) => Response | Promise<Response>;

/** Stub fetch with one handler for each "METHOD /path" key. Any other request fails the test. */
export function stubRoutes(routes: Record<string, Handler>) {
  return stubFetch(async (request) => {
    const key = `${request.method} ${new URL(request.url).pathname}`;
    const handler = routes[key];
    if (handler === undefined) {
      throw new Error(`Unexpected request: ${key}`);
    }
    return handler(request);
  });
}

const AUTH_PATH = "/api/auth/browser/v1/auth";

export const ROUTES = {
  session: `GET ${AUTH_PATH}/session`,
  logout: `DELETE ${AUTH_PATH}/session`,
  login: `POST ${AUTH_PATH}/login`,
  signup: `POST ${AUTH_PATH}/signup`,
  verifyEmail: `POST ${AUTH_PATH}/email/verify`,
  passwordRequest: `POST ${AUTH_PATH}/password/request`,
  passwordReset: `POST ${AUTH_PATH}/password/reset`,
  inviteLookup: "POST /api/v1/invites/lookup/",
  inviteAccept: "POST /api/v1/invites/accept/",
  config: "GET /api/v1/config/",
  health: "GET /api/v1/health/",
  orgs: "GET /api/v1/orgs/",
  orgCreate: "POST /api/v1/orgs/",
};

/** Answer of the session endpoint for a logged-in user. */
export function userSession(email: string): Response {
  return jsonResponse({ data: { user: { email } } }, 200);
}

/** Answer of the session endpoint when nobody is logged in. */
export function noSession(): Response {
  return jsonResponse({ data: { flows: [{ id: "login" }] } }, 401);
}
