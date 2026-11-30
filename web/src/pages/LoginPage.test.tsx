import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthProvider } from "../auth/AuthContext";
import {
  jsonResponse,
  noSession,
  ROUTES,
  setCsrfCookie,
  stubRoutes,
  userSession,
} from "../test/http";
import { renderApp } from "../test/render";
import LoginPage from "./LoginPage";

const PENDING_FLOWS = [{ id: "verify_email", is_pending: true }];
const CSRF_TEXT = "Your session expired. Reload the page and try again.";

function stubLogin(answer: () => Response, loggedIn = false, saasMode = false) {
  return stubRoutes({
    [ROUTES.session]: () =>
      loggedIn ? userSession("owner@example.com") : noSession(),
    [ROUTES.login]: () => {
      const response = answer();
      loggedIn = response.ok;
      return response;
    },
    [ROUTES.config]: () => jsonResponse({ saas_mode: saasMode }, 200),
    [ROUTES.health]: () => jsonResponse({ status: "ok" }, 200),
  });
}

function renderLogin(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/orgs/new" element={<p>Org page</p>} />
          <Route path="/" element={<p>Home page</p>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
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

  it.each([true, false])(
    "links to the forgot-password page when saas_mode is %s",
    async (saasMode) => {
      stubLogin(() => jsonResponse({}, 200), false, saasMode);
      renderApp("/login");
      await screen.findByLabelText("Email address");
      expect(
        screen
          .getByRole("link", { name: "Forgot password" })
          .getAttribute("href"),
      ).toBe("/forgot-password");
    },
  );

  it("puts each link in its own paragraph", async () => {
    stubLogin(() => jsonResponse({}, 200), false, true);
    renderApp("/login");
    const signUp = await screen.findByRole("link", { name: "Sign up" });
    const forgot = screen.getByRole("link", { name: "Forgot password" });
    expect(forgot.parentElement?.tagName).toBe("P");
    expect(signUp.parentElement?.tagName).toBe("P");
    expect(forgot.parentElement).not.toBe(signUp.parentElement);
  });

  it.each([
    [true, "shows"],
    [false, "hides"],
  ])("when saas_mode is %s the page %s the Sign up link", async (saasMode) => {
    stubLogin(() => jsonResponse({}, 200), false, saasMode);
    renderApp("/login");
    await screen.findByLabelText("Email address");
    await waitFor(() =>
      expect(
        screen.queryByRole("link", { name: "Sign up" })?.getAttribute("href"),
      ).toBe(saasMode ? "/signup" : undefined),
    );
  });

  it.each([
    ["/login?next=/orgs/new", "Org page"],
    ["/login", "Home page"],
    ["/login?next=//evil.example", "Home page"],
    ["/login?next=https://evil.example", "Home page"],
    ["/login?next=/%5Cevil", "Home page"],
  ])("after a good login at %s shows %s", async (path, text) => {
    stubLogin(() => jsonResponse({}, 200));
    renderLogin(path);
    await submit("owner@example.com", "Dive-shop-2026");
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it.each([
    ["/login?next=/orgs/new", "Org page"],
    ["/login?next=//evil.example", "Home page"],
  ])("sends a logged-in visitor of %s to %s", async (path, text) => {
    stubLogin(() => jsonResponse({}, 200), true);
    renderLogin(path);
    expect(await screen.findByText(text)).toBeTruthy();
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

  it("shows the request failed text and allows a new try after a network failure", async () => {
    stubLogin(() => {
      throw new TypeError("Failed to fetch");
    });
    renderApp("/login");
    await submit("owner@example.com", "wrong");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The request failed. Try again.",
    );
    const button = screen.getByRole("button", { name: "Log in" });
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows only the newest error and goes to the home page after a second try", async () => {
    const answers = [
      () => jsonResponse({ errors: [{ message: "First text." }] }, 400),
      () => jsonResponse({ errors: [{ message: "Second text." }] }, 400),
      () => jsonResponse({}, 200),
    ];
    stubLogin(() => answers.shift()!());
    renderApp("/login");
    await submit("owner@example.com", "wrong");
    expect((await screen.findByRole("alert")).textContent).toBe("First text.");
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));
    await screen.findByText("Second text.");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(
      await screen.findByRole("heading", { name: "compressor-log" }),
    ).toBeTruthy();
  });

  it.each([
    ["password", "Password"],
    ["email", "Email address"],
  ])("shows the error for %s next to its field", async (param, label) => {
    stubLogin(() =>
      jsonResponse({ errors: [{ message: "Field text.", param }] }, 400),
    );
    renderApp("/login");
    await submit("owner@example.com", "wrong");
    const alert = await screen.findByRole("alert");
    const describedBy = screen
      .getByLabelText(label)
      .getAttribute("aria-describedby");
    expect(describedBy).toBe(alert.id);
    expect(alert.textContent).toBe("Field text.");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });
});
