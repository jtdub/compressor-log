import { act, cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  jsonResponse,
  noSession,
  ROUTES,
  setCsrfCookie,
  stubRoutes,
  userSession,
} from "../test/http";
import { renderApp } from "../test/render";

type Handler = (request: Request) => Response | Promise<Response>;

const NO_ORGS = () => jsonResponse([], 200);

function orgBody(name: string, role: string) {
  return {
    id: `id-${name.replaceAll(" ", "-")}`,
    name,
    role,
    currency: "USD",
    unit_system: "metric",
    timezone: "UTC",
    default_location: "",
  };
}

function stubHome(health: Handler, orgs: Handler = NO_ORGS, config?: Handler) {
  return stubRoutes({
    [ROUTES.session]: () => userSession("owner@example.com"),
    [ROUTES.health]: health,
    [ROUTES.orgs]: orgs,
    ...(config ? { [ROUTES.config]: config } : {}),
  });
}

const API_OK = () => jsonResponse({ status: "ok" }, 200);

describe("HomePage", () => {
  beforeEach(() => setCsrfCookie("token"));

  afterEach(() => {
    cleanup();
    setCsrfCookie(null);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("shows the app name, the email address, and the API status", async () => {
    stubHome(() => jsonResponse({ status: "ok" }, 200));
    renderApp("/");
    expect(
      await screen.findByRole("heading", { name: "compressor-log" }),
    ).toBeTruthy();
    expect(screen.getByText("Logged in as owner@example.com")).toBeTruthy();
    expect(await screen.findByText("API: ok")).toBeTruthy();
  });

  it.each([
    ["the API returns 503", () => jsonResponse({ status: "unavailable" }, 503)],
    [
      "the request fails",
      () => {
        throw new TypeError("Failed to fetch");
      },
    ],
  ])("shows API: not available when %s", async (_name, health) => {
    stubHome(health);
    renderApp("/");
    expect(await screen.findByText("API: not available")).toBeTruthy();
  });

  it("shows API: not available when the API does not answer in 5 seconds", async () => {
    vi.useFakeTimers();
    stubHome(
      (request) =>
        new Promise<Response>((_resolve, reject) => {
          request.signal.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );
    renderApp("/");
    await vi.waitFor(() => screen.getByText("API: checking"));
    await act(() => vi.advanceTimersByTimeAsync(4900));
    expect(screen.getByText("API: checking")).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(screen.getByText("API: not available")).toBeTruthy();
  });

  it("calls the logout endpoint and shows the login page for Log out", async () => {
    let loggedIn = true;
    const stub = stubRoutes({
      [ROUTES.session]: () =>
        loggedIn ? userSession("owner@example.com") : noSession(),
      [ROUTES.health]: () => jsonResponse({ status: "ok" }, 200),
      [ROUTES.orgs]: NO_ORGS,
      [ROUTES.logout]: () => {
        loggedIn = false;
        return jsonResponse({}, 401);
      },
    });
    renderApp("/");
    (await screen.findByRole("button", { name: "Log out" })).click();
    expect(await screen.findByRole("heading", { name: "Log in" })).toBeTruthy();
    const calls = stub.mock.calls.map(([request]) => request.method);
    expect(calls.filter((method) => method === "DELETE")).toHaveLength(1);
    expect(screen.queryByText("Logged in as owner@example.com")).toBeNull();
  });

  it.each([
    ["a 500 answer", () => jsonResponse({}, 500)],
    [
      "a network error",
      () => {
        throw new TypeError("Failed to fetch");
      },
    ],
  ])(
    "shows an alert and keeps the user logged in after %s",
    async (_name, answer) => {
      stubRoutes({
        [ROUTES.session]: () => userSession("owner@example.com"),
        [ROUTES.health]: () => jsonResponse({ status: "ok" }, 200),
        [ROUTES.orgs]: NO_ORGS,
        [ROUTES.logout]: answer,
      });
      renderApp("/");
      (await screen.findByRole("button", { name: "Log out" })).click();
      expect((await screen.findByRole("alert")).textContent).toBe(
        "Log out failed. Try again.",
      );
      expect(screen.getByText("Logged in as owner@example.com")).toBeTruthy();
      expect(screen.queryByRole("heading", { name: "Log in" })).toBeNull();
    },
  );

  it("lists each org with the role of the user in it", async () => {
    stubHome(API_OK, () =>
      jsonResponse(
        [
          orgBody("Blue Hole Divers", "owner"),
          orgBody("Reef Divers", "admin"),
          orgBody("Wreck Divers", "operator"),
        ],
        200,
      ),
    );
    renderApp("/");
    const items = await screen.findAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Blue Hole Divers: Owner",
      "Reef Divers: Admin",
      "Wreck Divers: Operator",
    ]);
  });

  it("links each org to the settings page of its id", async () => {
    stubHome(API_OK, () =>
      jsonResponse(
        [orgBody("Blue Hole Divers", "owner"), orgBody("Reef Divers", "admin")],
        200,
      ),
    );
    renderApp("/");
    const blue = await screen.findByRole("link", { name: "Blue Hole Divers" });
    const reef = screen.getByRole("link", { name: "Reef Divers" });
    expect(blue.getAttribute("href")).toBe(
      "/orgs/id-Blue-Hole-Divers/settings",
    );
    expect(reef.getAttribute("href")).toBe("/orgs/id-Reef-Divers/settings");
  });

  it("shows a link to create an org when the user has no org in SaaS mode", async () => {
    stubHome(API_OK, NO_ORGS, () => jsonResponse({ saas_mode: true }, 200));
    renderApp("/");
    const link = await screen.findByRole("link", {
      name: "Create an organization",
    });
    expect(link.getAttribute("href")).toBe("/orgs/new");
    expect(screen.getByRole("status").textContent).toBe(
      "You are not a member of an organization.",
    );
    expect(screen.queryByText(/invite/)).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("shows a link to create an org below the list when the user has orgs in SaaS mode", async () => {
    stubHome(
      API_OK,
      () => jsonResponse([orgBody("Reef Divers", "owner")], 200),
      () => jsonResponse({ saas_mode: true }, 200),
    );
    renderApp("/");
    const link = await screen.findByRole("link", {
      name: "Create an organization",
    });
    expect(link.getAttribute("href")).toBe("/orgs/new");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.queryByText(/invite/)).toBeNull();
  });

  it("shows no link and no invite text when the user has orgs in self-hosted mode", async () => {
    stubHome(
      API_OK,
      () => jsonResponse([orgBody("Reef Divers", "owner")], 200),
      () => jsonResponse({ saas_mode: false }, 200),
    );
    renderApp("/");
    await screen.findByRole("link", { name: "Reef Divers" });
    await screen.findByText("API: ok");
    expect(
      screen.queryByRole("link", { name: "Create an organization" }),
    ).toBeNull();
    expect(screen.queryByText(/invite/)).toBeNull();
  });

  it("shows that an invite is necessary when the user has no org in self-hosted mode", async () => {
    stubHome(API_OK, NO_ORGS, () => jsonResponse({ saas_mode: false }, 200));
    renderApp("/");
    expect(
      await screen.findByText(
        "You need an invite to join an organization. Ask an owner or an admin to send you one.",
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole("link", { name: "Create an organization" }),
    ).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it.each([
    ["a 500 answer", () => jsonResponse({}, 500)],
    [
      "a network error",
      () => {
        throw new TypeError("Failed to fetch");
      },
    ],
  ])("shows an alert and no empty state after %s", async (_name, orgs) => {
    stubHome(API_OK, orgs, () => jsonResponse({ saas_mode: true }, 200));
    renderApp("/");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The request failed. Try again.",
    );
    await screen.findByText("API: ok");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.queryByText(/not a member/)).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByText(/invite/)).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Create an organization" }),
    ).toBeNull();
  });

  it("shows a loading text until the orgs answer", async () => {
    let answer: (response: Response) => void = () => undefined;
    stubHome(
      API_OK,
      () => new Promise<Response>((resolve) => (answer = resolve)),
    );
    renderApp("/");
    await screen.findByText("API: ok");
    expect(screen.getByRole("status").textContent).toBe(
      "Loading your organizations.",
    );
    answer(jsonResponse([], 200));
    expect(
      await screen.findByText("You are not a member of an organization."),
    ).toBeTruthy();
  });
});
