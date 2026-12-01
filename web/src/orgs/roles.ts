import type { Org } from "./useOrg";

/** Words for the role of a member. */
export const ROLE_NAMES: Record<Org["role"], string> = {
  owner: "Owner",
  admin: "Admin",
  operator: "Operator",
};
