import { Link, useParams } from "react-router";

import { FALLBACK_TEXT } from "../api/errors";
import { useOrg, type Org } from "../orgs/useOrg";

const NOT_FOUND_TEXT = "Organization not found";
const EMPTY_LOCATION_TEXT = "Not set";
const UNIT_SYSTEM_NAMES: Record<Org["unit_system"], string> = {
  metric: "Metric",
  imperial: "Imperial",
};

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

/** Show the five settings of the organization in the URL, as text. */
export default function OrgSettingsPage() {
  const { orgId = "" } = useParams();
  const org = useOrg(orgId);
  return (
    <main>
      <h1>Organization settings</h1>
      <p>
        <Link to="/">Your organizations</Link>
      </p>
      <p role="status">
        {org.status === "loading" ? "Loading the organization." : ""}
      </p>
      {org.status === "not found" && <p role="alert">{NOT_FOUND_TEXT}</p>}
      {org.status === "error" && <p role="alert">{FALLBACK_TEXT}</p>}
      {org.status === "ready" && <OrgValues org={org.org} />}
    </main>
  );
}
