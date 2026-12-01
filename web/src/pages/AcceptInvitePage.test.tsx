import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryRouter, useNavigate } from "react-router";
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
import { renderApp } from "../test/render";

const TOKEN = "tok_en-1";
const PATH = `/accept-invite/${TOKEN}`;
const PASSWORD = "Str0ng-pass-phrase";
const NOT_VALID_TEXT =
  "This invite is not valid. Ask the person who invited you to send a new invite.";
const CSRF_TEXT = "Your session expired. Reload the page and try again.";
const GENERAL_TEXT = "The request failed. Try again.";
const LOOKUP = {
  org_name: "Blue Hole Divers",
  email: "diver@example.com",
  role: "operator",
  account_exists: false,
};
const ORG = { id: "org-1", name: "Blue Hole Divers", role: "operator" };
const OTHER = "other@example.com";
const LOGIN_LINK = `/login?next=${PATH}`;
const WRONG_TEXT = `You are logged in with a different email address. Log out to accept the invite for ${LOOKUP.email}.`;

type Viewer = { email: string | null };

type Handler = (request: Request) => Response | Promise<Response>;

const FOUND = () => jsonResponse(LOOKUP, 200);
const ACCEPT_OK = () =>
  jsonResponse({ org_id: "org-1", role: "operator" }, 200);
const HAS_ACCOUNT = () =>
  jsonResponse({ ...LOOKUP, account_exists: true }, 200);
const LOGGED_OUT = () => noSession();
const NOT_FOUND = () => jsonResponse({ detail: "Not valid." }, 404);
const HTML_403 = () => new Response("<h1>CSRF</h1>", { status: 403 });
const CSRF_403 = () => jsonResponse({ detail: "CSRF Failed: x." }, 403);
const WRONG_403 = () => jsonResponse({ detail: "Log out first." }, 403);
const DENIED = (code: string) => () =>
  jsonResponse({ detail: `Denied: ${code}.`, code }, 403);
const SLOW_DOWN = () => jsonResponse({ detail: "Slow down." }, 429);
const BAD_GATEWAY = () => new Response("<h1>Bad</h1>", { status: 502 });
const OFFLINE = () => Promise.reject(new TypeError("x"));

function stubInvite(
  lookup: Handler,
  accept: Handler = ACCEPT_OK,
  viewer: Viewer = { email: null },
  logout: Handler = LOGGED_OUT,
) {
  return stubRoutes({
    [ROUTES.session]: () =>
      viewer.email ? userSession(viewer.email) : noSession(),
    [ROUTES.inviteLookup]: lookup,
    [ROUTES.inviteAccept]: async (request) => {
      const response = await accept(request);
      if (response.ok) {
        viewer.email ??= LOOKUP.email;
      }
      return response;
    },
    [ROUTES.logout]: async (request) => {
      const response = await logout(request);
      if (response.status === 401) {
        viewer.email = null;
      }
      return response;
    },
    [ROUTES.login]: () => {
      viewer.email = LOOKUP.email;
      return jsonResponse({}, 200);
    },
    [ROUTES.config]: () => jsonResponse({ saas_mode: true }, 200),
    [ROUTES.health]: () => jsonResponse({ status: "ok" }, 200),
    [ROUTES.orgs]: () => jsonResponse([ORG], 200),
  });
}

function keyOf(request: Request) {
  return `${request.method} ${new URL(request.url).pathname}`;
}

function callsOf(stub: ReturnType<typeof stubInvite>, key: string) {
  return stub.mock.calls
    .map(([request]) => request)
    .filter((request) => keyOf(request) === key);
}

function deferred() {
  let resolve: (response: Response) => void = () => {};
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function submit() {
  fireEvent.click(screen.getByRole("button", { name: "Accept invite" }));
}

function fillForm(password = PASSWORD) {
  const values = {
    "First name": "Dana",
    "Last name": "Diver",
    Password: password,
  };
  Object.entries(values).forEach(([label, value]) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } }),
  );
}

