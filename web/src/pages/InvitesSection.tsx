import { useEffect, useState, type FormEvent } from "react";

import { api } from "../api/client";
import {
  CSRF_FAILED_TEXT,
  FALLBACK_TEXT,
  isCsrfFailure,
  toFormErrors,
  type FormErrors,
} from "../api/errors";
import type { components } from "../api/schema";
import { ROLE_NAMES } from "../orgs/roles";
import { FieldError, formErrorTexts } from "./FormErrors";

type Invite = components["schemas"]["Invite"];

type Loaded = { orgId: string; invites: Invite[] | null };

function readInvites(orgId: string): Promise<Invite[] | null> {
  return api
    .GET("/api/v1/orgs/{org_id}/invites/", {
      params: { path: { org_id: orgId } },
    })
    .then(
      ({ data }) => data ?? null,
      () => null,
    );
}

function failureErrors(error: unknown, response: Response): FormErrors {
  if (response.status === 403 && isCsrfFailure(error)) {
    return { form: CSRF_FAILED_TEXT, fields: {} };
  }
  if (response.status === 429) {
    return { form: "You sent too many invites. Try again later.", fields: {} };
  }
  return toFormErrors(error);
}

function InviteTable({ invites }: { invites: Invite[] }) {
  return (
    <table>
      <caption>Open invites</caption>
      <thead>
        <tr>
          <th scope="col">Email</th>
          <th scope="col">Role</th>
          <th scope="col">Invited by</th>
          <th scope="col">Expires (UTC)</th>
        </tr>
      </thead>
      <tbody>
        {invites.map((invite) => (
          <tr key={invite.id}>
            <td style={{ overflowWrap: "anywhere" }}>{invite.email}</td>
            <td>{ROLE_NAMES[invite.role]}</td>
            <td>{invite.invited_by_email ?? "Unknown"}</td>
            <td>{new Date(invite.expires_at).toISOString().slice(0, 10)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Show the open invites of the organization and a form that sends an invite. */
export default function InvitesSection({ orgId }: { orgId: string }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Invite["role"]>("operator");
  const [errors, setErrors] = useState<FormErrors | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    readInvites(orgId).then((invites) => {
      if (active) {
        setLoaded({ orgId, invites });
      }
    });
    return () => {
      active = false;
    };
  }, [orgId]);

  const invites = loaded?.orgId === orgId ? loaded.invites : undefined;

  function addInvite(invite: Invite) {
    setLoaded((current) =>
      current?.orgId === orgId && current.invites
        ? {
            orgId,
            invites: [
              ...current.invites.filter((item) => item.email !== invite.email),
              invite,
            ],
          }
        : current,
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) {
      return;
    }
    setBusy(true);
    setErrors(null);
    setSent(false);
    try {
      const { data, error, response } = await api.POST(
        "/api/v1/orgs/{org_id}/invites/",
        { params: { path: { org_id: orgId } }, body: { email, role } },
      );
      if (data) {
        addInvite(data);
        setEmail("");
        setSent(true);
      } else {
        setErrors(failureErrors(error, response));
      }
    } catch {
      setErrors({ form: FALLBACK_TEXT, fields: {} });
    } finally {
      setBusy(false);
    }
  }

  const fields = errors?.fields ?? {};
  return (
    <section aria-labelledby="invites-heading">
      <h2 id="invites-heading">Invites</h2>
      <p role="status">
        {invites === undefined
          ? "Loading the invites."
          : sent
            ? "You sent the invite."
            : ""}
      </p>
      <form onSubmit={handleSubmit}>
        {errors &&
          formErrorTexts(errors, ["email", "role"]).map((text) => (
            <p key={text} role="alert">
              {text}
            </p>
          ))}
        <label>
          Email address
          <input
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            aria-describedby={fields.email ? "invite-email-error" : undefined}
          />
        </label>
        <FieldError id="invite-email-error" text={fields.email} />
        <label>
          Role
          <select
            value={role}
            onChange={(event) => setRole(event.target.value as Invite["role"])}
            aria-describedby={fields.role ? "invite-role-error" : undefined}
          >
            {(["admin", "operator"] as const).map((name) => (
              <option key={name} value={name}>
                {ROLE_NAMES[name]}
              </option>
            ))}
          </select>
        </label>
        <FieldError id="invite-role-error" text={fields.role} />
        <button type="submit" aria-disabled={busy}>
          Send invite
        </button>
      </form>
      {invites === null && <p role="alert">{FALLBACK_TEXT}</p>}
      {invites?.length === 0 && <p>No invites are open.</p>}
      {invites && invites.length > 0 && <InviteTable invites={invites} />}
    </section>
  );
}
