import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "../App";
import {
  jsonResponse,
  ROUTES,
  setCsrfCookie,
  stubRoutes,
  userSession,
} from "../test/http";
import InvitesSection from "./InvitesSection";

const ORG_ID = "6b1f0f5e-0c6e-4d7e-9a53-2f7f3f0f9a11";
const OTHER_ID = "0d3c7a52-8f4e-4c1b-b2a9-5e6d7f8a9b10";
const FALLBACK = "The request failed. Try again.";
const CSRF_TEXT = "Your session expired. Reload the page and try again.";
const SENT_TEXT = "You sent the invite.";
const LIMIT_TEXT = "You sent too many invites. Try again later.";
const EMPTY_TEXT = "No invites are open.";
const LOADING_TEXT = "Loading the invites.";
const MEMBER_TEXT = "This address belongs to a member of the organization.";
const TABLE = { name: "Open invites" };
const ROW = "owner@example.com2026-12-07";
process.env.TZ = "Pacific/Kiritimati";

type Handler = (request: Request) => Response | Promise<Response>;

function reply(status: number, body: unknown = {}) {
  return () => jsonResponse(body, status);
}

function networkError(): Response {
  throw new TypeError("Failed to fetch");
}

function held() {
  let answer: (response: Response) => void = () => undefined;
  const promise = new Promise<Response>((resolve) => (answer = resolve));
  return { handler: () => promise, answer };
}

function invite(email: string, role = "operator") {
  return {
    id: `id-${email}-${role}`,
    email,
    role,
    invited_by_email: "owner@example.com",
    expires_at: "2026-12-07T23:30:00Z",
  };
}

function stubInvites(role: string, routes: Record<string, Handler> = {}) {
  return stubRoutes({
    [ROUTES.session]: () => userSession("owner@example.com"),
    [`GET /api/v1/orgs/${ORG_ID}/`]: reply(200, { id: ORG_ID, role }),
    [`GET /api/v1/orgs/${ORG_ID}/members/`]: reply(200, []),
    [`GET /api/v1/orgs/${ORG_ID}/invites/`]: reply(200, []),
    ...routes,
  });
}

const at = (method: string, id = ORG_ID) =>
  `${method} /api/v1/orgs/${id}/invites/`;
const emailField = () =>
  screen.getByLabelText("Email address") as HTMLInputElement;
const roleField = () => screen.getByLabelText("Role") as HTMLSelectElement;
const sendButton = () => screen.getByRole("button", { name: "Send invite" });
const region = () => screen.getByRole("region", { name: "Invites" });
const status = () => within(region()).getByRole("status");
const later = () => new Promise((resolve) => setTimeout(resolve, 20));
const rows = () =>
  within(screen.getByRole("table", TABLE))
    .getAllByRole("row")
    .slice(1)
    .map((row) => row.textContent);

async function renderMembers(
  role = "owner",
  routes: Record<string, Handler> = {},
  settle = true,
) {
  const stub = stubInvites(role, routes);
  render(
    <MemoryRouter initialEntries={[`/orgs/${ORG_ID}/members`]}>
      <App />
    </MemoryRouter>,
  );
  if (settle) {
    await screen.findByRole("region", { name: "Invites" });
    await vi.waitFor(() => expect(status().textContent).not.toBe(LOADING_TEXT));
  }
  return stub;
}

function send(email: string, role = "operator") {
  fireEvent.change(emailField(), { target: { value: email } });
  fireEvent.change(roleField(), { target: { value: role } });
  fireEvent.submit(sendButton().closest("form")!);
}

