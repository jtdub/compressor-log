import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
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

const CSRF_TEXT = "Your session expired. Reload the page and try again.";
const CONFIRMATION_TEXT =
  "If an account uses this address, we sent an email with a link to reset your password.";
const OK_ANSWER = () => jsonResponse({ status: 200 }, 200);

function stubReset(
  answer: () => Response | Promise<Response>,
  loggedIn = false,
) {
  return stubRoutes({
    [ROUTES.session]: () =>
      loggedIn ? userSession("owner@example.com") : noSession(),
    [ROUTES.passwordRequest]: answer,
    [ROUTES.health]: () => jsonResponse({ status: "ok" }, 200),
  });
}

async function submit(email = "known@example.com") {
  fireEvent.change(await screen.findByLabelText("Email address"), {
    target: { value: email },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
}

describe("ForgotPasswordPage", () => {
  beforeEach(() => setCsrfCookie("token"));

  afterEach(() => {
    cleanup();
    setCsrfCookie(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("has one h1 and a label for the email input", async () => {
    stubReset(OK_ANSWER);
    renderApp("/forgot-password");
    expect(await screen.findByLabelText("Email address")).toBeTruthy();
    expect(screen.getAllByRole("heading")).toHaveLength(1);
  });

  it("shows the same confirmation in one status region for a known and an unknown address", async () => {
    const logs = (["log", "info", "debug", "warn", "error"] as const).map(
      (method) => vi.spyOn(console, method),
    );
    const shown: (string | null)[] = [];
    for (const email of ["known@example.com", "unknown@example.com"]) {
      const stub = stubReset(OK_ANSWER);
      renderApp("/forgot-password");
      await submit(email);
      const status = await screen.findByText(/we sent an email/);
      shown.push(status.textContent);
      expect(screen.getAllByRole("status")).toHaveLength(1);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByLabelText("Email address")).toBeNull();
      const request = stub.mock.calls
        .map(([call]) => call)
        .find((call) => call.method === "POST");
      expect(await request?.json()).toEqual({ email });
      expect(request?.headers.get("X-CSRFToken")).toBe("token");
      expect(document.body.innerHTML).not.toContain(email);
      cleanup();
    }
    expect(shown).toEqual([CONFIRMATION_TEXT, CONFIRMATION_TEXT]);
    expect(localStorage.length + sessionStorage.length).toBe(0);
    expect(JSON.stringify(logs.map((spy) => spy.mock.calls))).not.toContain(
      "example.com",
    );
  });

  it("fills the status element that exists before the request and moves the focus to the heading", async () => {
    stubReset(OK_ANSWER);
    renderApp("/forgot-password");
    const status = await screen.findByRole("status");
    expect(status.textContent).toBe("");
    await submit();
    await waitFor(() => expect(status.textContent).toBe(CONFIRMATION_TEXT));
    expect(screen.getByRole("status")).toBe(status);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("heading", { name: "Forgot password" }),
      ),
    );
  });

  it("shows the 400 error next to the email field", async () => {
    stubReset(() =>
      jsonResponse(
        { errors: [{ message: "Bad address.", param: "email" }] },
        400,
      ),
    );
    renderApp("/forgot-password");
    await submit("bad@example.com");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Bad address.");
    expect(
      screen.getByLabelText("Email address").getAttribute("aria-describedby"),
    ).toBe(alert.id);
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("shows an error for a field that the form does not show as a form error", async () => {
    stubReset(() =>
      jsonResponse({ errors: [{ message: "Other.", param: "other" }] }, 400),
    );
    renderApp("/forgot-password");
    await submit();
    expect((await screen.findByRole("alert")).textContent).toBe("Other.");
  });

  it("shows the session text for a CSRF 403 with an HTML body", async () => {
    stubReset(() => new Response("<h1>CSRF failed</h1>", { status: 403 }));
    renderApp("/forgot-password");
    await submit();
    expect((await screen.findByRole("alert")).textContent).toBe(CSRF_TEXT);
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("shows the request failed text and allows a new try after a network failure", async () => {
    stubReset(() => {
      throw new TypeError("Failed to fetch");
    });
    renderApp("/forgot-password");
    await submit();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The request failed. Try again.",
    );
    const button = screen.getByRole("button", { name: "Send reset link" });
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });

  it("disables the button while the request runs", async () => {
    let finish: (response: Response) => void = () => undefined;
    stubReset(() => new Promise<Response>((resolve) => (finish = resolve)));
    renderApp("/forgot-password");
    await submit();
    const button = screen.getByRole("button", {
      name: "Send reset link",
    }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(true));
    finish(OK_ANSWER());
    expect(await screen.findByRole("status")).toBeTruthy();
  });

  it("sends a logged-in visitor to the home page", async () => {
    stubReset(OK_ANSWER, true);
    renderApp("/forgot-password");
    expect(
      await screen.findByRole("heading", { name: "compressor-log" }),
    ).toBeTruthy();
  });
});
