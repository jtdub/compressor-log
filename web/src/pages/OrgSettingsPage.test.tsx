import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  Link,
  MemoryRouter,
  useLocation,
  useNavigationType,
} from "react-router";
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

function orgBody(overrides: Record<string, unknown> = {}) {
  return {
    id: ORG_ID,
    name: "Blue Hole Divers",
    role: "admin",
    currency: "EUR",
    unit_system: "imperial",
    timezone: "Europe/Malta",
    default_location: "Gozo",
    ...overrides,
  };
}

type Answer = () => Response | Promise<Response>;

function stubOrg(answer: Answer, id = ORG_ID) {
  return stubRoutes({
    [ROUTES.session]: () => userSession("admin@example.com"),
    [`GET /api/v1/orgs/${id}/`]: answer,
  });
}

function renderSettings(path = `/orgs/${ORG_ID}/settings`) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <Link to={`/orgs/${OTHER_ID}/settings`}>go to other</Link>
    </MemoryRouter>,
  );
}

function valueOf(label: string): string | null {
  const term = screen.getByText(label, { selector: "dt" });
  return term.nextElementSibling?.textContent ?? null;
}

describe("OrgSettingsPage", () => {
  beforeEach(() => setCsrfCookie("token"));

  afterEach(() => {
    cleanup();
    setCsrfCookie(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("shows the five values as text", async () => {
    stubOrg(() => jsonResponse(orgBody(), 200));
    renderSettings();
    expect(await screen.findByText("Blue Hole Divers")).toBeTruthy();
    expect(valueOf("Name")).toBe("Blue Hole Divers");
    expect(valueOf("Currency")).toBe("EUR");
    expect(valueOf("Unit system")).toBe("Imperial");
    expect(valueOf("Time zone")).toBe("Europe/Malta");
    expect(valueOf("Default location")).toBe("Gozo");
  });

  it("has one h1 and a link to the home page", async () => {
    stubOrg(() => jsonResponse(orgBody(), 200));
    renderSettings();
    await screen.findByText("Blue Hole Divers");
    expect(screen.getAllByRole("heading")).toHaveLength(1);
    expect(
      screen.getByRole("heading", { level: 1, name: "Organization settings" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Your organizations" })
        .getAttribute("href"),
    ).toBe("/");
  });

  it.each([
    ["metric", "Metric"],
    ["imperial", "Imperial"],
  ])("shows %s as %s", async (value, label) => {
    stubOrg(() => jsonResponse(orgBody({ unit_system: value }), 200));
    renderSettings();
    await screen.findByText("Blue Hole Divers");
    expect(valueOf("Unit system")).toBe(label);
  });

  it.each([
    ["an empty text", ""],
    ["null", null],
  ])("shows Not set for a default location of %s", async (_name, value) => {
    stubOrg(() => jsonResponse(orgBody({ default_location: value }), 200));
    renderSettings();
    await screen.findByText("Blue Hole Divers");
    expect(valueOf("Default location")).toBe("Not set");
  });

  it.each(["admin", "operator"])(
    "shows no edit control and no deactivate button for the role %s",
    async (role) => {
      stubOrg(() => jsonResponse(orgBody({ role }), 200));
      renderSettings();
      await screen.findByText("Blue Hole Divers");
      expect(screen.queryAllByRole("textbox")).toHaveLength(0);
      expect(screen.queryAllByRole("combobox")).toHaveLength(0);
      expect(screen.queryAllByRole("button")).toHaveLength(0);
      expect(screen.queryByText(/deactivate/i)).toBeNull();
    },
  );

  it.each([
    ["owner", true],
    ["admin", true],
    ["operator", false],
  ])("treats the %s role: Members link is %s", async (role, hasLink) => {
    stubOrg(() => jsonResponse(orgBody({ role }), 200));
    renderSettings();
    await vi.waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(""),
    );
    const link = screen.queryByRole("link", { name: "Members" });
    expect(link?.getAttribute("href") ?? null).toBe(
      hasLink ? `/orgs/${ORG_ID}/members` : null,
    );
  });

  it("shows Organization not found for a 404", async () => {
    stubOrg(() => jsonResponse({ detail: "Not found." }, 404));
    renderSettings();
    expect((await screen.findByRole("alert")).textContent).toBe(NOT_FOUND_TEXT);
    expect(screen.queryByText("Name")).toBeNull();
    expect(screen.queryByText(FALLBACK)).toBeNull();
  });

  it("shows Organization not found for an id that is not a UUID", async () => {
    stubRoutes({
      [ROUTES.session]: () => userSession("admin@example.com"),
      "GET /api/v1/orgs/abc/": () =>
        new Response("<h1>Not Found</h1>", {
          status: 404,
          headers: { "Content-Type": "text/html" },
        }),
    });
    renderSettings("/orgs/abc/settings");
    expect((await screen.findByRole("alert")).textContent).toBe(NOT_FOUND_TEXT);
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
  ])("shows the failed request text after %s", async (_name, answer) => {
    stubOrg(answer);
    renderSettings();
    expect((await screen.findByRole("alert")).textContent).toBe(FALLBACK);
    expect(screen.queryByText(NOT_FOUND_TEXT)).toBeNull();
  });

  it("shows a loading text in one status region until the org answers", async () => {
    let answer: (response: Response) => void = () => undefined;
    stubOrg(() => new Promise<Response>((resolve) => (answer = resolve)));
    renderSettings();
    expect((await screen.findByRole("status")).textContent).toBe(
      "Loading the organization.",
    );
    expect(screen.queryByText("Name")).toBeNull();
    answer(jsonResponse(orgBody(), 200));
    await screen.findByText("Blue Hole Divers");
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("loads the org of the new route and drops the old org when the id changes", async () => {
    const stub = stubRoutes({
      [ROUTES.session]: () => userSession("admin@example.com"),
      [`GET /api/v1/orgs/${ORG_ID}/`]: () => jsonResponse(orgBody(), 200),
      [`GET /api/v1/orgs/${OTHER_ID}/`]: () =>
        new Promise<Response>((resolve) =>
          setTimeout(
            () =>
              resolve(
                jsonResponse(
                  orgBody({ id: OTHER_ID, name: "Reef Divers" }),
                  200,
                ),
              ),
            50,
          ),
        ),
    });
    renderSettings();
    await screen.findByText("Blue Hole Divers");
    screen.getByRole("link", { name: "go to other" }).click();
    expect((await screen.findByRole("status")).textContent).toBe(
      "Loading the organization.",
    );
    expect(screen.queryByText("Blue Hole Divers")).toBeNull();
    expect(await screen.findByText("Reef Divers")).toBeTruthy();
    const paths = stub.mock.calls.map(
      ([request]) => new URL(request.url).pathname,
    );
    expect(paths).toContain(`/api/v1/orgs/${OTHER_ID}/`);
  });

  it("keeps the new org when the answer for the old id comes late", async () => {
    let answerOld: (response: Response) => void = () => undefined;
    stubRoutes({
      [ROUTES.session]: () => userSession("admin@example.com"),
      [`GET /api/v1/orgs/${ORG_ID}/`]: () =>
        new Promise<Response>((resolve) => (answerOld = resolve)),
      [`GET /api/v1/orgs/${OTHER_ID}/`]: () =>
        jsonResponse(orgBody({ id: OTHER_ID, name: "Reef Divers" }), 200),
    });
    renderSettings();
    await screen.findByText("Loading the organization.");
    screen.getByRole("link", { name: "go to other" }).click();
    await screen.findByText("Reef Divers");
    answerOld(jsonResponse(orgBody(), 200));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByText("Reef Divers")).toBeTruthy();
    expect(screen.queryByText("Blue Hole Divers")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("sends a visitor without a session to the login page", async () => {
    stubRoutes({ [ROUTES.session]: noSession });
    renderSettings();
    expect(await screen.findByRole("heading", { name: "Log in" })).toBeTruthy();
  });

  it("writes nothing to storage and nothing to the console", async () => {
    const spies = (["log", "warn", "error", "info"] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => undefined),
    );
    stubOrg(() => jsonResponse(orgBody(), 200));
    renderSettings();
    await screen.findByText("Blue Hole Divers");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  });
});

const CSRF_TEXT = "Your session expired. Reload the page and try again.";
const SAVED_TEXT = "The settings are saved.";
const ORG_PATH = `/api/v1/orgs/${ORG_ID}/`;
const OWNER_ORG = orgBody({ role: "owner" });
const CSRF_JSON = () => jsonResponse({ detail: "CSRF Failed: bad." }, 403);
const CSRF_HTML = () =>
  new Response("<h1>Forbidden</h1>", {
    status: 403,
    headers: { "Content-Type": "text/html" },
  });
const NETWORK_ERROR = () => {
  throw new TypeError("Failed to fetch");
};

function Probe() {
  const location = useLocation();
  const type = useNavigationType();
  return <p data-testid="path">{`${location.pathname} ${type}`}</p>;
}

type Handler = () => Response | Promise<Response>;

function stubOwner(extra: Record<string, Handler> = {}) {
  return stubRoutes({
    [ROUTES.session]: () => userSession("owner@example.com"),
    [`GET ${ORG_PATH}`]: () => jsonResponse(OWNER_ORG, 200),
    [ROUTES.health]: () => jsonResponse({ status: "ok" }, 200),
    [ROUTES.config]: () => jsonResponse({ saas_mode: true }, 200),
    [ROUTES.orgs]: () => jsonResponse([], 200),
    ...extra,
  });
}

async function renderOwner() {
  render(
    <MemoryRouter initialEntries={[`/orgs/${ORG_ID}/settings`]}>
      <App />
      <Probe />
      <Link to={`/orgs/${OTHER_ID}/settings`}>go to other</Link>
      <Link to={`/orgs/${ORG_ID}/settings`}>go back</Link>
    </MemoryRouter>,
  );
  await screen.findByLabelText("Name");
}

function typeInto(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function field(label: string) {
  return screen.getByLabelText<HTMLInputElement>(label);
}

function save() {
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
}

function deactivate() {
  fireEvent.click(
    screen.getByRole("button", { name: "Deactivate this organization" }),
  );
}

function requestsOf(stub: ReturnType<typeof stubOwner>, method: string) {
  return stub.mock.calls.filter(([request]) => request.method === method);
}

describe("OrgSettingsPage for the owner", () => {
  beforeEach(() => setCsrfCookie("token"));

  afterEach(() => {
    cleanup();
    setCsrfCookie(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("shows a form with the five values and a Save button", async () => {
    stubOwner();
    await renderOwner();
    expect(field("Name").value).toBe("Blue Hole Divers");
    expect(field("Currency").value).toBe("EUR");
    expect(field("Unit system").value).toBe("imperial");
    expect(field("Time zone").value).toBe("Europe/Malta");
    expect(field("Default location").value).toBe("Gozo");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Metric",
      "Imperial",
    ]);
  });

  it("sends only the changed values with PATCH", async () => {
    const stub = stubOwner({
      [`PATCH ${ORG_PATH}`]: () => jsonResponse(OWNER_ORG, 200),
    });
    await renderOwner();
    typeInto("Name", "Reef Divers");
    typeInto("Unit system", "metric");
    typeInto("Default location", "");
    save();
    await screen.findByText(SAVED_TEXT);
    const [[request]] = requestsOf(stub, "PATCH");
    expect(await request.json()).toEqual({
      name: "Reef Divers",
      unit_system: "metric",
      default_location: "",
    });
    expect(request.headers.get("X-CSRFToken")).toBe("token");
  });

  it("handles three saves in a row and drops the saved text of another visit", async () => {
    const answers = [
      jsonResponse({ ...OWNER_ORG, name: "Reef Divers", currency: "USD" }, 200),
      jsonResponse({ currency: ["Bad currency."] }, 400),
      jsonResponse(OWNER_ORG, 200),
    ];
    const stub = stubOwner({
      [`PATCH ${ORG_PATH}`]: () => answers.shift() as Response,
      [`GET /api/v1/orgs/${OTHER_ID}/`]: () =>
        jsonResponse({ ...OWNER_ORG, id: OTHER_ID, name: "Other" }, 200),
    });
    await renderOwner();
    typeInto("Name", "  reef divers ");
    typeInto("Currency", "usd");
    save();
    expect((await screen.findByRole("status")).textContent).toBe(SAVED_TEXT);
    expect(field("Name").value).toBe("Reef Divers");
    expect(field("Currency").value).toBe("USD");
    typeInto("Name", "Blue Hole Divers");
    typeInto("Currency", "E1");
    save();
    await screen.findByText("Bad currency.");
    expect(screen.getByRole("status").textContent).toBe("");
    typeInto("Currency", "EUR");
    save();
    await screen.findByText(SAVED_TEXT);
    expect(screen.queryByRole("alert")).toBeNull();
    const bodies = await Promise.all(
      requestsOf(stub, "PATCH").map(([request]) => request.json()),
    );
    expect(bodies[1]).toEqual({ name: "Blue Hole Divers", currency: "E1" });
    expect(bodies[2]).toEqual({ name: "Blue Hole Divers", currency: "EUR" });
    fireEvent.click(screen.getByRole("link", { name: "go to other" }));
    await screen.findByDisplayValue("Other");
    fireEvent.click(screen.getByRole("link", { name: "go back" }));
    await screen.findByDisplayValue("Blue Hole Divers");
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it.each([
    ["name", "Name"],
    ["currency", "Currency"],
    ["unit_system", "Unit system"],
    ["timezone", "Time zone"],
    ["default_location", "Default location"],
  ])("shows the 400 error of %s next to its field", async (key, label) => {
    stubOwner({
      [`PATCH ${ORG_PATH}`]: () => jsonResponse({ [key]: ["Bad value."] }, 400),
    });
    await renderOwner();
    save();
    const alert = await screen.findByText("Bad value.");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(field(label).getAttribute("aria-describedby")).toBe(alert.id);
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("shows an error of a field that the form does not show as a form error", async () => {
    stubOwner({
      [`PATCH ${ORG_PATH}`]: () =>
        jsonResponse({ role: ["Not allowed."] }, 400),
    });
    await renderOwner();
    save();
    expect((await screen.findByRole("alert")).textContent).toBe("Not allowed.");
    expect(field("Name").getAttribute("aria-describedby")).toBeNull();
  });

  it.each([
    ["a JSON CSRF 403", CSRF_JSON, CSRF_TEXT],
    ["an HTML 403", CSRF_HTML, CSRF_TEXT],
    ["a 500 answer", () => jsonResponse({}, 500), FALLBACK],
    ["a network error", NETWORK_ERROR, FALLBACK],
  ])("shows the right text for %s on save", async (_name, answer, text) => {
    stubOwner({ [`PATCH ${ORG_PATH}`]: answer });
    await renderOwner();
    save();
    expect((await screen.findByRole("alert")).textContent).toBe(text);
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("sends nothing when the owner cancels the confirmation", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const stub = stubOwner();
    await renderOwner();
    deactivate();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(requestsOf(stub, "DELETE")).toHaveLength(0);
    expect(screen.getByTestId("path").textContent).toContain("/settings");
  });

  it("calls DELETE after the confirmation and replaces the page with the home page", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const stub = stubOwner({
      [`DELETE ${ORG_PATH}`]: () => new Response(null, { status: 204 }),
    });
    await renderOwner();
    deactivate();
    await vi.waitFor(() =>
      expect(screen.getByTestId("path").textContent).toBe("/ REPLACE"),
    );
    expect(confirm.mock.calls[0][0]).toContain("Deactivate this organization?");
    expect(requestsOf(stub, "DELETE")).toHaveLength(1);
    await vi.waitFor(() => {
      const calls = stub.mock.calls.map(
        ([r]) => `${r.method} ${new URL(r.url).pathname}`,
      );
      expect(calls.lastIndexOf(ROUTES.orgs)).toBeGreaterThan(
        calls.indexOf(`DELETE ${ORG_PATH}`),
      );
    });
  });

  it.each([
    ["a 403 answer", () => jsonResponse({ detail: "No." }, 403), FALLBACK],
    ["a 404 answer", () => jsonResponse({ detail: "No." }, 404), FALLBACK],
    ["a 500 answer", () => jsonResponse({}, 500), FALLBACK],
    ["a network error", NETWORK_ERROR, FALLBACK],
    ["a JSON CSRF 403", CSRF_JSON, CSRF_TEXT],
    ["an HTML 403", CSRF_HTML, CSRF_TEXT],
  ])(
    "stays on the page after %s on deactivate",
    async (_name, answer, text) => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      stubOwner({ [`DELETE ${ORG_PATH}`]: answer });
      await renderOwner();
      deactivate();
      expect((await screen.findByRole("alert")).textContent).toBe(text);
      expect(screen.getByTestId("path").textContent).toContain("/settings");
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Save" })
          .disabled,
      ).toBe(false);
    },
  );

  it.each([
    ["Save", `PATCH ${ORG_PATH}`],
    ["Deactivate this organization", `DELETE ${ORG_PATH}`],
  ])("turns both buttons off while %s runs", async (name, route) => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    stubOwner({
      [route]: () => new Promise<Response>(() => undefined),
    });
    await renderOwner();
    fireEvent.click(screen.getByRole("button", { name }));
    const buttons = screen.getAllByRole<HTMLButtonElement>("button");
    await vi.waitFor(() => expect(buttons.every((b) => b.disabled)).toBe(true));
  });
});
