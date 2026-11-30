import { CSRF_HEADER_NAME, ensureCsrfToken } from "./client";
import { toFormErrors, type FormErrors } from "./errors";

const BASE_PATH = "/api/auth/browser/v1";

/** Result of a login: success, or the error texts to show. */
export type AuthResult =
  | { ok: true }
  | { ok: false; pendingVerification: boolean; errors: FormErrors };

type ApiAnswer = { status: number; body: unknown };

async function request(
  method: string,
  path: string,
  payload?: unknown,
): Promise<ApiAnswer> {
  const headers = new Headers();
  if (method !== "GET") {
    const token = await ensureCsrfToken();
    if (token !== null) {
      headers.set(CSRF_HEADER_NAME, token);
    }
  }
  if (payload !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  const response = await globalThis.fetch(
    new Request(`${window.location.origin}${BASE_PATH}${path}`, {
      method,
      headers,
      credentials: "same-origin",
      body: payload === undefined ? undefined : JSON.stringify(payload),
    }),
  );
  const body: unknown = await response.json().catch(() => undefined);
  return { status: response.status, body };
}

function readEmail(body: unknown): string | null {
  const user = (body as { data?: { user?: { email?: unknown } } } | null)?.data
    ?.user;
  return typeof user?.email === "string" ? user.email : null;
}

function hasPendingVerification(body: unknown): boolean {
  const flows = (body as { data?: { flows?: unknown } } | null)?.data?.flows;
  return (
    Array.isArray(flows) &&
    flows.some(
      (flow) => flow?.id === "verify_email" && flow?.is_pending === true,
    )
  );
}

/** Return the logged-in user, or null when nobody is logged in. */
export async function getSession(): Promise<{ email: string } | null> {
  const { status, body } = await request("GET", "/auth/session");
  const email = status === 200 ? readEmail(body) : null;
  return email === null ? null : { email };
}

/** Log in with an email address and a password. */
export async function login(
  email: string,
  password: string,
): Promise<AuthResult> {
  const { status, body } = await request("POST", "/auth/login", {
    email,
    password,
  });
  if (status === 200) {
    return { ok: true };
  }
  return {
    ok: false,
    pendingVerification: status === 401 && hasPendingVerification(body),
    errors: toFormErrors(body),
  };
}

/** End the session of the user. */
export async function logout(): Promise<void> {
  await request("DELETE", "/auth/session");
}
