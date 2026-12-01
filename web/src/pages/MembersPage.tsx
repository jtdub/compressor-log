import { useState } from "react";
import { Link, useParams } from "react-router";

import { api } from "../api/client";
import {
  CSRF_FAILED_TEXT,
  FALLBACK_TEXT,
  isCsrfFailure,
  toFormErrors,
} from "../api/errors";
import { useAuth } from "../auth/AuthContext";
import { ROLE_NAMES } from "../orgs/roles";
import { useMembers, type Member } from "../orgs/useMembers";
import { useOrg } from "../orgs/useOrg";

const NOT_FOUND_TEXT = "Organization not found";
const ADMIN_ONLY_TEXT = "This page needs the Admin role.";
const LOADING_TEXT = "Loading the members.";
const NO_NAME_TEXT = "Not set";

function memberName(member: Member): string {
  return `${member.first_name} ${member.last_name}`.trim() || NO_NAME_TEXT;
}

const ASSIGNABLE_ROLES = ["admin", "operator"] as const;

function failureText(error: unknown, response: Response): string {
  if (response.status === 403 && isCsrfFailure(error)) {
    return CSRF_FAILED_TEXT;
  }
  const { form, fields } = toFormErrors(error);
  return form ?? Object.values(fields)[0] ?? FALLBACK_TEXT;
}

type RowProps = {
  orgId: string;
  member: Member;
  isViewer: boolean;
  onChanged: (member: Member) => void;
  onRemoved: (id: string) => void;
};

function MemberRow({
  orgId,
  member,
  isViewer,
  onChanged,
  onRemoved,
}: RowProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const path = { org_id: orgId, id: member.id };

  async function run(action: () => Promise<void>) {
    if (busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch {
      setError(FALLBACK_TEXT);
    } finally {
      setBusy(false);
    }
  }

  const changeRole = (role: Member["role"]) =>
    run(async () => {
      const { data, error, response } = await api.PATCH(
        "/api/v1/orgs/{org_id}/members/{id}/",
        { params: { path }, body: { role } },
      );
      if (data) {
        onChanged(data);
      } else {
        setError(failureText(error, response));
      }
    });

  const remove = () => {
    if (
      busy ||
      !window.confirm(
        `Remove ${member.email} from this organization? This member loses access.`,
      )
    ) {
      return;
    }
    return run(async () => {
      const { error, response } = await api.DELETE(
        "/api/v1/orgs/{org_id}/members/{id}/",
        { params: { path } },
      );
      if (response.ok || response.status === 404) {
        onRemoved(member.id);
      } else {
        setError(failureText(error, response));
      }
    });
  };

  return (
    <tr>
      <td>{memberName(member)}</td>
      <td>{member.email}</td>
      <td>{ROLE_NAMES[member.role]}</td>
      <td>
        {member.role !== "owner" && !isViewer && (
          <>
            <select
              aria-label={`Role of ${member.email}`}
              value={member.role}
              aria-disabled={busy}
              onChange={(event) =>
                changeRole(event.target.value as Member["role"])
              }
            >
              {ASSIGNABLE_ROLES.map((role) => (
                <option key={role} value={role}>
                  {ROLE_NAMES[role]}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label={`Remove ${member.email}`}
              aria-disabled={busy}
              onClick={remove}
            >
              Remove
            </button>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </td>
    </tr>
  );
}

function MemberTable({
  orgId,
  initial,
  viewerEmail,
}: {
  orgId: string;
  initial: Member[];
  viewerEmail: string;
}) {
  const [members, setMembers] = useState(initial);
  return (
    <table>
      <caption>Members</caption>
      <thead>
        <tr>
          <th scope="col">Name</th>
          <th scope="col">Email</th>
          <th scope="col">Role</th>
          <th scope="col">Actions</th>
        </tr>
      </thead>
      <tbody>
        {members.map((member) => (
          <MemberRow
            key={member.id}
            orgId={orgId}
            member={member}
            isViewer={member.email.toLowerCase() === viewerEmail}
            onChanged={(changed) =>
              setMembers((list) =>
                list.map((item) => (item.id === changed.id ? changed : item)),
              )
            }
            onRemoved={(id) =>
              setMembers((list) => list.filter((item) => item.id !== id))
            }
          />
        ))}
      </tbody>
    </table>
  );
}

function Members({ orgId }: { orgId: string }) {
  const org = useOrg(orgId);
  const { state: auth } = useAuth();
  const viewerEmail = auth.status === "user" ? auth.email.toLowerCase() : "";
  const canRead = org.status === "ready" && org.org.role !== "operator";
  const members = useMembers(orgId, canRead);
  const isLoading =
    org.status === "loading" || (canRead && members.status === "loading");
  return (
    <main>
      <h1>Members</h1>
      <p>
        <Link to={`/orgs/${orgId}/settings`}>Organization settings</Link>
      </p>
      <p role="status">{isLoading ? LOADING_TEXT : ""}</p>
      {org.status === "not found" && <p role="alert">{NOT_FOUND_TEXT}</p>}
      {org.status === "error" && <p role="alert">{FALLBACK_TEXT}</p>}
      {org.status === "ready" && !canRead && <p>{ADMIN_ONLY_TEXT}</p>}
      {canRead && members.status === "error" && (
        <p role="alert">{FALLBACK_TEXT}</p>
      )}
      {canRead && members.status === "ready" && (
        <MemberTable
          orgId={orgId}
          initial={members.members}
          viewerEmail={viewerEmail}
        />
      )}
    </main>
  );
}

/** Show the members of the organization in the URL with their roles. An owner or an admin changes a role and removes a member. An Operator sees a text that the page needs the Admin role. */
export default function MembersPage() {
  const { orgId = "" } = useParams();
  return <Members orgId={orgId} />;
}
