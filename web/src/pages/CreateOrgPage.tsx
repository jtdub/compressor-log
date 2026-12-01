import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";

import { api } from "../api/client";
import {
  CSRF_FAILED_TEXT,
  FALLBACK_TEXT,
  toFormErrors,
  type FormErrors,
} from "../api/errors";
import { FieldError, formErrorTexts } from "./FormErrors";

const SHOWN_FIELDS = ["name"];
const LIMIT_TEXT =
  "You tried to create too many organizations today. Try again tomorrow.";

type CreateResult = { id: string } | { errors: FormErrors };

function isCsrfFailure(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return true;
  }
  const { detail } = error as { detail?: unknown };
  return typeof detail === "string" && detail.startsWith("CSRF Failed");
}

async function createOrg(name: string): Promise<CreateResult> {
  const { data, error, response } = await api.POST("/api/v1/orgs/", {
    body: { name },
  });
  if (data) {
    return { id: data.id };
  }
  if (response.status === 403 && isCsrfFailure(error)) {
    return { errors: { form: CSRF_FAILED_TEXT, fields: {} } };
  }
  if (response.status === 429) {
    return { errors: { form: LIMIT_TEXT, fields: {} } };
  }
  return { errors: toFormErrors(error) };
}

/** Show the form that creates an organization. After it, go to the settings page of the new organization. */
export default function CreateOrgPage() {
  const navigate = useNavigate();
  const [errors, setErrors] = useState<FormErrors | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const result = await createOrg(String(data.get("name")));
      if ("id" in result) {
        navigate(`/orgs/${result.id}/settings`);
      } else {
        setErrors(result.errors);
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
      <h1>Create an organization</h1>
      <form onSubmit={handleSubmit}>
        {errors &&
          formErrorTexts(errors, SHOWN_FIELDS).map((text) => (
            <p key={text} role="alert">
              {text}
            </p>
          ))}
        <label>
          Name
          <input
            name="name"
            type="text"
            autoComplete="organization"
            required
            aria-describedby={fields.name ? "name-error" : undefined}
          />
        </label>
        <FieldError id="name-error" text={fields.name} />
        <button type="submit" disabled={busy}>
          Create organization
        </button>
      </form>
      <Link to="/">Back to the home page</Link>
    </main>
  );
}
