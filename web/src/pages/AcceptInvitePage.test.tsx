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

type Handler = (request: Request) => Response | Promise<Response>;

const FOUND = () => jsonResponse(LOOKUP, 200);
const ACCEPT_OK = () =>
  jsonResponse({ org_id: "org-1", role: "operator" }, 200);
const NOT_FOUND = () => jsonResponse({ detail: "Not valid." }, 404);
const HTML_403 = () => new Response("<h1>CSRF</h1>", { status: 403 });
const CSRF_403 = () => jsonResponse({ detail: "CSRF Failed: x." }, 403);
const WRONG_403 = () => jsonResponse({ detail: "Log out first." }, 403);
const SLOW_DOWN = () => jsonResponse({ detail: "Slow down." }, 429);
const BAD_GATEWAY = () => new Response("<h1>Bad</h1>", { status: 502 });
const OFFLINE = () => Promise.reject(new TypeError("x"));

function stubInvite(lookup: Handler, accept: Handler = ACCEPT_OK) {
  let accepted = false;
  return stubRoutes({
    [ROUTES.session]: () =>
      accepted ? userSession("diver@example.com") : noSession(),
    [ROUTES.inviteLookup]: lookup,
    [ROUTES.inviteAccept]: async (request) => {
      const response = await accept(request);
      accepted = response.ok;
      return response;
    },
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

  it.each([
    ["a 404", NOT_FOUND, NOT_VALID_TEXT],
    ["an HTML 403", HTML_403, CSRF_TEXT],
    ["a JSON CSRF 403", CSRF_403, CSRF_TEXT],
    ["a 403 of another kind", WRONG_403, "Log out first."],
    ["an HTML 502", BAD_GATEWAY, GENERAL_TEXT],
    ["a network failure", OFFLINE, GENERAL_TEXT],
  ])("shows the right text for %s on accept", async (_name, answer, text) => {
    stubInvite(FOUND, answer);
    await openForm();
    submit();
    expect((await screen.findByRole("alert")).textContent).toBe(text);
  });

  it("shows no form and sends no accept request when the address has an account", async () => {
    const stub = stubInvite(() =>
      jsonResponse({ ...LOOKUP, account_exists: true }, 200),
    );
    renderApp(PATH);
    await screen.findByText("This address already has an account.", {
      exact: false,
    });
    expect(screen.getByText("Blue Hole Divers", { exact: false })).toBeTruthy();
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(callsOf(stub, ROUTES.inviteAccept)).toHaveLength(0);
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
