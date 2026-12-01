import { useEffect, useState } from "react";

import { api } from "../api/client";
import type { components } from "../api/schema";

export type Org = components["schemas"]["Org"];

export type OrgState =
  | { status: "loading" }
  | { status: "not found" }
  | { status: "error" }
  | { status: "ready"; org: Org };

type Loaded = { orgId: string; state: OrgState };

const LOADING: OrgState = { status: "loading" };

async function readOrg(orgId: string): Promise<OrgState> {
  try {
    const { data, response } = await api.GET("/api/v1/orgs/{org_id}/", {
      params: { path: { org_id: orgId } },
    });
    if (data) {
      return { status: "ready", org: data };
    }
    return { status: response.status === 404 ? "not found" : "error" };
  } catch {
    return { status: "error" };
  }
}

/** Load the org with this id. The state is loading again when the id changes. */
export function useOrg(orgId: string): OrgState {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    let active = true;
    readOrg(orgId).then((state) => {
      if (active) {
        setLoaded({ orgId, state });
      }
    });
    return () => {
      active = false;
    };
  }, [orgId]);
  return loaded?.orgId === orgId ? loaded.state : LOADING;
}
