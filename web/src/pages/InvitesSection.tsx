import { useEffect, useRef, useState, type FormEvent } from "react";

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

const SENT_TEXT = "You sent the invite.";
const REVOKED_TEXT = "You revoked the invite.";
const RESENT_TEXT = "You sent the invite again.";
const CLOSED_TEXT = "This invite is not open any more.";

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

type RowProps = {
  orgId: string;
  invite: Invite;
  onNotice: (text: string | null) => void;
  onRevoked: (id: string) => void;
  onReload: () => void;
};

type Request = () => Promise<{ error?: unknown; response: Response }>;

function InviteRow({ orgId, invite, onNotice, onRevoked, onReload }: RowProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const params = { path: { org_id: orgId, id: invite.id } };

  async function act(
    confirmText: string | null,
    request: Request,
    done: () => void,
  ) {
    if (busy || (confirmText && !window.confirm(confirmText))) {
      return;
    }
    setBusy(true);
    setError(null);
    onNotice(null);
    try {
      const { error, response } = await request();
      if (!mounted.current) {
        return;
      }
      if (response.ok) {
        done();
      } else if (response.status === 404) {
        onNotice(CLOSED_TEXT);
        onReload();
      } else {
        setError(failureErrors(error, response).form ?? FALLBACK_TEXT);
      }
    } catch {
      setError(FALLBACK_TEXT);
    } finally {
      setBusy(false);
    }
  }

  const revoke = () =>
    act(
      `Revoke the invite for ${invite.email}? The person cannot use the link.`,
      () => api.DELETE("/api/v1/orgs/{org_id}/invites/{id}/", { params }),
      () => {
        onRevoked(invite.id);
        onNotice(REVOKED_TEXT);
      },
    );
  const resend = () =>
    act(
      null,
      () => api.POST("/api/v1/orgs/{org_id}/invites/{id}/resend/", { params }),
      () => {
        onNotice(RESENT_TEXT);
        onReload();
      },
    );

  return (
    <tr>
      <td style={{ overflowWrap: "anywhere" }}>{invite.email}</td>
      <td>{ROLE_NAMES[invite.role]}</td>
      <td style={{ overflowWrap: "anywhere" }}>
        {invite.invited_by_email ?? "Unknown"}
      </td>
      <td>{new Date(invite.expires_at).toISOString().slice(0, 10)}</td>
      <td>
        <button
          type="button"
          aria-label={`Revoke ${invite.email}`}
          aria-disabled={busy}
          onClick={revoke}
        >
          Revoke
        </button>
        <button
          type="button"
          aria-label={`Send again ${invite.email}`}
          aria-disabled={busy}
          onClick={resend}
        >
          Send again
        </button>
        {error && <p role="alert">{error}</p>}
      </td>
    </tr>
  );
}

function InviteTable({
  invites,
  ...actions
}: { invites: Invite[] } & Omit<RowProps, "invite">) {
  return (
    <table>
      <caption>Open invites</caption>
      <thead>
        <tr>
          <th scope="col">Email</th>
          <th scope="col">Role</th>
          <th scope="col">Invited by</th>
          <th scope="col">Expires (UTC)</th>
          <th scope="col">Actions</th>
        </tr>
      </thead>
      <tbody>
        {invites.map((invite) => (
          <InviteRow key={invite.id} invite={invite} {...actions} />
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
  const [notice, setNotice] = useState<string | null>(null);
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

  function changeInvites(update: (list: Invite[]) => Invite[]) {
    setLoaded((current) =>
      current?.orgId === orgId && current.invites
        ? { orgId, invites: update(current.invites) }
        : current,
    );
  }

  function addInvite(invite: Invite) {
    changeInvites((list) => [
      ...list.filter((item) => item.email !== invite.email),
      invite,
    ]);
  }

  function reload() {
    readInvites(orgId).then((fresh) => fresh && changeInvites(() => fresh));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) {
      return;
    }
    setBusy(true);
    setErrors(null);
    setNotice(null);
    try {
      const { data, error, response } = await api.POST(
        "/api/v1/orgs/{org_id}/invites/",
        { params: { path: { org_id: orgId } }, body: { email, role } },
      );
      if (data) {
        addInvite(data);
        setEmail("");
        setNotice(SENT_TEXT);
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
        {invites === undefined ? "Loading the invites." : (notice ?? "")}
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
      {invites && invites.length > 0 && (
        <InviteTable
          orgId={orgId}
          invites={invites}
          onNotice={setNotice}
          onRevoked={(id) =>
            changeInvites((list) => list.filter((item) => item.id !== id))
          }
          onReload={reload}
        />
      )}
    </section>
  );
}
