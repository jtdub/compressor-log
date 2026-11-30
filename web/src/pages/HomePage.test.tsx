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

function stubHome(health: (request: Request) => Response | Promise<Response>) {
  return stubRoutes({
    [ROUTES.session]: () => userSession("owner@example.com"),
    [ROUTES.health]: health,
  });
}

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
});
