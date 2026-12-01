import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";

import { resetPassword } from "../api/auth";
import { FALLBACK_TEXT, type FormErrors } from "../api/errors";
import { useAuth } from "../auth/AuthContext";
import { FieldError, formErrorTexts } from "./FormErrors";

const SHOWN_FIELDS = ["password"];
const SUCCESS_TEXT = "Your password is set. Log in with your new password.";

/** Show the form that sets a new password with the key of the reset link. */
export default function ResetPasswordPage() {
  const { key = "" } = useParams();
  const [done, setDone] = useState(false);
  const [errors, setErrors] = useState<FormErrors | null>(null);
  const [busy, setBusy] = useState(false);
  const { refresh } = useAuth();
  const heading = useRef<HTMLHeadingElement>(null);
  const keyRejected = errors?.fields.key !== undefined;
  const formGone = done || keyRejected;

  useEffect(() => {
    if (formGone) {
      heading.current?.focus();
    }
  }, [formGone]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const result = await resetPassword(key, String(data.get("password")));
      setDone(result.ok);
      setErrors(result.ok ? null : result.errors);
      if (result.ok) {
        await refresh().catch(() => undefined);
      }
    } catch {
      setErrors({ form: FALLBACK_TEXT, fields: {} });
    } finally {
      setBusy(false);
    }
  }

  const fields = errors?.fields ?? {};
  return (
    <main>
      <h1 ref={heading} tabIndex={-1}>
        Set a new password
      </h1>
      <p role="status">{done ? SUCCESS_TEXT : ""}</p>
      {errors &&
        formErrorTexts(errors, SHOWN_FIELDS).map((text) => (
          <p key={text} role="alert">
            {text}
          </p>
        ))}
      {!formGone && (
        <form onSubmit={handleSubmit}>
          <label>
            New password
            <input
              name="password"
              type="password"
              autoComplete="new-password"
              required
              aria-describedby={fields.password ? "password-error" : undefined}
            />
          </label>
          <FieldError id="password-error" text={fields.password} />
          <button type="submit" disabled={busy}>
            Set new password
          </button>
        </form>
      )}
      {keyRejected && (
        <Link to="/forgot-password" replace>
          Ask for a new link
        </Link>
      )}
      {done && (
        <Link to="/login" replace>
          Log in
        </Link>
      )}
    </main>
  );
}
