import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";

import { login } from "../api/auth";
import { FALLBACK_TEXT, type FormErrors } from "../api/errors";

const PENDING_TEXT = "Verify your email address first. We sent you a new link.";
const SHOWN_FIELDS = ["email", "password"];

type Failure = { pendingVerification: boolean; errors: FormErrors };

function FieldError({ id, text }: { id: string; text?: string }) {
  return text ? (
    <p id={id} role="alert">
      {text}
    </p>
  ) : null;
}

function formTexts({ pendingVerification, errors }: Failure): string[] {
  if (pendingVerification) {
    return [PENDING_TEXT];
  }
  const hiddenFieldTexts = Object.entries(errors.fields)
    .filter(([name]) => !SHOWN_FIELDS.includes(name))
    .map(([, text]) => text);
  return [errors.form, ...hiddenFieldTexts].filter(
    (text): text is string => text !== null,
  );
}

/** Show the login form. After a good login, go to the home page. */
export default function LoginPage() {
  const navigate = useNavigate();
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const result = await login(
        String(data.get("email")),
        String(data.get("password")),
      );
      if (result.ok) {
        navigate("/", { replace: true });
      } else {
        setFailure(result);
      }
    } catch {
      setFailure({
        pendingVerification: false,
        errors: { form: FALLBACK_TEXT, fields: {} },
      });
    } finally {
      setBusy(false);
    }
  }

  const fields = failure?.errors.fields ?? {};
  return (
    <main>
      <h1>Log in</h1>
      <form onSubmit={handleSubmit}>
        {failure &&
          formTexts(failure).map((text) => (
            <p key={text} role="alert">
              {text}
            </p>
          ))}
        <label>
          Email address
          <input
            name="email"
            type="email"
            autoComplete="username"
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
            autoComplete="current-password"
            required
            aria-describedby={fields.password ? "password-error" : undefined}
          />
        </label>
        <FieldError id="password-error" text={fields.password} />
        <button type="submit" disabled={busy}>
          Log in
        </button>
      </form>
    </main>
  );
}
