import { Link, useParams } from "react-router";

import { FALLBACK_TEXT } from "../api/errors";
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

function MemberTable({ members }: { members: Member[] }) {
  return (
    <table>
      <caption>Members</caption>
      <thead>
        <tr>
          <th scope="col">Name</th>
          <th scope="col">Email</th>
          <th scope="col">Role</th>
        </tr>
      </thead>
      <tbody>
        {members.map((member) => (
          <tr key={member.id}>
            <td>{memberName(member)}</td>
            <td>{member.email}</td>
            <td>{ROLE_NAMES[member.role]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Members({ orgId }: { orgId: string }) {
  const org = useOrg(orgId);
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
        <MemberTable members={members.members} />
      )}
    </main>
  );
}

/** Show the members of the organization in the URL with their roles. An Operator sees a text that the page needs the Admin role. */
export default function MembersPage() {
  const { orgId = "" } = useParams();
  return <Members orgId={orgId} />;
}
