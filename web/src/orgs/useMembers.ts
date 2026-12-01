import { useEffect, useState } from "react";

import { api } from "../api/client";
import type { components } from "../api/schema";

export type Member = components["schemas"]["Member"];

export type MembersState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; members: Member[] };

type Loaded = { orgId: string; state: MembersState };

const LOADING: MembersState = { status: "loading" };

async function readMembers(orgId: string): Promise<MembersState> {
  try {
    const { data } = await api.GET("/api/v1/orgs/{org_id}/members/", {
      params: { path: { org_id: orgId } },
    });
    return data ? { status: "ready", members: data } : { status: "error" };
  } catch {
    return { status: "error" };
  }
}

/** Load the members of the org with this id when enabled. The state is loading again when the id changes. */
export function useMembers(orgId: string, enabled: boolean): MembersState {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    if (!enabled) {
      return;
    }
    let active = true;
    readMembers(orgId).then((state) => {
      if (active) {
        setLoaded({ orgId, state });
      }
    });
    return () => {
      active = false;
    };
  }, [orgId, enabled]);
  return loaded?.orgId === orgId ? loaded.state : LOADING;
}
