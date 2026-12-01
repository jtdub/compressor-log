import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { Link, MemoryRouter, useNavigate } from "react-router";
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
const CSRF_TEXT = "Your session expired. Reload the page and try again.";
const ADMIN_ONLY_TEXT = "This page needs the Admin role.";
const LOADING_TEXT = "Loading the members.";
const MEMBERS_PATH = `/api/v1/orgs/${ORG_ID}/members/`;
const TRANSFER_PATH = `/api/v1/orgs/${ORG_ID}/transfer-ownership/`;
const LEAVE_PATH = `/api/v1/orgs/${ORG_ID}/leave/`;
const DENIED_TEXT = "You do not have permission to perform this action.";
const LEAVE_LABEL = "Leave this organization";
const pageStatus = () => screen.getAllByRole("status")[0];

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
    id: `id-${email.split("@")[0]}`,
    email,
    first_name: first,
    last_name: last,
    role,
    created_at: "2026-01-01T00:00:00Z",
  };
}

const MEMBERS = [
  member("admin", "ada@example.com", "Ada", "Diver"),
  member("admin", "bea@example.com", "Bea", "Reef"),
  member("operator", "op@example.com"),
  member("owner", "owner@example.com", "Olga", ""),
];

function stubMembers(
  role: string,
  members: () => Response | Promise<Response>,
  viewer = "viewer@example.com",
  extra: Record<
    string,
    (request: Request) => Response | Promise<Response>
  > = {},
) {
  return stubRoutes({
    [ROUTES.session]: () => userSession(viewer),
    [`GET /api/v1/orgs/${ORG_ID}/invites/`]: () => jsonResponse([], 200),
    ...extra,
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

function requestsOf(stub: ReturnType<typeof stubRoutes>, method: string) {
  return stub.mock.calls.filter(([request]) => request.method === method);
}

function ariaDisabled(label: string) {
  return screen.getByLabelText(label).getAttribute("aria-disabled");
}

function leaveBusy() {
  return screen
    .getByRole("button", { name: LEAVE_LABEL })
    .getAttribute("aria-disabled");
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
      "Actions",
    ]);
    expect(heads.every((head) => head.getAttribute("scope") === "col")).toBe(
      true,
    );
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      "Ada Diverada@example.comAdminAdminOperatorRemoveMake owner",
      "Bea Reefbea@example.comAdminAdminOperatorRemoveMake owner",
      "Not setop@example.comOperatorAdminOperatorRemoveMake owner",
      "Olgaowner@example.comOwner",
    ]);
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

  it.each([
    ["owner", "owner@example.com", ["ada", "bea", "op"], ["ada", "bea", "op"]],
    ["admin", "ada@example.com", ["bea", "op"], []],
    ["operator", "op@example.com", [], []],
  ])(
    "gives a %s viewer the controls %j and Make owner on %j",
    async (role, viewer, controlled, ownable) => {
      stubMembers(role, () => jsonResponse(MEMBERS, 200), viewer);
      renderMembers();
      await vi.waitFor(() => expect(pageStatus().textContent).toBe(""));
      for (const { email } of MEMBERS) {
        const name = email.split("@")[0];
        expect(
          !!screen.queryByRole("combobox", { name: `Role of ${email}` }),
        ).toBe(controlled.includes(name));
        expect(
          !!screen.queryByRole("button", { name: `Remove ${email}` }),
        ).toBe(controlled.includes(name));
        expect(
          !!screen.queryByRole("button", { name: `Make owner ${email}` }),
        ).toBe(ownable.includes(name));
      }
      const leaves = role !== "owner";
      expect(!!screen.queryByRole("button", { name: LEAVE_LABEL })).toBe(
        leaves,
      );
      expect(screen.getAllByRole("button", { hidden: false })).toHaveLength(
        controlled.length +
          ownable.length +
          (leaves ? 1 : 0) +
          (role === "operator" ? 0 : 1),
      );
      expect(!!screen.queryByText(ADMIN_ONLY_TEXT)).toBe(role === "operator");
    },
  );

  it("offers the roles Admin and Operator and never Owner", async () => {
    stubMembers("owner", () => jsonResponse(MEMBERS, 200));
    renderMembers();
    const select = await screen.findByRole("combobox", {
      name: "Role of op@example.com",
    });
    expect(
      within(select)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Admin", "Operator"]);
    expect((select as HTMLSelectElement).value).toBe("operator");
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
    await screen.findByText(LOADING_TEXT);
    await vi.waitFor(() => expect(paths(stub)).toContain(MEMBERS_PATH));
    expect(pageStatus().textContent).toBe(LOADING_TEXT);
    answer(jsonResponse(MEMBERS, 200));
    await screen.findByRole("table");
    expect(pageStatus().textContent).toBe("");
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
    expect(pageStatus().textContent).toBe("");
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
    await vi.waitFor(() => expect(pageStatus().textContent).toBe(LOADING_TEXT));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText("old@example.com")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("sends a visitor without a session to the login page", async () => {
    stubRoutes({ [ROUTES.session]: noSession });
    renderMembers();
    expect(await screen.findByRole("heading", { name: "Log in" })).toBeTruthy();
  });

  function rowOf(email: string) {
    return within(screen.getByText(email).closest("tr") as HTMLElement);
  }

  const OP_ROLE = "Role of op@example.com";
  const BEA_REMOVE = "Remove bea@example.com";
  const BEA = `${MEMBERS_PATH}id-bea/`;
  const OP = `${MEMBERS_PATH}id-op/`;

  async function renderOwner(extra: Parameters<typeof stubMembers>[3]) {
    const stub = stubMembers(
      "owner",
      () => jsonResponse(MEMBERS, 200),
      "owner@example.com",
      extra,
    );
    renderMembers();
    await screen.findByRole("table");
    return stub;
  }

  it.each([
    ["op@example.com", "admin", OP],
    ["bea@example.com", "operator", BEA],
  ])("sends PATCH for %s with role %s", async (email, role, path) => {
    const bodies: unknown[] = [];
    await renderOwner({
      [`PATCH ${path}`]: async (request) => {
        bodies.push(await request.json());
        return jsonResponse(member(role, email), 200);
      },
    });
    fireEvent.change(
      screen.getByRole("combobox", { name: `Role of ${email}` }),
      { target: { value: role } },
    );
    await vi.waitFor(() =>
      expect(rowOf(email).getByRole("combobox")).toHaveProperty("value", role),
    );
    expect(bodies).toEqual([{ role }]);
  });

  it("shows the role and the name that the PATCH answer gives", async () => {
    await renderOwner({
      [`PATCH ${OP}`]: () =>
        jsonResponse(member("admin", "op@example.com", "Opal", "Reed"), 200),
    });
    fireEvent.change(
      screen.getByRole("combobox", { name: "Role of op@example.com" }),
      { target: { value: "operator" } },
    );
    await screen.findByText("Opal Reed");
    const row = rowOf("op@example.com");
    expect(row.getAllByRole("cell")[2].textContent).toBe("Admin");
    expect(row.getByRole("combobox")).toHaveProperty("value", "admin");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  const OWNER_TEXT =
    "You cannot change or remove the owner. To give the ownership to another member, the owner uses 'Make owner'.";
  const FAILURES: [string, () => Response, string][] = [
    [
      "a 400 answer of the owner rule",
      () => jsonResponse({ detail: OWNER_TEXT }, 400),
      OWNER_TEXT,
    ],
    [
      "a 500 answer",
      () => new Response("<h1>Error</h1>", { status: 500 }),
      FALLBACK,
    ],
    [
      "a network error",
      () => {
        throw new TypeError("Failed to fetch");
      },
      FALLBACK,
    ],
    [
      "a CSRF failure",
      () => jsonResponse({ detail: "CSRF Failed: token missing." }, 403),
      CSRF_TEXT,
    ],
    [
      "a 403 answer of a role that changed",
      () => jsonResponse({ detail: DENIED_TEXT }, 403),
      DENIED_TEXT,
    ],
  ];

  it.each(FAILURES)(
    "shows the text of %s in the row after a failed PATCH",
    async (_name, answer, text) => {
      await renderOwner({ [`PATCH ${OP}`]: answer });
      fireEvent.change(
        screen.getByRole("combobox", { name: "Role of op@example.com" }),
        { target: { value: "admin" } },
      );
      expect(
        (await rowOf("op@example.com").findByRole("alert")).textContent,
      ).toBe(text);
      expect(screen.getAllByRole("alert")).toHaveLength(1);
      expect(rowOf("op@example.com").getByRole("combobox")).toHaveProperty(
        "value",
        "operator",
      );
    },
  );

  it("clears the row error after a later PATCH works", async () => {
    let calls = 0;
    await renderOwner({
      [`PATCH ${OP}`]: () =>
        ++calls === 1
          ? jsonResponse({}, 500)
          : jsonResponse(member("admin", "op@example.com"), 200),
    });
    const select = screen.getByLabelText(OP_ROLE);
    fireEvent.change(select, { target: { value: "admin" } });
    await screen.findByRole("alert");
    fireEvent.change(select, { target: { value: "admin" } });
    await vi.waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("removes the row after the confirmation and a 204 answer", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const stub = await renderOwner({
      [`DELETE ${BEA}`]: () => new Response(null, { status: 204 }),
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Remove bea@example.com" }),
    );
    await vi.waitFor(() =>
      expect(screen.queryByText("bea@example.com")).toBeNull(),
    );
    expect(confirm.mock.calls[0][0]).toContain("Remove bea@example.com");
    expect(
      stub.mock.calls.map(([r]) => `${r.method} ${new URL(r.url).pathname}`),
    ).toContain(`DELETE ${BEA}`);
    expect(screen.getByText("ada@example.com")).toBeTruthy();
    expect(screen.getByText("op@example.com")).toBeTruthy();
  });

  it("sends nothing when the owner cancels the confirmation", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const stub = await renderOwner({});
    const before = stub.mock.calls.length;
    fireEvent.click(
      screen.getByRole("button", { name: "Remove bea@example.com" }),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stub.mock.calls.length).toBe(before);
    expect(screen.getByText("bea@example.com")).toBeTruthy();
  });

  it.each(FAILURES)(
    "keeps the row and shows the text of %s after a failed DELETE",
    async (_name, answer, text) => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      await renderOwner({ [`DELETE ${BEA}`]: answer });
      fireEvent.click(
        screen.getByRole("button", { name: "Remove bea@example.com" }),
      );
      expect(
        (await rowOf("bea@example.com").findByRole("alert")).textContent,
      ).toBe(text);
      expect(screen.getAllByRole("alert")).toHaveLength(1);
    },
  );

  it("removes the row when the server answers 404 for a member who is already gone", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await renderOwner({
      [`DELETE ${BEA}`]: () => jsonResponse({ detail: "Not found." }, 404),
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Remove bea@example.com" }),
    );
    await vi.waitFor(() =>
      expect(screen.queryByText("bea@example.com")).toBeNull(),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("disables the controls of the row while a PATCH runs and sends one request", async () => {
    let answer: (response: Response) => void = () => undefined;
    const stub = await renderOwner({
      [`PATCH ${OP}`]: () =>
        new Promise<Response>((resolve) => (answer = resolve)),
    });
    const select = screen.getByLabelText(OP_ROLE);
    fireEvent.change(select, { target: { value: "admin" } });
    await vi.waitFor(() => expect(ariaDisabled(OP_ROLE)).toBe("true"));
    expect(select).toHaveProperty("disabled", false);
    expect(ariaDisabled("Remove op@example.com")).toBe("true");
    expect(ariaDisabled("Role of bea@example.com")).toBe("false");
    await vi.waitFor(() => expect(requestsOf(stub, "PATCH")).toHaveLength(1));
    fireEvent.change(select, { target: { value: "admin" } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(select).toHaveProperty("value", "operator");
    answer(jsonResponse(member("admin", "op@example.com"), 200));
    await vi.waitFor(() => expect(ariaDisabled(OP_ROLE)).toBe("false"));
    expect(requestsOf(stub, "PATCH")).toHaveLength(1);
  });

  it("disables the controls of the row while a DELETE runs and sends one request", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    let answer: (response: Response) => void = () => undefined;
    const stub = await renderOwner({
      [`DELETE ${BEA}`]: () =>
        new Promise<Response>((resolve) => (answer = resolve)),
    });
    const button = screen.getByLabelText(BEA_REMOVE);
    fireEvent.click(button);
    await vi.waitFor(() => expect(ariaDisabled(BEA_REMOVE)).toBe("true"));
    expect(button).toHaveProperty("disabled", false);
    expect(ariaDisabled("Role of bea@example.com")).toBe("true");
    await vi.waitFor(() => expect(requestsOf(stub, "DELETE")).toHaveLength(1));
    fireEvent.click(button);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(confirm).toHaveBeenCalledTimes(1);
    answer(new Response(null, { status: 204 }));
    await vi.waitFor(() =>
      expect(screen.queryByText("bea@example.com")).toBeNull(),
    );
    expect(requestsOf(stub, "DELETE")).toHaveLength(1);
  });

  it("drops a late PATCH answer of the old org", async () => {
    let answerOld: (response: Response) => void = () => undefined;
    const stub = stubRoutes({
      [ROUTES.session]: () => userSession("owner@example.com"),
      [`GET /api/v1/orgs/${ORG_ID}/`]: () =>
        jsonResponse(orgBody("owner"), 200),
      [`GET ${MEMBERS_PATH}`]: () => jsonResponse(MEMBERS, 200),
      [`PATCH ${OP}`]: () =>
        new Promise<Response>((resolve) => (answerOld = resolve)),
      [`GET /api/v1/orgs/${OTHER_ID}/`]: () =>
        jsonResponse(orgBody("owner", OTHER_ID, "Reef Divers"), 200),
      [`GET /api/v1/orgs/${OTHER_ID}/members/`]: () =>
        jsonResponse([member("operator", "op@example.com")], 200),
    });
    renderMembers();
    await screen.findByRole("table");
    fireEvent.change(
      screen.getByRole("combobox", { name: "Role of op@example.com" }),
      { target: { value: "admin" } },
    );
    await vi.waitFor(() =>
      expect(stub.mock.calls.some(([r]) => r.method === "PATCH")).toBe(true),
    );
    screen.getByRole("link", { name: "go to other" }).click();
    await vi.waitFor(() =>
      expect(screen.queryByText("ada@example.com")).toBeNull(),
    );
    await screen.findByText("op@example.com");
    answerOld(jsonResponse(member("admin", "op@example.com"), 200));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(rowOf("op@example.com").getByRole("combobox")).toHaveProperty(
      "value",
      "operator",
    );
  });

  const ADA_OWNER = "Make owner ada@example.com";
  const AFTER_TRANSFER = [
    member("owner", "ada@example.com", "Ada", "Diver"),
    member("admin", "bea@example.com", "Bea", "Reef"),
    member("operator", "op@example.com"),
    member("admin", "owner@example.com", "Olga", ""),
  ];

  it("makes a member the owner and reloads the org and the list", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    let transferred = false;
    const bodies: unknown[] = [];
    stubRoutes({
      [ROUTES.session]: () => userSession("owner@example.com"),
      [`GET /api/v1/orgs/${ORG_ID}/`]: () =>
        jsonResponse(orgBody(transferred ? "admin" : "owner"), 200),
      [`GET ${MEMBERS_PATH}`]: () =>
        jsonResponse(transferred ? AFTER_TRANSFER : MEMBERS, 200),
      [`POST ${TRANSFER_PATH}`]: async (request) => {
        bodies.push(await request.json());
        transferred = true;
        return new Response(null, { status: 204 });
      },
    });
    renderMembers();
    await screen.findByRole("table");
    expect(screen.queryByRole("button", { name: LEAVE_LABEL })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: ADA_OWNER }));
    await vi.waitFor(() =>
      expect(rowOf("ada@example.com").getAllByRole("cell")[2].textContent).toBe(
        "Owner",
      ),
    );
    expect(bodies).toEqual([{ member_id: "id-ada" }]);
    expect(confirm.mock.calls[0][0]).toBe(
      "Make ada@example.com the owner of this organization? You become an Admin.",
    );
    expect(rowOf("owner@example.com").getAllByRole("cell")[2].textContent).toBe(
      "Admin",
    );
    expect(rowOf("ada@example.com").queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /^Make owner / })).toBeNull();
    expect(screen.getByRole("button", { name: LEAVE_LABEL })).toBeTruthy();
  });

  it("sends nothing when the owner cancels Make owner", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const stub = await renderOwner({});
    const before = stub.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: ADA_OWNER }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stub.mock.calls.length).toBe(before);
  });

  it.each(FAILURES)(
    "keeps the list and shows the text of %s in the row after a failed Make owner",
    async (_name, answer, text) => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      await renderOwner({ [`POST ${TRANSFER_PATH}`]: answer });
      fireEvent.click(screen.getByRole("button", { name: ADA_OWNER }));
      expect(
        (await rowOf("ada@example.com").findByRole("alert")).textContent,
      ).toBe(text);
      expect(screen.getAllByRole("alert")).toHaveLength(1);
      expect(rowOf("ada@example.com").getAllByRole("cell")[2].textContent).toBe(
        "Admin",
      );
    },
  );

  it("marks Make owner busy without disabling it and sends one request", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    let answer: (response: Response) => void = () => undefined;
    const stub = await renderOwner({
      [`POST ${TRANSFER_PATH}`]: () =>
        new Promise<Response>((resolve) => (answer = resolve)),
    });
    const button = screen.getByLabelText(ADA_OWNER);
    fireEvent.click(button);
    await vi.waitFor(() => expect(ariaDisabled(ADA_OWNER)).toBe("true"));
    expect(button).toHaveProperty("disabled", false);
    expect(ariaDisabled("Make owner bea@example.com")).toBe("false");
    fireEvent.click(button);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(requestsOf(stub, "POST")).toHaveLength(1);
    answer(jsonResponse({ detail: DENIED_TEXT }, 403));
    await vi.waitFor(() => expect(ariaDisabled(ADA_OWNER)).toBe("false"));
  });

  async function renderAdmin(extra: Parameters<typeof stubMembers>[3]) {
    const stub = stubMembers(
      "admin",
      () => jsonResponse(MEMBERS, 200),
      "ada@example.com",
      extra,
    );
    renderMembers();
    await screen.findByRole("table");
    return stub;
  }

  function BackButton() {
    const navigate = useNavigate();
    return <button onClick={() => navigate(-1)}>back</button>;
  }

  it.each([
    ["admin", "ada@example.com"],
    ["operator", "op@example.com"],
  ])(
    "lets a %s viewer leave and goes home without a way back",
    async (role, viewer) => {
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      const stub = stubMembers(role, () => jsonResponse(MEMBERS, 200), viewer, {
        [`POST ${LEAVE_PATH}`]: () => new Response(null, { status: 204 }),
        [ROUTES.orgs]: () => jsonResponse([], 200),
        [ROUTES.config]: () => jsonResponse({ saas_mode: true }, 200),
        [ROUTES.health]: () => jsonResponse({ status: "ok" }, 200),
      });
      render(
        <MemoryRouter
          initialEntries={["/orgs/new", `/orgs/${ORG_ID}/members`]}
          initialIndex={1}
        >
          <App />
          <BackButton />
        </MemoryRouter>,
      );
      fireEvent.click(await screen.findByRole("button", { name: LEAVE_LABEL }));
      await screen.findByRole("heading", { name: "compressor-log" });
      expect(confirm.mock.calls[0][0]).toBe(
        "Leave Blue Hole Divers? You lose access to this organization.",
      );
      expect(requestsOf(stub, "POST")).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: "back" }));
      await screen.findByRole("heading", { name: "Create an organization" });
    },
  );

  it("sends nothing when the viewer cancels Leave", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const stub = await renderAdmin({});
    const before = stub.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: LEAVE_LABEL }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stub.mock.calls.length).toBe(before);
  });

  it.each(FAILURES)(
    "stays on the page and shows the text of %s after a failed Leave",
    async (_name, answer, text) => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      await renderAdmin({ [`POST ${LEAVE_PATH}`]: answer });
      fireEvent.click(screen.getByRole("button", { name: LEAVE_LABEL }));
      expect((await screen.findByRole("alert")).textContent).toBe(text);
      expect(screen.getAllByRole("alert")).toHaveLength(1);
      expect(screen.getByRole("table")).toBeTruthy();
    },
  );

  it("clears the Leave error when the next request starts", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    let calls = 0;
    await renderAdmin({
      [`POST ${LEAVE_PATH}`]: () =>
        ++calls === 1
          ? jsonResponse({}, 500)
          : new Promise<Response>(() => undefined),
    });
    const button = screen.getByRole("button", { name: LEAVE_LABEL });
    fireEvent.click(button);
    await screen.findByRole("alert");
    fireEvent.click(button);
    await vi.waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("marks Leave busy without disabling it and sends one request", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const stub = await renderAdmin({
      [`POST ${LEAVE_PATH}`]: () => new Promise<Response>(() => undefined),
    });
    const button = screen.getByRole("button", { name: LEAVE_LABEL });
    fireEvent.click(button);
    await vi.waitFor(() => expect(leaveBusy()).toBe("true"));
    expect(button).toHaveProperty("disabled", false);
    fireEvent.click(button);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(requestsOf(stub, "POST")).toHaveLength(1);
  });

  it("does not leave the new org when a late Leave answer of the old org arrives", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    let answerOld: (response: Response) => void = () => undefined;
    const stub = stubRoutes({
      [ROUTES.session]: () => userSession("ada@example.com"),
      [`GET /api/v1/orgs/${ORG_ID}/`]: () =>
        jsonResponse(orgBody("admin"), 200),
      [`GET ${MEMBERS_PATH}`]: () => jsonResponse(MEMBERS, 200),
      [`POST ${LEAVE_PATH}`]: () =>
        new Promise<Response>((resolve) => (answerOld = resolve)),
      [`GET /api/v1/orgs/${OTHER_ID}/`]: () =>
        jsonResponse(orgBody("admin", OTHER_ID, "Reef Divers"), 200),
      [`GET /api/v1/orgs/${OTHER_ID}/members/`]: () =>
        jsonResponse([member("operator", "new@example.com")], 200),
    });
    renderMembers();
    fireEvent.click(await screen.findByRole("button", { name: LEAVE_LABEL }));
    await vi.waitFor(() => expect(requestsOf(stub, "POST")).toHaveLength(1));
    screen.getByRole("link", { name: "go to other" }).click();
    await screen.findByText("new@example.com");
    expect(leaveBusy()).toBe("false");
    answerOld(new Response(null, { status: 204 }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByText("new@example.com")).toBeTruthy();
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
