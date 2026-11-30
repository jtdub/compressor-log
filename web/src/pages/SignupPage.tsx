import { useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router";

import { useSaasMode } from "../api/config";
import { signup } from "../api/auth";
import { FALLBACK_TEXT, type FormErrors } from "../api/errors";
import { useAuth } from "../auth/AuthContext";
import { FieldError, formErrorTexts } from "./FormErrors";

const SHOWN_FIELDS = ["email", "password"];

type Outcome = "form" | "closed" | "sent";

/** Show the sign-up form when the hosted service is on. After sign-up, ask the user to check email. */
export default function SignupPage() {
  const { state } = useAuth();
  const saasMode = useSaasMode();
  const [outcome, setOutcome] = useState<Outcome>("form");
  const [errors, setErrors] = useState<FormErrors | null>(null);
  const [busy, setBusy] = useState(false);

  if (state.status === "user") {
    return <Navigate to="/" replace />;
  }
  if (saasMode === null) {
    return null;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const result = await signup(
        String(data.get("email")),
        String(data.get("password")),
      );
      if (result.ok) {
        setOutcome("sent");
      } else if (result.closed) {
        setOutcome("closed");
      } else {
        setErrors(result.errors);
      }
    } catch {
      setErrors({ form: FALLBACK_TEXT, fields: {} });
    } finally {
      setBusy(false);
    }
  }

  if (!saasMode || outcome === "closed") {
    return (
      <main>
        <h1>Sign up</h1>
        <p>Sign-up is closed</p>
        <Link to="/login">Log in</Link>
      </main>
    );
  }
  if (outcome === "sent") {
    return (
      <main>
        <h1>Sign up</h1>
        <p>Check your email</p>
        <p>
          We sent you an email with a link. Select the link to verify your
          address.
        </p>
      </main>
    );
  }

  const fields = errors?.fields ?? {};
  return (
    <main>
      <h1>Sign up</h1>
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
        <label>
          Password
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
          Sign up
        </button>
      </form>
    </main>
  );
}
