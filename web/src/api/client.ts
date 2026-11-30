import createClient, { type Middleware } from "openapi-fetch";

import type { paths } from "./schema";

const CSRF_COOKIE_NAME = "csrftoken";
const CSRF_HEADER_NAME = "X-CSRFToken";
const CONFIG_PATH = "/api/auth/browser/v1/config";
const SAFE_METHODS = new Set(["GET", "HEAD"]);

/** Typed client for the compressor-log API. */
export const api = createClient<paths>({
  baseUrl: window.location.origin,
  fetch: (request) => globalThis.fetch(request),
});

function readCsrfCookie(): string | null {
  const prefix = `${CSRF_COOKIE_NAME}=`;
  const entry = document.cookie
    .split("; ")
    .find((item) => item.startsWith(prefix));
  return entry ? decodeURIComponent(entry.slice(prefix.length)) : null;
}

/** Return the CSRF token of the cookie. Call GET config first if the cookie is missing. */
export async function ensureCsrfToken(): Promise<string | null> {
  const token = readCsrfCookie();
  if (token !== null) {
    return token;
  }
  await globalThis.fetch(
    new Request(`${window.location.origin}${CONFIG_PATH}`, {
      credentials: "same-origin",
    }),
  );
  return readCsrfCookie();
}

/** Add the X-CSRFToken header to a request that is not a GET or a HEAD. */
export async function withCsrfToken(request: Request): Promise<Request> {
  const token = SAFE_METHODS.has(request.method)
    ? null
    : await ensureCsrfToken();
  if (token !== null) {
    request.headers.set(CSRF_HEADER_NAME, token);
  }
  return request;
}

/** Add the X-CSRFToken header to each request of the api client. */
export const csrfMiddleware: Middleware = {
  onRequest: ({ request }) => withCsrfToken(request),
};

api.use(csrfMiddleware);
