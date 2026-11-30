import { cleanup, render, screen } from "@testing-library/react";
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

  it.each(["owner", "admin", "operator"])(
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
