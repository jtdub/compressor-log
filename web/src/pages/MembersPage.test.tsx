import { cleanup, render, screen, within } from "@testing-library/react";
import { Link, MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "../App";
import {
  jsonResponse,
  noSession,
  ROUTES,
  setCsrfCookie,
  stubRoutes,
  userSession,
} from "../test/http";

const ORG_ID = "6b1f0f5e-0c6e-4d7e-9a53-2f7f3f0f9a11";
const OTHER_ID = "0d3c7a52-8f4e-4c1b-b2a9-5e6d7f8a9b10";
const NOT_FOUND_TEXT = "Organization not found";
const FALLBACK = "The request failed. Try again.";
const ADMIN_ONLY_TEXT = "This page needs the Admin role.";
const LOADING_TEXT = "Loading the members.";
const MEMBERS_PATH = `/api/v1/orgs/${ORG_ID}/members/`;

function orgBody(role: string, id = ORG_ID, name = "Blue Hole Divers") {
  return {
    id,
    name,
    role,
    currency: "USD",
    unit_system: "metric",
    timezone: "UTC",
    default_location: "",
  };
}

function member(role: string, email: string, first = "", last = "") {
  return {
    id: `id-${email}`,
    email,
    first_name: first,
    last_name: last,
    role,
    created_at: "2026-01-01T00:00:00Z",
  };
}

const MEMBERS = [
  member("admin", "ada@example.com", "Ada", "Diver"),
  member("operator", "op@example.com"),
  member("owner", "owner@example.com", "Olga", ""),
];

function stubMembers(
  role: string,
  members: () => Response | Promise<Response>,
) {
  return stubRoutes({
    [ROUTES.session]: () => userSession("viewer@example.com"),
    [`GET /api/v1/orgs/${ORG_ID}/`]: () => jsonResponse(orgBody(role), 200),
    [`GET ${MEMBERS_PATH}`]: members,
  });
}

function renderMembers(path = `/orgs/${ORG_ID}/members`) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <Link to={`/orgs/${OTHER_ID}/members`}>go to other</Link>
    </MemoryRouter>,
  );
}

function paths(stub: ReturnType<typeof stubRoutes>) {
  return stub.mock.calls.map(([request]) => new URL(request.url).pathname);
}