describe("InvitesSection", () => {
  beforeEach(() => setCsrfCookie("token"));

  afterEach(() => {
    cleanup();
    setCsrfCookie(null);
    vi.unstubAllGlobals();
  });

  it.each([
    ["owner", true],
    ["admin", true],
    ["operator", false],
  ])("shows the invites to the %s viewer: %s", async (role, shown) => {
    await renderMembers(role, {}, false);
    await screen.findByText(
      shown ? EMPTY_TEXT : "This page needs the Admin role.",
    );
    expect(!!screen.queryByRole("region", { name: "Invites" })).toBe(shown);
  });

  it("lists each open invite with the role label, the sender, and the UTC date", async () => {
    const list = held();
    await renderMembers("admin", { [at("GET")]: list.handler }, false);
    await screen.findByText(LOADING_TEXT);
    expect(status().textContent).toBe(LOADING_TEXT);
    const open = {
      ...invite("diver@example.com", "admin"),
      expires_at: "2026-12-08T01:30:00+02:00",
    };
    list.answer(jsonResponse([open], 200));
    const table = await screen.findByRole("table", TABLE);
    const heads = within(table).getAllByRole("columnheader");
    expect(
      heads.map((h) => `${h.textContent}:${h.getAttribute("scope")}`),
    ).toEqual(["Email:col", "Role:col", "Invited by:col", "Expires (UTC):col"]);
    expect(rows()).toEqual([`diver@example.comAdmin${ROW}`]);
    expect(status().textContent).toBe("");
  });

  it.each([
    ["a 500 answer", reply(500)],
    ["a network error", networkError],
  ])("shows the fallback text for %s of the list", async (_name, answer) => {
    await renderMembers("owner", { [at("GET")]: answer });
    expect(within(region()).getByRole("alert").textContent).toBe(FALLBACK);
  });

  it("posts the address and the role, and replaces the row of that address", async () => {
    const stub = await renderMembers("owner", {
      [at("GET")]: reply(200, [
        invite("a@example.com"),
        invite("diver@example.com"),
      ]),
      [at("POST")]: reply(201, invite("diver@example.com", "admin")),
    });
    const options = within(roleField()).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "Admin",
      "Operator",
    ]);
    expect(roleField().value).toBe("operator");
    send("diver@example.com", "admin");
    await screen.findByText(SENT_TEXT);
    expect(rows()).toEqual([
      `a@example.comOperator${ROW}`,
      `diver@example.comAdmin${ROW}`,
    ]);
    const [request] = stub.mock.calls.find(([r]) => r.method === "POST")!;
    expect(await request.json()).toEqual({
      email: "diver@example.com",
      role: "admin",
    });
    expect([emailField().value, roleField().value]).toEqual(["", "admin"]);
  });

  it.each([
    ["Email address", "email", MEMBER_TEXT],
    ["Role", "role", '"owner" is not a valid choice.'],
  ])(
    "shows a 400 on the %s field next to the field",
    async (label, key, text) => {
      await renderMembers("owner", {
        [at("POST")]: reply(400, { [key]: [text] }),
      });
      send("diver@example.com");
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toBe(text);
      expect(
        screen.getByLabelText(label).getAttribute("aria-describedby"),
      ).toBe(alert.id);
    },
  );

  it.each([
    [
      "a field that the form does not show",
      reply(400, { note: ["Bad."] }),
      "Bad.",
    ],
    ["a 429 answer", reply(429, { detail: "Throttled." }), LIMIT_TEXT],
    [
      "a CSRF 403 answer",
      reply(403, { detail: "CSRF Failed: bad." }),
      CSRF_TEXT,
    ],
    ["a network error", networkError, FALLBACK],
  ])("shows %s as a form error", async (_name, answer, text) => {
    await renderMembers("owner", { [at("POST")]: answer });
    send("diver@example.com");
    expect((await screen.findByRole("alert")).textContent).toBe(text);
  });

  it("clears the old errors and the old success text after a later invite", async () => {
    const answers = [
      reply(400, { email: [MEMBER_TEXT], detail: "Form text." }),
      reply(201, invite("diver@example.com")),
      reply(500),
    ];
    await renderMembers("owner", { [at("POST")]: () => answers.shift()!() });
    send("a@example.com");
    expect(await screen.findAllByRole("alert")).toHaveLength(2);
    send("diver@example.com");
    await screen.findByText(SENT_TEXT);
    expect(screen.queryByRole("alert")).toBeNull();
    send("c@example.com");
    await screen.findByRole("alert");
    expect(status().textContent).toBe("");
  });

  it("marks the button aria-disabled while busy and sends one request", async () => {
    const post = held();
    const stub = await renderMembers("owner", { [at("POST")]: post.handler });
    const button = sendButton() as HTMLButtonElement;
    send("diver@example.com");
    await vi.waitFor(() =>
      expect(button.getAttribute("aria-disabled")).toBe("true"),
    );
    expect(button.disabled).toBe(false);
    send("diver@example.com");
    await later();
    expect(stub.mock.calls.filter(([r]) => r.method === "POST")).toHaveLength(
      1,
    );
    post.answer(jsonResponse(invite("diver@example.com"), 201));
    await screen.findByText(SENT_TEXT);
    expect(button.getAttribute("aria-disabled")).toBe("false");
  });

  it("shows no invite of the old org while the new org loads, and drops a late POST answer", async () => {
    const post = held();
    const newList = held();
    stubInvites("owner", {
      [at("GET")]: reply(200, [invite("old-list@example.com")]),
      [at("POST")]: post.handler,
      [at("GET", OTHER_ID)]: newList.handler,
    });
    const view = render(<InvitesSection orgId={ORG_ID} />);
    await screen.findByText("old-list@example.com");
    send("old@example.com");
    view.rerender(<InvitesSection orgId={OTHER_ID} />);
    expect(screen.queryByText("old-list@example.com")).toBeNull();
    newList.answer(jsonResponse([invite("new@example.com")], 200));
    await screen.findByText("new@example.com");
    post.answer(jsonResponse(invite("old@example.com"), 201));
    await later();
    expect(rows()).toEqual([`new@example.comOperator${ROW}`]);
  });

  it("keeps the new org list when a late list answer of the old org arrives", async () => {
    const oldList = held();
    stubInvites("owner", {
      [at("GET")]: oldList.handler,
      [at("GET", OTHER_ID)]: reply(200, [invite("new@example.com")]),
    });
    const view = render(<InvitesSection orgId={ORG_ID} />);
    view.rerender(<InvitesSection orgId={OTHER_ID} />);
    await screen.findByText("new@example.com");
    oldList.answer(jsonResponse([invite("old@example.com")], 200));
    await later();
    expect(screen.getByText("new@example.com")).toBeTruthy();
  });
});
