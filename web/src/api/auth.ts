import { withCsrfToken } from "./client";
import { toFormErrors, type FormErrors } from "./errors";

const BASE_PATH = "/api/auth/browser/v1";
const CSRF_FAILED_TEXT = "Your session expired. Reload the page and try again.";

/** Result of a login: success, or the error texts to show. */
export type AuthResult =
  | { ok: true }
  | { ok: false; pendingVerification: boolean; errors: FormErrors };

/** Result of a sign-up: success, or the error texts to show. */
export type SignupResult =
  { ok: true } | { ok: false; closed: boolean; errors: FormErrors };

/** Result of an email verification: success, or the error texts to show. */
export type VerifyResult = { ok: true } | { ok: false; errors: FormErrors };

/** Result of a password reset request: success, or the error texts to show. */
export type ResetRequestResult =
  { ok: true } | { ok: false; errors: FormErrors };

type SessionBody = {
  status?: number;
  data?: {
    user?: { email?: unknown };
    flows?: { id?: string; is_pending?: boolean }[];
  };
};

type ApiAnswer = { status: number; body: SessionBody };

async function request(
  method: string,
  path: string,
  payload?: unknown,
): Promise<ApiAnswer> {
  const response = await globalThis.fetch(
    await withCsrfToken(
      new Request(`${window.location.origin}${BASE_PATH}${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload),
      }),
    ),
  );
  const body: SessionBody = (await response.json().catch(() => null)) ?? {};
  return { status: response.status, body };
}

function hasPendingVerification(body: SessionBody): boolean {
  const flows = body.data?.flows ?? [];
  return flows.some((flow) => flow.id === "verify_email" && flow.is_pending);
}

/** Return the logged-in user, or null when nobody is logged in. */
export async function getSession(): Promise<{ email: string } | null> {
  const { status, body } = await request("GET", "/auth/session");
  const email = status === 200 ? body.data?.user?.email : null;
  return typeof email === "string" ? { email } : null;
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
    errors:
      status === 403
        ? { form: CSRF_FAILED_TEXT, fields: {} }
        : toFormErrors(body),
  };
}

/** Sign up with an email address and a password. */
export async function signup(
  email: string,
  password: string,
): Promise<SignupResult> {
  const { status, body } = await request("POST", "/auth/signup", {
    email,
    password,
  });
  if (status === 401 && hasPendingVerification(body)) {
    return { ok: true };
  }
  const closed = status === 403 && body.status === 403;
  return {
    ok: false,
    closed,
    errors:
      status === 403
        ? { form: CSRF_FAILED_TEXT, fields: {} }
        : toFormErrors(body),
  };
}

/** Verify an email address with the key of the verification link. */
export async function verifyEmail(key: string): Promise<VerifyResult> {
  const { status, body } = await request("POST", "/auth/email/verify", {
    key,
  });
  if (status === 200 || status === 401) {
    return { ok: true };
  }
  return {
    ok: false,
    errors:
      status === 403
        ? { form: CSRF_FAILED_TEXT, fields: {} }
        : toFormErrors(body),
  };
}

/** Ask for a password reset email. The answer is the same for a known and an unknown address. */
export async function requestPasswordReset(
  email: string,
): Promise<ResetRequestResult> {
  const { status, body } = await request("POST", "/auth/password/request", {
    email,
  });
  if (status === 200) {
    return { ok: true };
  }
  return {
    ok: false,
    errors:
      status === 403
        ? { form: CSRF_FAILED_TEXT, fields: {} }
        : toFormErrors(body),
  };
}

/** Set a new password with the key of the reset link. */
export async function resetPassword(
  key: string,
  password: string,
): Promise<ResetRequestResult> {
  const { status, body } = await request("POST", "/auth/password/reset", {
    key,
    password,
  });
  if (status === 200 || status === 401) {
    return { ok: true };
  }
  return {
    ok: false,
    errors:
      status === 403
        ? { form: CSRF_FAILED_TEXT, fields: {} }
        : toFormErrors(body),
  };
}

/** End the session of the user. Throw when the API does not confirm it. */
export async function logout(): Promise<void> {
  const { status } = await request("DELETE", "/auth/session");
  if (status !== 401) {
    throw new Error(`Log out failed with status ${status}.`);
  }
}
