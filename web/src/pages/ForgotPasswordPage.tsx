import { useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router";

import { requestPasswordReset } from "../api/auth";
import { FALLBACK_TEXT, type FormErrors } from "../api/errors";
import { useAuth } from "../auth/AuthContext";
import { FieldError, formErrorTexts } from "./FormErrors";

const SHOWN_FIELDS = ["email"];
const CONFIRMATION_TEXT =
  "If an account uses this address, we sent an email with a link to reset your password.";

/** Show the form that asks for a password reset email. Show one text after the request, for any address. */
export default function ForgotPasswordPage() {
  const { state } = useAuth();
  const [sent, setSent] = useState(false);
  const [errors, setErrors] = useState<FormErrors | null>(null);
  const [busy, setBusy] = useState(false);

  if (state.status === "user") {
    return <Navigate to="/" replace />;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const result = await requestPasswordReset(String(data.get("email")));
      setSent(result.ok);
      setErrors(result.ok ? null : result.errors);
    } catch {
      setErrors({ form: FALLBACK_TEXT, fields: {} });
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <main>
        <h1>Forgot password</h1>
        <p role="status">{CONFIRMATION_TEXT}</p>
        <Link to="/login">Log in</Link>
      </main>
    );
  }

  const fields = errors?.fields ?? {};
  return (
    <main>
      <h1>Forgot password</h1>
      <form onSubmit={handleSubmit}>
        {errors &&
          formErrorTexts(errors, SHOWN_FIELDS).map((text) => (
            <p key={text} role="alert">
              {text}
            </p>
          ))}
        <label>
          Email address
          <input
            name="email"
            type="email"
            autoComplete="email"
            required
            aria-describedby={fields.email ? "email-error" : undefined}
          />
        </label>
        <FieldError id="email-error" text={fields.email} />
        <button type="submit" disabled={busy}>
          Send reset link
        </button>
      </form>
      <Link to="/login">Log in</Link>
    </main>
  );
}