describe("MembersPage", () => {
  beforeEach(() => setCsrfCookie("token"));

  afterEach(() => {
    cleanup();
    setCsrfCookie(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("shows each member in a table with the column heads", async () => {
    stubMembers("owner", () => jsonResponse(MEMBERS, 200));
    renderMembers();
    const table = await screen.findByRole("table", { name: "Members" });
    const heads = within(table).getAllByRole("columnheader");
    expect(heads.map((head) => head.textContent)).toEqual([
      "Name",
      "Email",
      "Role",
    ]);
    expect(heads.every((head) => head.getAttribute("scope") === "col")).toBe(
      true,
    );
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      "Ada Diverada@example.comAdmin",
      "Not setop@example.comOperator",
      "Olgaowner@example.comOwner",
    ]);
  });

  it.each([
    ["owner", "Owner"],
    ["admin", "Admin"],
    ["operator", "Operator"],
  ])("labels a member with the %s role as %s", async (role, label) => {
    stubMembers("admin", () =>
      jsonResponse([member(role, "one@example.com")], 200),
    );
    renderMembers();
    const row = (await screen.findByText("one@example.com")).closest("tr");
    expect(within(row as HTMLElement).getAllByRole("cell")[2].textContent).toBe(
      label,
    );
  });

  it.each([
    ["owner", true],
    ["admin", true],
    ["operator", false],
  ])("treats the %s viewer: table is %s", async (role, seesTable) => {
    const stub = stubMembers(role, () => jsonResponse(MEMBERS, 200));
    renderMembers();
    if (seesTable) {
      await screen.findByRole("table");
      expect(screen.queryByText(ADMIN_ONLY_TEXT)).toBeNull();
      expect(paths(stub)).toContain(MEMBERS_PATH);
    } else {
      await screen.findByText(ADMIN_ONLY_TEXT);
      expect(screen.queryByRole("table")).toBeNull();
      expect(paths(stub)).not.toContain(MEMBERS_PATH);
    }
  });

  it("shows no Remove button on any row", async () => {
    stubMembers("owner", () => jsonResponse(MEMBERS, 200));
    renderMembers();
    await screen.findByRole("table");
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("links back to the settings page", async () => {
    stubMembers("owner", () => jsonResponse(MEMBERS, 200));
    renderMembers();
    const link = await screen.findByRole("link", {
      name: "Organization settings",
    });
    expect(link.getAttribute("href")).toBe(`/orgs/${ORG_ID}/settings`);
  });

  it("shows a loading text in one status region until the members answer", async () => {
    let answer: (response: Response) => void = () => undefined;
    const stub = stubMembers(
      "admin",
      () => new Promise<Response>((r) => (answer = r)),
    );
    renderMembers();
    expect((await screen.findByRole("status")).textContent).toBe(LOADING_TEXT);
    await vi.waitFor(() => expect(paths(stub)).toContain(MEMBERS_PATH));
    expect(screen.getByRole("status").textContent).toBe(LOADING_TEXT);
    answer(jsonResponse(MEMBERS, 200));
    await screen.findByRole("table");
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("shows the not found text for an unknown org", async () => {
    stubRoutes({
      [ROUTES.session]: () => userSession("viewer@example.com"),
      [`GET /api/v1/orgs/${ORG_ID}/`]: () =>
        jsonResponse({ detail: "Not found." }, 404),
    });
    renderMembers();
    expect((await screen.findByRole("alert")).textContent).toBe(NOT_FOUND_TEXT);
    expect(screen.queryByRole("table")).toBeNull();
  });

  it.each([
    ["a 500 answer", () => jsonResponse({}, 500)],
    ["a 403 answer", () => jsonResponse({ detail: "No." }, 403)],
    [
      "a network error",
      () => {
        throw new TypeError("Failed to fetch");
      },
    ],
  ])("shows the fallback text for %s of the members", async (_name, answer) => {
    stubMembers("admin", answer);
    renderMembers();
    expect((await screen.findByRole("alert")).textContent).toBe(FALLBACK);
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows the fallback text when the org request fails", async () => {
    stubRoutes({
      [ROUTES.session]: () => userSession("viewer@example.com"),
      [`GET /api/v1/orgs/${ORG_ID}/`]: () => jsonResponse({}, 500),
    });
    renderMembers();
    expect((await screen.findByRole("alert")).textContent).toBe(FALLBACK);
  });

  it("drops the members of the old org when the id changes", async () => {
    let answerOld: (response: Response) => void = () => undefined;
    const stub = stubRoutes({
      [ROUTES.session]: () => userSession("viewer@example.com"),
      [`GET /api/v1/orgs/${ORG_ID}/`]: () =>
        jsonResponse(orgBody("admin"), 200),
      [`GET ${MEMBERS_PATH}`]: () =>
        new Promise<Response>((resolve) => (answerOld = resolve)),
      [`GET /api/v1/orgs/${OTHER_ID}/`]: () =>
        jsonResponse(orgBody("owner", OTHER_ID, "Reef Divers"), 200),
      [`GET /api/v1/orgs/${OTHER_ID}/members/`]: () =>
        jsonResponse([member("owner", "reef@example.com")], 200),
    });
    renderMembers();
    await vi.waitFor(() => expect(paths(stub)).toContain(MEMBERS_PATH));
    screen.getByRole("link", { name: "go to other" }).click();
    await screen.findByText("reef@example.com");
    answerOld(jsonResponse([member("owner", "old@example.com")], 200));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByText("reef@example.com")).toBeTruthy();
    expect(screen.queryByText("old@example.com")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("shows no member of the old org while the members of the new org load", async () => {
    stubRoutes({
      [ROUTES.session]: () => userSession("viewer@example.com"),
      [`GET /api/v1/orgs/${ORG_ID}/`]: () =>
        jsonResponse(orgBody("admin"), 200),
      [`GET ${MEMBERS_PATH}`]: () =>
        jsonResponse([member("owner", "old@example.com")], 200),
      [`GET /api/v1/orgs/${OTHER_ID}/`]: () =>
        jsonResponse(orgBody("owner", OTHER_ID, "Reef Divers"), 200),
      [`GET /api/v1/orgs/${OTHER_ID}/members/`]: () =>
        new Promise<Response>(() => undefined),
    });
    renderMembers();
    await screen.findByText("old@example.com");
    screen.getByRole("link", { name: "go to other" }).click();
    await vi.waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(LOADING_TEXT),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText("old@example.com")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("sends a visitor without a session to the login page", async () => {
    stubRoutes({ [ROUTES.session]: noSession });
    renderMembers();
    expect(await screen.findByRole("heading", { name: "Log in" })).toBeTruthy();
  });

  it("writes nothing to storage and nothing to the console", async () => {
    const spies = (["log", "warn", "error", "info"] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => undefined),
    );
    stubMembers("owner", () => jsonResponse(MEMBERS, 200));
    renderMembers();
    await screen.findByRole("table");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  });
});
