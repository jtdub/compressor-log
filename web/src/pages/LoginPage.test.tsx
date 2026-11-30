import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { jsonResponse, ROUTES, setCsrfCookie, stubRoutes } from "../test/http";
import { renderApp } from "../test/render";

const PENDING_FLOWS = [{ id: "verify_email", is_pending: true }];
const CSRF_TEXT = "Your session expired. Reload the page and try again.";

function stubLogin(answer: () => Response) {
  return stubRoutes({
    [ROUTES.login]: answer,
    [ROUTES.health]: () => jsonResponse({ status: "ok" }, 200),
  });
}

async function submit(email: string, password: string) {
  fireEvent.change(await screen.findByLabelText("Email address"), {
    target: { value: email },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: password },
  });
  fireEvent.click(screen.getByRole("button", { name: "Log in" }));
}

describe("LoginPage", () => {
  beforeEach(() => setCsrfCookie("token"));

  afterEach(() => {
    cleanup();
    setCsrfCookie(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("has one h1 and a label for each input", async () => {
    stubLogin(() => jsonResponse({}, 200));
    renderApp("/login");
    expect(await screen.findAllByRole("heading")).toHaveLength(1);
    expect(screen.getByLabelText("Email address")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
  });

  it("goes to the home page after a good login", async () => {
    stubLogin(() => jsonResponse({}, 200));
    renderApp("/login");
    await submit("owner@example.com", "Dive-shop-2026");
    expect(
      await screen.findByRole("heading", { name: "compressor-log" }),
    ).toBeTruthy();
  });

  it("sends the typed credentials and keeps the password out of storage and logs", async () => {
    const logs = (["log", "info", "debug", "warn", "error"] as const).map(
      (method) => vi.spyOn(console, method),
    );
    const stub = stubLogin(() => jsonResponse({}, 200));
    renderApp("/login");
    await submit("owner@example.com", "Dive-shop-2026");
    await screen.findByRole("heading", { name: "compressor-log" });
    const loginRequest = stub.mock.calls
      .map(([request]) => request)
      .find((request) => request.method === "POST");
    expect(await loginRequest?.json()).toEqual({
      email: "owner@example.com",
      password: "Dive-shop-2026",
    });
    expect(localStorage.length + sessionStorage.length).toBe(0);
    expect(JSON.stringify(logs.map((spy) => spy.mock.calls))).not.toContain(
      "Dive-shop-2026",
    );
    expect(document.body.innerHTML).not.toContain("Dive-shop-2026");
  });

  it.each([
    [
      "a wrong password",
      400,
      { errors: [{ message: "Wrong password.", param: "password" }] },
      "Wrong password.",
    ],
    [
      "an error for a field that the form does not show",
      400,
      { errors: [{ message: "Too many attempts.", param: "other" }] },
      "Too many attempts.",
    ],
    [
      "a pending verification",
      401,
      { data: { flows: PENDING_FLOWS } },
      "Verify your email address first. We sent you a new link.",
    ],
    ["a 403 with a JSON body", 403, { detail: "CSRF Failed." }, CSRF_TEXT],
  ])("shows an alert for %s", async (_name, status, body, text) => {
    stubLogin(() => jsonResponse(body, status));
    renderApp("/login");
    await submit("owner@example.com", "wrong");
    expect((await screen.findByRole("alert")).textContent).toBe(text);
    expect(
      screen.queryByRole("heading", { name: "compressor-log" }),
    ).toBeNull();
  });

  it("shows the session text for a 403 with an HTML body", async () => {
    stubLogin(() => new Response("<h1>CSRF failed</h1>", { status: 403 }));
    renderApp("/login");
    await submit("owner@example.com", "wrong");
    expect((await screen.findByRole("alert")).textContent).toBe(CSRF_TEXT);
  });
});
