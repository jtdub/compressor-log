import { cleanup, fireEvent, screen } from "@testing-library/react";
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

const PENDING_FLOWS = [{ id: "verify_email", is_pending: true }];
const CSRF_TEXT = "Your session expired. Reload the page and try again.";
const PASSWORD = "Dive-shop-2026";

function stubSignup(
  answer: () => Response,
  { saasMode = true, loggedIn = false } = {},
) {
  return stubRoutes({
    [ROUTES.session]: () =>
      loggedIn ? userSession("owner@example.com") : noSession(),
    [ROUTES.config]: () => jsonResponse({ saas_mode: saasMode }, 200),
    [ROUTES.signup]: answer,
    [ROUTES.health]: () => jsonResponse({ status: "ok" }, 200),
  });
}

async function submit(email = "new@example.com", password = PASSWORD) {
  fireEvent.change(await screen.findByLabelText("Email address"), {
    target: { value: email },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: password },
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign up" }));
}

describe("SignupPage", () => {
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
    stubSignup(() => jsonResponse({}, 401));
    renderApp("/signup");
    expect(await screen.findByLabelText("Email address")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(screen.getAllByRole("heading")).toHaveLength(1);
  });

  it("shows Sign-up is closed and no form when saas_mode is false", async () => {
    stubSignup(() => jsonResponse({}, 401), { saasMode: false });
    renderApp("/signup");
    expect(await screen.findByText("Sign-up is closed")).toBeTruthy();
    expect(screen.queryByLabelText("Email address")).toBeNull();
    expect(screen.getAllByRole("heading")).toHaveLength(1);
  });

  it.each([
    [
      "a network failure",
      () => {
        throw new TypeError("Failed to fetch");
      },
    ],
    ["a 500 answer", () => jsonResponse({ detail: "Server error." }, 500)],
  ])(
    "shows Sign-up is closed after %s of the config request",
    async (_name, answer) => {
      stubRoutes({ [ROUTES.session]: noSession, [ROUTES.config]: answer });
      renderApp("/signup");
      expect(await screen.findByText("Sign-up is closed")).toBeTruthy();
      expect(screen.queryByLabelText("Email address")).toBeNull();
    },
  );

  it("shows Check your email for the 401 answer with the pending flow", async () => {
    const logs = (["log", "info", "debug", "warn", "error"] as const).map(
      (method) => vi.spyOn(console, method),
    );
    const stub = stubSignup(() =>
      jsonResponse({ data: { flows: PENDING_FLOWS } }, 401),
    );
    renderApp("/signup");
    await submit();
    expect(await screen.findByText("Check your email")).toBeTruthy();
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(
      screen.queryByRole("heading", { name: "compressor-log" }),
    ).toBeNull();
    const signupRequest = stub.mock.calls
      .map(([request]) => request)
      .find((request) => request.method === "POST");
    expect(await signupRequest?.json()).toEqual({
      email: "new@example.com",
      password: PASSWORD,
    });
    expect(signupRequest?.headers.get("X-CSRFToken")).toBe("token");
    expect(localStorage.length + sessionStorage.length).toBe(0);
    expect(JSON.stringify(logs.map((spy) => spy.mock.calls))).not.toContain(
      PASSWORD,
    );
    expect(document.body.innerHTML).not.toContain(PASSWORD);
  });

  it.each([
    ["password", "Password"],
    ["email", "Email address"],
  ])("shows the 400 error for %s next to its field", async (param, label) => {
    stubSignup(() =>
      jsonResponse({ errors: [{ message: "Field text.", param }] }, 400),
    );
    renderApp("/signup");
    await submit();
    const alert = await screen.findByRole("alert");
    expect(screen.getByLabelText(label).getAttribute("aria-describedby")).toBe(
      alert.id,
    );
    expect(alert.textContent).toBe("Field text.");
    expect(screen.queryByText("Check your email")).toBeNull();
  });

  it("shows an error for a field that the form does not show as a form error", async () => {
    stubSignup(() =>
      jsonResponse(
        { errors: [{ message: "Other text.", param: "other" }] },
        400,
      ),
    );
    renderApp("/signup");
    await submit();
    expect((await screen.findByRole("alert")).textContent).toBe("Other text.");
  });

  it("shows Sign-up is closed for a 403 from allauth", async () => {
    stubSignup(() => jsonResponse({ status: 403 }, 403));
    renderApp("/signup");
    await submit();
    expect(await screen.findByText("Sign-up is closed")).toBeTruthy();
    expect(screen.queryByText(CSRF_TEXT)).toBeNull();
  });

  it.each([
    [
      "an HTML body",
      () => new Response("<h1>CSRF failed</h1>", { status: 403 }),
    ],
    [
      "a JSON body with detail",
      () => jsonResponse({ detail: "CSRF Failed." }, 403),
    ],
  ])("shows the session text for a CSRF 403 with %s", async (_name, answer) => {
    stubSignup(answer);
    renderApp("/signup");
    await submit();
    expect((await screen.findByRole("alert")).textContent).toBe(CSRF_TEXT);
    expect(screen.queryByText("Sign-up is closed")).toBeNull();
    expect(screen.getByLabelText("Email address")).toBeTruthy();
  });

  it("shows the request failed text and allows a new try after a network failure", async () => {
    stubSignup(() => {
      throw new TypeError("Failed to fetch");
    });
    renderApp("/signup");
    await submit();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The request failed. Try again.",
    );
    const button = screen.getByRole("button", { name: "Sign up" });
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });

  it("sends a logged-in visitor to the home page", async () => {
    stubSignup(() => jsonResponse({}, 401), { loggedIn: true });
    renderApp("/signup");
    expect(
      await screen.findByRole("heading", { name: "compressor-log" }),
    ).toBeTruthy();
  });
});
