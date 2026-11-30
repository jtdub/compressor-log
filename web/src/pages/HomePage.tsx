import { useEffect, useState } from "react";

import { Link } from "react-router";

import { api } from "../api/client";
import { useSaasMode } from "../api/config";
import { FALLBACK_TEXT } from "../api/errors";
import type { components } from "../api/schema";
import { useAuth } from "../auth/AuthContext";

const HEALTH_TIMEOUT_MS = 5000;

type ApiStatus = "checking" | "ok" | "not available";
type Org = components["schemas"]["Org"];
type OrgsState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; orgs: Org[] };

const ROLE_NAMES: Record<Org["role"], string> = {
  owner: "Owner",
  admin: "Admin",
  operator: "Operator",
};
const INVITE_TEXT =
  "You need an invite to join an organization. Ask an owner or an admin to send you one.";

async function readOrgs(): Promise<OrgsState> {
  try {
    const { data } = await api.GET("/api/v1/orgs/");
    return data ? { status: "ready", orgs: data } : { status: "error" };
  } catch {
    return { status: "error" };
  }
}

function useOrgs(): OrgsState {
  const [orgs, setOrgs] = useState<OrgsState>({ status: "loading" });
  useEffect(() => {
    let active = true;
    readOrgs().then((result) => {
      if (active) {
        setOrgs(result);
      }
    });
    return () => {
      active = false;
    };
  }, []);
  return orgs;
}

function CreateOrgHint({ isEmpty }: { isEmpty: boolean }) {
  const saasMode = useSaasMode();
  if (saasMode === null) {
    return null;
  }
  if (saasMode) {
    return (
      <p>
        <Link to="/orgs/new">Create an organization</Link>
      </p>
    );
  }
  return isEmpty ? <p>{INVITE_TEXT}</p> : null;
}

function OrgSection() {
  const orgs = useOrgs();
  const isEmpty = orgs.status === "ready" && orgs.orgs.length === 0;
  const statusText =
    orgs.status === "loading"
      ? "Loading your organizations."
      : isEmpty
        ? "You are not a member of an organization."
        : "";
  return (
    <section>
      <h2>Your organizations</h2>
      <p role="status">{statusText}</p>
      {orgs.status === "error" && <p role="alert">{FALLBACK_TEXT}</p>}
      {orgs.status === "ready" && !isEmpty && (
        <ul>
          {orgs.orgs.map((org) => (
            <li key={org.id}>
              <Link to={`/orgs/${org.id}/settings`}>{org.name}</Link>:{" "}
              {ROLE_NAMES[org.role]}
            </li>
          ))}
        </ul>
      )}
      {orgs.status === "ready" && <CreateOrgHint isEmpty={isEmpty} />}
    </section>
  );
}

async function readApiStatus(signal: AbortSignal): Promise<ApiStatus> {
  try {
    const { data } = await api.GET("/api/v1/health/", { signal });
    return data?.status === "ok" ? "ok" : "not available";
  } catch {
    return "not available";
  }
}

/** Show the email address of the user, the state of the API, and a Log out button. */
export default function HomePage() {
  const { state, logout } = useAuth();
  const [status, setStatus] = useState<ApiStatus>("checking");
  const [logoutFailed, setLogoutFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
    let active = true;
    readApiStatus(controller.signal).then((result) => {
      clearTimeout(timer);
      if (active) {
        setStatus(result);
      }
    });
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, []);

  async function handleLogout() {
    setLogoutFailed(false);
    try {
      await logout();
    } catch {
      setLogoutFailed(true);
    }
  }

  return (
    <main>
      <h1>compressor-log</h1>
      {state.status === "user" && <p>Logged in as {state.email}</p>}
      <p>API: {status}</p>
      <OrgSection />
      <button type="button" onClick={handleLogout}>
        Log out
      </button>
      {logoutFailed && <p role="alert">Log out failed. Try again.</p>}
    </main>
  );
}
