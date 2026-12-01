import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { api } from "../api/client";
import {
  CSRF_FAILED_TEXT,
  FALLBACK_TEXT,
  isCsrfFailure,
  toFormErrors,
  type FormErrors,
} from "../api/errors";
import { useOrg, type Org } from "../orgs/useOrg";
import { FieldError, formErrorTexts } from "./FormErrors";

const NOT_FOUND_TEXT = "Organization not found";
const EMPTY_LOCATION_TEXT = "Not set";
const UNIT_SYSTEM_NAMES: Record<Org["unit_system"], string> = {
  metric: "Metric",
  imperial: "Imperial",
};

const SAVED_TEXT = "The settings are saved.";
const CONFIRM_TEXT =
  "Deactivate this organization? Its members cannot open it after this.";
const FIELDS = [
  { key: "name", label: "Name", required: true },
  { key: "currency", label: "Currency", required: true },
  { key: "unit_system", label: "Unit system", required: true },
  { key: "timezone", label: "Time zone", required: true },
  { key: "default_location", label: "Default location", required: false },
] as const;
const FIELD_KEYS = FIELDS.map((field) => field.key);

type Values = Pick<Org, (typeof FIELDS)[number]["key"]>;
type Busy = "saving" | "deactivating" | null;

function pickValues(org: Org): Values {
  return {
    name: org.name,
    currency: org.currency,
    unit_system: org.unit_system,
    timezone: org.timezone,
    default_location: org.default_location ?? "",
  };
}

function changedValues(saved: Values, current: Values): Partial<Values> {
  return Object.fromEntries(
    FIELD_KEYS.filter((key) => saved[key] !== current[key]).map((key) => [
      key,
      current[key],
    ]),
  );
}

function OrgValues({ org }: { org: Org }) {
  return (
    <dl>
      <dt>Name</dt>
      <dd>{org.name}</dd>
      <dt>Currency</dt>
      <dd>{org.currency}</dd>
      <dt>Unit system</dt>
      <dd>{UNIT_SYSTEM_NAMES[org.unit_system]}</dd>
      <dt>Time zone</dt>
      <dd>{org.timezone}</dd>
      <dt>Default location</dt>
      <dd>{org.default_location || EMPTY_LOCATION_TEXT}</dd>
    </dl>
  );
}

function OrgForm({
  org,
  onSaved,
  onSaveStart,
}: {
  org: Org;
  onSaved: () => void;
  onSaveStart: () => void;
}) {
  const navigate = useNavigate();
  const [saved, setSaved] = useState(() => pickValues(org));
  const [values, setValues] = useState(saved);
  const [errors, setErrors] = useState<FormErrors | null>(null);
  const [deactivateError, setDeactivateError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);

  function change(key: keyof Values, value: string) {
    setValues({ ...values, [key]: value });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("saving");
    setErrors(null);
    onSaveStart();
    try {
      const { data, error, response } = await api.PATCH(
        "/api/v1/orgs/{org_id}/",
        {
          params: { path: { org_id: org.id } },
          body: changedValues(saved, values),
        },
      );
      if (data) {
        const answer = pickValues(data);
        setSaved(answer);
        setValues(answer);
        onSaved();
      } else if (response.status === 403 && isCsrfFailure(error)) {
        setErrors({ form: CSRF_FAILED_TEXT, fields: {} });
      } else {
        setErrors(toFormErrors(error));
      }
    } catch {
      setErrors({ form: FALLBACK_TEXT, fields: {} });
    } finally {
      setBusy(null);
    }
  }

  async function handleDeactivate() {
    if (!window.confirm(CONFIRM_TEXT)) {
      return;
    }
    setBusy("deactivating");
    setDeactivateError(null);
    try {
      const { error, response } = await api.DELETE("/api/v1/orgs/{org_id}/", {
        params: { path: { org_id: org.id } },
      });
      if (response.ok) {
        navigate("/", { replace: true });
        return;
      }
      const isCsrf = response.status === 403 && isCsrfFailure(error);
      setDeactivateError(isCsrf ? CSRF_FAILED_TEXT : FALLBACK_TEXT);
    } catch {
      setDeactivateError(FALLBACK_TEXT);
    }
    setBusy(null);
  }

  const fields = errors?.fields ?? {};
  const describedBy = (key: keyof Values) =>
    fields[key] ? `${key}-error` : undefined;
  return (
    <>
      <form onSubmit={handleSubmit}>
        {errors &&
          formErrorTexts(errors, FIELD_KEYS).map((text) => (
            <p key={text} role="alert">
              {text}
            </p>
          ))}
        {FIELDS.map(({ key, label, required }) => (
          <div key={key}>
            <label>
              {label}
              {key === "unit_system" ? (
                <select
                  value={values[key]}
                  onChange={(event) => change(key, event.target.value)}
                  aria-describedby={describedBy(key)}
                >
                  {Object.entries(UNIT_SYSTEM_NAMES).map(([value, name]) => (
                    <option key={value} value={value}>
                      {name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  autoComplete="off"
                  required={required}
                  value={values[key]}
                  onChange={(event) => change(key, event.target.value)}
                  aria-describedby={describedBy(key)}
                />
              )}
            </label>
            <FieldError id={`${key}-error`} text={fields[key]} />
          </div>
        ))}
        <button type="submit" disabled={busy !== null}>
          Save
        </button>
      </form>
      {deactivateError && <p role="alert">{deactivateError}</p>}
      <button type="button" disabled={busy !== null} onClick={handleDeactivate}>
        Deactivate this organization
      </button>
    </>
  );
}

function OrgSettings({ orgId }: { orgId: string }) {
  const org = useOrg(orgId);
  const [saved, setSaved] = useState<{ orgId: string; text: string } | null>(
    null,
  );
  if (saved && saved.orgId !== orgId) {
    setSaved(null);
  }
  const savedText = saved?.text ?? "";
  const statusText =
    org.status === "loading" ? "Loading the organization." : savedText;
  return (
    <main>
      <h1>Organization settings</h1>
      <p>
        <Link to="/">Your organizations</Link>
      </p>
      {org.status === "ready" && org.org.role !== "operator" && (
        <p>
          <Link to={`/orgs/${orgId}/members`}>Members</Link>
        </p>
      )}
      <p role="status">{statusText}</p>
      {org.status === "not found" && <p role="alert">{NOT_FOUND_TEXT}</p>}
      {org.status === "error" && <p role="alert">{FALLBACK_TEXT}</p>}
      {org.status === "ready" &&
        (org.org.role === "owner" ? (
          <OrgForm
            org={org.org}
            onSaveStart={() => setSaved(null)}
            onSaved={() => setSaved({ orgId, text: SAVED_TEXT })}
          />
        ) : (
          <OrgValues org={org.org} />
        ))}
    </main>
  );
}

/** Show the settings of the organization in the URL. The owner changes them and deactivates the organization. */
export default function OrgSettingsPage() {
  const { orgId = "" } = useParams();
  return <OrgSettings orgId={orgId} />;
}
