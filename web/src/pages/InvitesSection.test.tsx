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
const REVOKED_TEXT = "You revoked the invite.";
const RESENT_TEXT = "You sent the invite again.";
const CLOSED_TEXT = "This invite is not open any more.";
const confirmText = (email: string) =>
  `Revoke the invite for ${email}? The person cannot use the link.`;
const MEMBER_TEXT = "This address belongs to a member of the organization.";
const TABLE = { name: "Open invites" };
const ROW = "owner@example.com2026-12-07RevokeSend again";
process.env.TZ = "Pacific/Kiritimati";

type Handler = (request: Request) => Response | Promise<Response>;

function reply(status: number, body: unknown = {}) {
  return () => jsonResponse(body, status);
}

const noContent = () => new Response(null, { status: 204 });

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
const one = (method: string, id: string, suffix = "", org = ORG_ID) =>
  `${method} /api/v1/orgs/${org}/invites/${encodeURIComponent(id)}/${suffix}`;
const rowOf = (email: string) =>
  within(screen.getByRole("table", TABLE))
    .getAllByRole("row")
    .find((row) => row.textContent?.includes(email))!;
const press = (name: string, email: string) =>
  fireEvent.click(screen.getByRole("button", { name: `${name} ${email}` }));
const called = (stub: ReturnType<typeof stubInvites>, method: string) =>
  stub.mock.calls.filter(([request]) => request.method === method).length;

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
  let confirm: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    setCsrfCookie("token");
    confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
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
    ).toEqual([
      "Email:col",
      "Role:col",
      "Invited by:col",
      "Expires (UTC):col",
      "Actions:col",
    ]);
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
  it.each(["owner", "admin"])(
    "gives each row of the %s viewer two buttons that name the address",
    async (role) => {
      await renderMembers(role, {
        [at("GET")]: reply(200, [
          invite("a@example.com"),
          invite("b@example.com"),
        ]),
      });
      const buttons = (email: string) =>
        within(rowOf(email))
          .getAllByRole("button")
          .map((button) => [
            button.textContent,
            button.getAttribute("aria-label"),
          ]);
      expect(buttons("a@example.com")).toEqual([
        ["Revoke", "Revoke a@example.com"],
        ["Send again", "Send again a@example.com"],
      ]);
      expect(buttons("b@example.com")[0][1]).toBe("Revoke b@example.com");
    },
  );

  it("revokes after the confirm, removes only that row, and says so", async () => {
    const stub = await renderMembers("owner", {
      [at("GET")]: reply(200, [
        invite("a@example.com"),
        invite("b@example.com"),
      ]),
      [one("DELETE", "id-b@example.com-operator")]: noContent,
    });
    press("Revoke", "b@example.com");
    await screen.findByText(REVOKED_TEXT);
    expect(confirm).toHaveBeenCalledWith(confirmText("b@example.com"));
    expect(rows()).toEqual([`a@example.comOperator${ROW}`]);
    expect(called(stub, "DELETE")).toBe(1);
  });

  it("sends nothing and keeps the row when the person cancels the confirm", async () => {
    confirm.mockReturnValue(false);
    const stub = await renderMembers("owner", {
      [at("GET")]: reply(200, [invite("a@example.com")]),
    });
    press("Revoke", "a@example.com");
    await later();
    expect(called(stub, "DELETE")).toBe(0);
    expect(rows()).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(status().textContent).toBe("");
  });

  it("sends again without a confirm, then reloads the row and says so", async () => {
    const lists = [
      [invite("a@example.com")],
      [
        {
          ...invite("a@example.com"),
          invited_by_email: "admin@example.com",
          expires_at: "2026-12-20T10:00:00Z",
        },
      ],
    ];
    const stub = await renderMembers("admin", {
      [at("GET")]: () => jsonResponse(lists.shift() ?? lists[0], 200),
      [one("POST", "id-a@example.com-operator", "resend/")]: noContent,
    });
    press("Send again", "a@example.com");
    await screen.findByText(RESENT_TEXT);
    expect(confirm).not.toHaveBeenCalled();
    expect(rows()).toEqual([
      "a@example.comOperatoradmin@example.com2026-12-20RevokeSend again",
    ]);
    expect(called(stub, "POST")).toBe(1);
  });

  it("marks the buttons of the busy row aria-disabled and sends one request", async () => {
    const del = held();
    const stub = await renderMembers("owner", {
      [at("GET")]: reply(200, [
        invite("a@example.com"),
        invite("b@example.com"),
      ]),
      [one("DELETE", "id-a@example.com-operator")]: del.handler,
    });
    press("Revoke", "a@example.com");
    const busyButtons = within(rowOf("a@example.com")).getAllByRole(
      "button",
    ) as HTMLButtonElement[];
    await vi.waitFor(() =>
      expect(busyButtons[1].getAttribute("aria-disabled")).toBe("true"),
    );
    expect(busyButtons.map((button) => button.disabled)).toEqual([
      false,
      false,
    ]);
    expect(busyButtons[0].getAttribute("aria-disabled")).toBe("true");
    const otherButton = within(rowOf("b@example.com")).getAllByRole(
      "button",
    )[0];
    expect(otherButton.getAttribute("aria-disabled")).toBe("false");
    press("Revoke", "a@example.com");
    press("Send again", "a@example.com");
    await later();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(called(stub, "DELETE")).toBe(1);
    expect(called(stub, "POST")).toBe(0);
    del.answer(noContent());
    await screen.findByText(REVOKED_TEXT);
  });

  const FAILURES: [string, Handler, string][] = [
    ["a 500 answer", reply(500), FALLBACK],
    [
      "a CSRF 403 answer",
      reply(403, { detail: "CSRF Failed: bad." }),
      CSRF_TEXT,
    ],
    ["a network error", networkError, FALLBACK],
    ["a 429 answer", reply(429, { detail: "Throttled." }), LIMIT_TEXT],
  ];
  it.each(
    ["Revoke", "Send again"].flatMap((name) =>
      FAILURES.filter(
        ([, , text]) => name === "Send again" || text !== LIMIT_TEXT,
      ).map(
        ([failure, answer, text]) => [name, failure, answer, text] as const,
      ),
    ),
  )(
    "shows the error of %s next to the row for %s",
    async (name, _failure, answer, text) => {
      const route =
        name === "Revoke"
          ? one("DELETE", "id-a@example.com-operator")
          : one("POST", "id-a@example.com-operator", "resend/");
      await renderMembers("owner", {
        [at("GET")]: reply(200, [
          invite("a@example.com"),
          invite("b@example.com"),
        ]),
        [route]: answer,
      });
      press(name, "a@example.com");
      const alert = await within(rowOf("a@example.com")).findByRole("alert");
      expect(alert.textContent).toBe(text);
      expect(within(rowOf("b@example.com")).queryByRole("alert")).toBeNull();
      expect(rows()).toHaveLength(2);
      expect(status().textContent).toBe("");
    },
  );

  it("clears the old success text and the row error at the next request", async () => {
    const answers = [noContent, reply(500), noContent];
    await renderMembers("owner", {
      [at("GET")]: reply(200, [invite("a@example.com")]),
      [one("POST", "id-a@example.com-operator", "resend/")]: () =>
        answers.shift()!(),
    });
    press("Send again", "a@example.com");
    await screen.findByText(RESENT_TEXT);
    press("Send again", "a@example.com");
    await within(rowOf("a@example.com")).findByRole("alert");
    expect(status().textContent).toBe("");
    press("Send again", "a@example.com");
    await screen.findByText(RESENT_TEXT);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["Revoke", "DELETE", ""],
    ["Send again", "POST", "resend/"],
  ])(
    "treats a 404 answer of %s as a closed invite and reloads the list",
    async (name, method, suffix) => {
      const lists = [
        [invite("a@example.com"), invite("b@example.com")],
        [invite("b@example.com")],
      ];
      await renderMembers("owner", {
        [at("GET")]: () => jsonResponse(lists.shift() ?? lists[0], 200),
        [one(method, "id-a@example.com-operator", suffix)]: reply(404, {
          detail: "Not found.",
        }),
      });
      press(name, "a@example.com");
      await screen.findByText(CLOSED_TEXT);
      await vi.waitFor(() =>
        expect(rows()).toEqual([`b@example.comOperator${ROW}`]),
      );
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );

  it("drops late answers of the old org for a revoke and a send again", async () => {
    const del = held();
    const resend = held();
    stubInvites("owner", {
      [at("GET")]: reply(200, [
        invite("a@example.com"),
        invite("b@example.com"),
      ]),
      [one("DELETE", "id-a@example.com-operator")]: del.handler,
      [one("POST", "id-b@example.com-operator", "resend/")]: resend.handler,
      [at("GET", OTHER_ID)]: reply(200, [invite("new@example.com")]),
    });
    const view = render(<InvitesSection orgId={ORG_ID} />);
    await screen.findByText("a@example.com");
    press("Revoke", "a@example.com");
    press("Send again", "b@example.com");
    view.rerender(<InvitesSection orgId={OTHER_ID} />);
    await screen.findByText("new@example.com");
    del.answer(noContent());
    resend.answer(noContent());
    await later();
    expect(rows()).toEqual([`new@example.comOperator${ROW}`]);
    expect(status().textContent).toBe("");
  });

  it("keeps the old rows when the reload after a send again fails", async () => {
    const answers = [reply(200, [invite("a@example.com")]), reply(500)];
    await renderMembers("owner", {
      [at("GET")]: () => answers.shift()!(),
      [one("POST", "id-a@example.com-operator", "resend/")]: noContent,
    });
    press("Send again", "a@example.com");
    await screen.findByText(RESENT_TEXT);
    await later();
    expect(rows()).toEqual([`a@example.comOperator${ROW}`]);
    expect(screen.queryByText(EMPTY_TEXT)).toBeNull();
  });

  it("drops a late reload answer of the old org", async () => {
    const reload = held();
    const answers = [reply(200, [invite("a@example.com")]), reload.handler];
    stubInvites("owner", {
      [at("GET")]: () => answers.shift()!(),
      [one("POST", "id-a@example.com-operator", "resend/")]: noContent,
      [at("GET", OTHER_ID)]: reply(200, [invite("new@example.com")]),
    });
    const view = render(<InvitesSection orgId={ORG_ID} />);
    await screen.findByText("a@example.com");
    press("Send again", "a@example.com");
    await screen.findByText(RESENT_TEXT);
    view.rerender(<InvitesSection orgId={OTHER_ID} />);
    await screen.findByText("new@example.com");
    reload.answer(jsonResponse([invite("old@example.com")], 200));
    await later();
    expect(rows()).toEqual([`new@example.comOperator${ROW}`]);
  });
});