async function openForm(password = PASSWORD) {
  renderApp(PATH);
  await screen.findByRole("button", { name: "Accept invite" });
  fillForm(password);
}

async function expectFocusOnHeading() {
  const heading = screen.getByRole("heading", { level: 1 });
  await waitFor(() => expect(document.activeElement).toBe(heading));
}

function errorTextOf(label: string) {
  const id = screen.getByLabelText(label).getAttribute("aria-describedby");
  return document.getElementById(id ?? "none")?.textContent;
}

function Navigation({ to }: { to: string }) {
  const navigate = useNavigate();
  return (
    <>
      <button onClick={() => navigate(-1)}>Back</button>
      <button onClick={() => navigate(to)}>Other token</button>
    </>
  );
}

describe("AcceptInvitePage", () => {
  beforeEach(() => setCsrfCookie("token"));

  afterEach(() => {
    cleanup();
    setCsrfCookie(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("shows the invite, accepts it, refreshes the session, and replaces the page with the home page", async () => {
    const logs = (["log", "info", "debug", "warn", "error"] as const).map(
      (method) => vi.spyOn(console, method),
    );
    const stub = stubInvite(FOUND);
    render(
      <StrictMode>
        <MemoryRouter initialEntries={["/elsewhere", PATH]} initialIndex={1}>
          <Navigation to="/" />
          <App />
        </MemoryRouter>
      </StrictMode>,
    );
    expect(screen.getByRole("status").textContent).toBe(
      "The app checks your invite.",
    );
    await screen.findByRole("button", { name: "Accept invite" });
    await expectFocusOnHeading();
    ["Blue Hole Divers", "diver@example.com", "Operator"].forEach((text) =>
      expect(screen.getByText(text, { exact: false })).toBeTruthy(),
    );
    const completes = ["First name", "Last name", "Password"].map((label) =>
      screen.getByLabelText(label).getAttribute("autocomplete"),
    );
    expect(completes).toEqual(["given-name", "family-name", "new-password"]);

    fillForm();
    submit();
    expect(
      await screen.findByText("Logged in as diver@example.com"),
    ).toBeTruthy();
    expect(
      await screen.findByRole("link", { name: "Blue Hole Divers" }),
    ).toBeTruthy();

    expect(callsOf(stub, ROUTES.inviteLookup)).toHaveLength(1);
    const [accept] = callsOf(stub, ROUTES.inviteAccept);
    expect(await accept.json()).toEqual({
      token: TOKEN,
      password: PASSWORD,
      first_name: "Dana",
      last_name: "Diver",
    });
    expect(accept.headers.get("X-CSRFToken")).toBe("token");
    const order = stub.mock.calls.map(([request]) => keyOf(request));
    const acceptAt = order.indexOf(ROUTES.inviteAccept);
    const refreshAt = order.indexOf(ROUTES.session, acceptAt);
    expect(refreshAt).toBeGreaterThan(acceptAt);
    expect(order.indexOf(ROUTES.orgs)).toBeGreaterThan(refreshAt);

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByText("Logged in as diver@example.com")).toBeNull();
    expect(screen.queryByText("Accept your invite")).toBeNull();
    expect(callsOf(stub, ROUTES.inviteLookup)).toHaveLength(1);

    const written = JSON.stringify(logs.map((spy) => spy.mock.calls));
    expect(written).not.toContain(PASSWORD);
    expect(written).not.toContain(TOKEN);
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it("shows the password error next to the field and the other errors where they belong", async () => {
    const errors = {
      password: ["This password is too short."],
      first_name: ["Enter a shorter name."],
      token: ["Token is bad."],
    };
    stubInvite(FOUND, () => jsonResponse(errors, 400));
    await openForm("short");
    submit();
    await waitFor(() =>
      expect(errorTextOf("Password")).toBe("This password is too short."),
    );
    expect(errorTextOf("First name")).toBe("Enter a shorter name.");
    const alerts = screen
      .getAllByRole("alert")
      .map((alert) => alert.textContent);
    expect(alerts).toContain("Token is bad.");
    const button = screen.getByRole("button", { name: "Accept invite" });
    expect(button.getAttribute("aria-disabled")).toBe("false");
  });

  it.each([
    [
      "a 400 on the same field",
      () => jsonResponse({ password: ["Still short."] }, 400),
      "Still short.",
    ],
    [
      "a 400 on another field",
      () => jsonResponse({ first_name: ["Enter a shorter name."] }, 400),
      "Enter a shorter name.",
    ],
    ["a CSRF 403", CSRF_403, CSRF_TEXT],
    ["a network failure", OFFLINE, GENERAL_TEXT],
  ])(
    "keeps the old error until the answer comes, then replaces it after %s",
    async (_name, answer, text) => {
      const second = deferred();
      let calls = 0;
      stubInvite(FOUND, () =>
        ++calls === 1
          ? jsonResponse({ password: ["Too short."] }, 400)
          : second.promise.then(() => answer()),
      );
      await openForm("short");
      submit();
      await screen.findByText("Too short.");
      submit();
      await waitFor(() => expect(calls).toBe(2));
      expect(screen.getByText("Too short.")).toBeTruthy();
      await act(async () => second.resolve(new Response()));
      expect(await screen.findByText(text)).toBeTruthy();
      expect(screen.queryByText("Too short.")).toBeNull();
    },
  );

  it.each([
    ["a 404", NOT_FOUND, NOT_VALID_TEXT],
    ["a 429", SLOW_DOWN, "Slow down."],
    ["a network failure", OFFLINE, GENERAL_TEXT],
  ])("shows no form for %s on the lookup", async (_name, answer, text) => {
    stubInvite(answer);
    renderApp(PATH);
    expect((await screen.findByRole("alert")).textContent).toBe(text);
    expect(screen.queryByLabelText("Password")).toBeNull();
    await expectFocusOnHeading();
  });

  it("keeps the focus on the button and sends one accept request for two clicks", async () => {
    const answer = deferred();
    const stub = stubInvite(FOUND, () => answer.promise);
    await openForm();
    const button = screen.getByRole("button", { name: "Accept invite" });
    button.focus();
    fireEvent.click(button);
    await waitFor(() =>
      expect(button.getAttribute("aria-disabled")).toBe("true"),
    );
    fireEvent.click(button);
    expect((button as HTMLButtonElement).disabled).toBe(false);
    expect(document.activeElement).toBe(button);
    await act(async () => answer.resolve(ACCEPT_OK()));
    await screen.findByText("Logged in as diver@example.com");
    expect(callsOf(stub, ROUTES.inviteAccept)).toHaveLength(1);
  });

  describe.each([
    [
      "the form",
      FOUND,
      null,
      async () => {
        await openForm();
        submit();
      },
    ],
    [
      "Accept",
      HAS_ACCOUNT,
      LOOKUP.email,
      async () => {
        renderApp(PATH);
        fireEvent.click(await screen.findByRole("button", { name: "Accept" }));
      },
    ],
  ])("the answer to %s", (_mode, lookup, email, send) => {
    it.each([
      ["a 404", NOT_FOUND, NOT_VALID_TEXT],
      ["an HTML 403", HTML_403, CSRF_TEXT],
      ["a JSON CSRF 403", CSRF_403, CSRF_TEXT],
      ["a 403 of another kind", WRONG_403, "Log out first."],
      ["an HTML 502", BAD_GATEWAY, GENERAL_TEXT],
      ["a network failure", OFFLINE, GENERAL_TEXT],
    ])("shows the right text for %s", async (_name, answer, text) => {
      stubInvite(lookup, answer, { email });
      await send();
      expect((await screen.findByRole("alert")).textContent).toBe(text);
    });
  });

  it("shows a login link for an address that has an account, and Accept after the login", async () => {
    const stub = stubInvite(HAS_ACCOUNT);
    renderApp(PATH);
    await screen.findByText("This address already has an account.", {
      exact: false,
    });
    expect(screen.getByText("Blue Hole Divers", { exact: false })).toBeTruthy();
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    await expectFocusOnHeading();
    const link = screen.getByRole("link", { name: "Log in" });
    expect(link.getAttribute("href")).toBe(LOGIN_LINK);
    expect(callsOf(stub, ROUTES.inviteAccept)).toHaveLength(0);

    fireEvent.click(link);
    fireEvent.change(await screen.findByLabelText("Email address"), {
      target: { value: LOOKUP.email },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: PASSWORD },
    });
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByRole("button", { name: "Accept" })).toBeTruthy();
    expect(callsOf(stub, ROUTES.inviteAccept)).toHaveLength(0);
  });

  it.each([LOOKUP.email, "Diver@Example.com"])(
    "accepts with the token only for the logged-in %s, refreshes, and replaces the page",
    async (email) => {
      const stub = stubInvite(HAS_ACCOUNT, ACCEPT_OK, { email });
      render(
        <MemoryRouter initialEntries={["/elsewhere", PATH]} initialIndex={1}>
          <Navigation to="/" />
          <App />
        </MemoryRouter>,
      );
      fireEvent.click(await screen.findByRole("button", { name: "Accept" }));
      expect(
        await screen.findByRole("link", { name: "Blue Hole Divers" }),
      ).toBeTruthy();
      const [accept] = callsOf(stub, ROUTES.inviteAccept);
      expect(await accept.json()).toEqual({ token: TOKEN });
      expect(accept.headers.get("X-CSRFToken")).toBe("token");
      const order = stub.mock.calls.map(([request]) => keyOf(request));
      const acceptAt = order.indexOf(ROUTES.inviteAccept);
      const refreshAt = order.indexOf(ROUTES.session, acceptAt);
      expect(refreshAt).toBeGreaterThan(acceptAt);
      expect(order.indexOf(ROUTES.orgs)).toBeGreaterThan(refreshAt);
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      expect(screen.queryByText("Accept your invite")).toBeNull();
      expect(localStorage.length + sessionStorage.length).toBe(0);
    },
  );

  it.each([
    ["no account", FOUND],
    ["an account", HAS_ACCOUNT],
  ])(
    "names the invited address for another login when the address has %s, and logs out on request",
    async (_name, lookup) => {
      const stub = stubInvite(lookup, ACCEPT_OK, { email: OTHER });
      renderApp(PATH);
      await screen.findByText(WRONG_TEXT);
      expect(screen.queryByLabelText("Password")).toBeNull();
      expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
      expect(callsOf(stub, ROUTES.logout)).toHaveLength(0);
      expect(callsOf(stub, ROUTES.inviteAccept)).toHaveLength(0);

      const logout = screen.getByRole("button", { name: "Log out" });
      logout.focus();
      fireEvent.click(logout);
      await waitFor(() => expect(screen.queryByText(WRONG_TEXT)).toBeNull());
      expect(callsOf(stub, ROUTES.logout)).toHaveLength(1);
      const next = lookup === FOUND ? "Accept invite" : "Log in";
      expect(
        screen.getByRole(lookup === FOUND ? "button" : "link", { name: next }),
      ).toBeTruthy();
      await expectFocusOnHeading();
    },
  );

  it("shows no action until the session check ends", async () => {
    const session = deferred();
    const stub = stubInvite(HAS_ACCOUNT, ACCEPT_OK, { email: LOOKUP.email });
    const answer = stub.getMockImplementation();
    stub.mockImplementation(async (request) =>
      keyOf(request) === ROUTES.session
        ? session.promise
        : (answer as Handler)(request),
    );
    renderApp(PATH);
    await waitFor(() =>
      expect(callsOf(stub, ROUTES.inviteLookup)).toHaveLength(1),
    );
    expect(screen.getByRole("status").textContent).toBe(
      "The app checks your invite.",
    );
    expect(screen.queryByRole("link", { name: "Log in" })).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    await act(async () => session.resolve(userSession(LOOKUP.email)));
    expect(await screen.findByRole("button", { name: "Accept" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it.each([
    ["login_required", null, "link", "Log in"],
    ["wrong_account", OTHER, "button", "Log out"],
  ])(
    "shows the %s page when accept refuses and the session differs",
    async (code, email, role, name) => {
      const viewer: Viewer = { email: LOOKUP.email };
      stubInvite(
        HAS_ACCOUNT,
        () => {
          viewer.email = email;
          return DENIED(code)();
        },
        viewer,
      );
      renderApp(PATH);
      fireEvent.click(await screen.findByRole("button", { name: "Accept" }));
      expect(await screen.findByRole(role, { name })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    },
  );

  it("keeps the busy guard on Accept and on Log out", async () => {
    const accepting = deferred();
    const loggingOut = deferred();
    const viewer: Viewer = { email: LOOKUP.email };
    const stub = stubInvite(
      HAS_ACCOUNT,
      () => accepting.promise,
      viewer,
      () => loggingOut.promise,
    );
    renderApp(PATH);
    const accept = await screen.findByRole("button", { name: "Accept" });
    fireEvent.click(accept);
    await waitFor(() =>
      expect(accept.getAttribute("aria-disabled")).toBe("true"),
    );
    fireEvent.click(accept);
    expect((accept as HTMLButtonElement).disabled).toBe(false);
    viewer.email = OTHER;
    await act(async () => accepting.resolve(DENIED("wrong_account")()));
    const logout = await screen.findByRole("button", { name: "Log out" });
    fireEvent.click(logout);
    await waitFor(() =>
      expect(logout.getAttribute("aria-disabled")).toBe("true"),
    );
    fireEvent.click(logout);
    expect((logout as HTMLButtonElement).disabled).toBe(false);
    await act(async () => loggingOut.resolve(noSession()));
    expect(callsOf(stub, ROUTES.inviteAccept)).toHaveLength(1);
    expect(callsOf(stub, ROUTES.logout)).toHaveLength(1);
  });

  it("shows a text when the log out fails", async () => {
    stubInvite(HAS_ACCOUNT, ACCEPT_OK, { email: OTHER }, () => OFFLINE());
    renderApp(PATH);
    fireEvent.click(await screen.findByRole("button", { name: "Log out" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Log out failed. Try again.",
    );
    expect(screen.getByText(WRONG_TEXT)).toBeTruthy();
  });

  it("looks up the new token and ignores the late answer of the old token", async () => {
    const first = deferred();
    const stub = stubInvite(async (request) => {
      const { token } = await request.json();
      const second = { ...LOOKUP, org_name: "Second Org" };
      return token === "first" ? first.promise : jsonResponse(second, 200);
    });
    render(
      <MemoryRouter initialEntries={["/accept-invite/first"]}>
        <Navigation to="/accept-invite/second" />
        <App />
      </MemoryRouter>,
    );
    await waitFor(() =>
      expect(callsOf(stub, ROUTES.inviteLookup)).toHaveLength(1),
    );
    fireEvent.click(screen.getByRole("button", { name: "Other token" }));
    await screen.findByText("Second Org", { exact: false });
    const late = { ...LOOKUP, org_name: "First Org" };
    await act(async () => first.resolve(jsonResponse(late, 200)));
    expect(screen.queryByText("First Org", { exact: false })).toBeNull();
    expect(callsOf(stub, ROUTES.inviteLookup)).toHaveLength(2);
  });
});
