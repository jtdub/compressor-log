import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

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
import InvitesSection from "./InvitesSection";

const NOT_FOUND_TEXT = "Organization not found";
const ADMIN_ONLY_TEXT = "This page needs the Admin role.";
const LOADING_TEXT = "Loading the members.";
const NO_NAME_TEXT = "Not set";
const LEAVE_LABEL = "Leave this organization";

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

function useBusyRunner() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  return { busy, error, setError, run };
}

type RowProps = {
  orgId: string;
  member: Member;
  isViewer: boolean;
  isOwnerViewer: boolean;
  onTransferred: () => void;
  onChanged: (member: Member) => void;
  onRemoved: (id: string) => void;
};

function MemberRow({
  orgId,
  member,
  isViewer,
  isOwnerViewer,
  onTransferred,
  onChanged,
  onRemoved,
}: RowProps) {
  const { busy, error, setError, run } = useBusyRunner();
  const path = { org_id: orgId, id: member.id };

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

  const makeOwner = () => {
    if (
      busy ||
      !window.confirm(
        `Make ${member.email} the owner of this organization? You become an Admin.`,
      )
    ) {
      return;
    }
    return run(async () => {
      const { error, response } = await api.POST(
        "/api/v1/orgs/{org_id}/transfer-ownership/",
        { params: { path: { org_id: orgId } }, body: { member_id: member.id } },
      );
      if (response.ok) {
        onTransferred();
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
            {isOwnerViewer && (
              <button
                type="button"
                aria-label={`Make owner ${member.email}`}
                aria-disabled={busy}
                onClick={makeOwner}
              >
                Make owner
              </button>
            )}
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
  isOwnerViewer,
  onTransferred,
}: {
  orgId: string;
  initial: Member[];
  viewerEmail: string;
  isOwnerViewer: boolean;
  onTransferred: () => void;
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
            isOwnerViewer={isOwnerViewer}
            onTransferred={onTransferred}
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

function LeaveButton({ orgId, orgName }: { orgId: string; orgName: string }) {
  const navigate = useNavigate();
  const { busy, error, setError, run } = useBusyRunner();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const leave = () => {
    if (
      busy ||
      !window.confirm(`Leave ${orgName}? You lose access to this organization.`)
    ) {
      return;
    }
    return run(async () => {
      const { error, response } = await api.POST(
        "/api/v1/orgs/{org_id}/leave/",
        { params: { path: { org_id: orgId } } },
      );
      if (!mounted.current) {
        return;
      }
      if (response.ok) {
        navigate("/", { replace: true });
      } else {
        setError(failureText(error, response));
      }
    });
  };

  return (
    <>
      <p>
        <button type="button" aria-disabled={busy} onClick={leave}>
          {LEAVE_LABEL}
        </button>
      </p>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

function Members({
  orgId,
  onTransferred,
}: {
  orgId: string;
  onTransferred: () => void;
}) {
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
          isOwnerViewer={org.org.role === "owner"}
          onTransferred={onTransferred}
        />
      )}
      {canRead && <InvitesSection orgId={orgId} />}
      {org.status === "ready" && org.org.role !== "owner" && (
        <LeaveButton orgId={orgId} orgName={org.org.name} />
      )}
    </main>
  );
}

/** Show the members of the organization in the URL with their roles. An owner or an admin changes a role and removes a member. The owner gives the ownership to a member. A member who is not the owner leaves the organization. An Operator sees a text that the page needs the Admin role. */
export default function MembersPage() {
  const { orgId = "" } = useParams();
  const [transfers, setTransfers] = useState(0);
  return (
    <Members
      key={transfers}
      orgId={orgId}
      onTransferred={() => setTransfers((count) => count + 1)}
    />
  );
}
