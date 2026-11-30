import { act, cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderApp } from "./test/render";
import {
  jsonResponse,
  noSession,
  ROUTES,
  stubRoutes,
  userSession,
} from "./test/http";

function stubHome(health: (request: Request) => Response | Promise<Response>) {
  return stubRoutes({
    [ROUTES.session]: () => userSession("owner@example.com"),
    [ROUTES.health]: health,
  });
}

describe("App", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("shows the login page to an anonymous visitor of /", async () => {
    stubRoutes({ [ROUTES.session]: noSession });
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "Log in" })).toBeTruthy();
  });

  it("shows the app name", async () => {
    stubHome(() => new Promise<Response>(() => {}));
    renderApp("/");
    expect(
      await screen.findByRole("heading", { name: "compressor-log" }),
    ).toBeTruthy();
    expect(screen.getByText("API: checking")).toBeTruthy();
  });

  it("shows API: ok when the health request succeeds", async () => {
    stubHome(async () => jsonResponse({ status: "ok" }, 200));
    renderApp("/");
    expect(await screen.findByText("API: ok")).toBeTruthy();
  });

  it("shows API: not available when the API returns 503", async () => {
    stubHome(async () => jsonResponse({ status: "unavailable" }, 503));
    renderApp("/");
    expect(await screen.findByText("API: not available")).toBeTruthy();
  });

  it("shows API: not available when the request fails", async () => {
    stubHome(async () => {
      throw new TypeError("Failed to fetch");
    });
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
});
