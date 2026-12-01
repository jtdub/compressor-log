import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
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

const ENCODED_KEY = "MQ%3A1xYz%3Aabc%2520";
const DECODED_KEY = "MQ:1xYz:abc%20";
const PASSWORD = "new-secret-pw-1";
const CSRF_TEXT = "Your session expired. Reload the page and try again.";
const SUCCESS_TEXT = "Your password is set. Log in with your new password.";
const KEY_TEXT = "The password reset token was invalid.";
const PATH = `/reset-password/${ENCODED_KEY}`;

function stubReset(
  answer: (request: Request) => Response | Promise<Response>,
  loggedIn = false,
) {
  return stubRoutes({
    [ROUTES.session]: () =>
      loggedIn ? userSession("owner@example.com") : noSession(),
    [ROUTES.passwordReset]: answer,
    [ROUTES.config]: () => jsonResponse({ saas_mode: false }, 200),
    [ROUTES.health]: () => jsonResponse({ status: "ok" }, 200),
  });
}

async function submit() {
  fireEvent.change(await screen.findByLabelText("New password"), {
    target: { value: PASSWORD },
  });
  fireEvent.click(screen.getByRole("button", { name: "Set new password" }));
}

function postsOf(stub: ReturnType<typeof stubReset>) {
  return stub.mock.calls
    .map(([request]) => request)
    .filter((request) => request.method === "POST");
}

function Back() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>Back</button>;
}

function renderWithBack(entries: string[]) {
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <Back />
      <App />
    </MemoryRouter>,
  );
}

describe("ResetPasswordPage", () => {
  beforeEach(() => setCsrfCookie("token"));

  afterEach(() => {
    cleanup();
    setCsrfCookie(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("has one h1, a label, and a new-password field", async () => {
    stubReset(() => jsonResponse({}, 401));
    renderApp(PATH);
    const input = await screen.findByLabelText("New password");
    expect(input.getAttribute("type")).toBe("password");
    expect(input.getAttribute("autocomplete")).toBe("new-password");
    expect(screen.getAllByRole("heading")).toHaveLength(1);
  });

  it.each([200, 401])(
    "sends the decoded key and the password and shows success for %s",
    async (status) => {
      const logs = (["log", "info", "debug", "warn", "error"] as const).map(
        (method) => vi.spyOn(console, method),
      );
      const stub = stubReset(() => jsonResponse({}, status));
      renderApp(PATH);
      const statusElement = await screen.findByRole("status");
      expect(statusElement.textContent).toBe("");
      await submit();
      await waitFor(() => expect(statusElement.textContent).toBe(SUCCESS_TEXT));
      expect(screen.getByRole("status")).toBe(statusElement);
      const [request] = postsOf(stub);
      expect(await request.json()).toEqual({
        key: DECODED_KEY,
        password: PASSWORD,
      });
      expect(request.headers.get("X-CSRFToken")).toBe("token");
      expect(screen.queryByLabelText("New password")).toBeNull();
      expect(screen.getByRole("link", { name: "Log in" })).toBeTruthy();
      await waitFor(() =>
        expect(document.activeElement).toBe(
          screen.getByRole("heading", { name: "Set a new password" }),
        ),
      );
      expect(localStorage.length + sessionStorage.length).toBe(0);
      const output = JSON.stringify(logs.map((spy) => spy.mock.calls));
      expect(output).not.toContain(PASSWORD);
      expect(output).not.toContain(DECODED_KEY);
    },
  );

  it("shows the password error next to the field", async () => {
    stubReset(() =>
      jsonResponse(
        {
          errors: [
            { message: "This password is too common.", param: "password" },
          ],
        },
        400,
      ),
    );
    renderApp(PATH);
    await submit();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("This password is too common.");
    expect(
      screen.getByLabelText("New password").getAttribute("aria-describedby"),
    ).toBe(alert.id);
    expect(screen.getByRole("status").textContent).toBe("");
    expect(
      screen.queryByRole("link", { name: "Ask for a new link" }),
    ).toBeNull();
  });

  it("shows the key error as a form error with a link to ask for a new link", async () => {
    stubReset(() =>
      jsonResponse({ errors: [{ message: KEY_TEXT, param: "key" }] }, 400),
    );
    renderApp(PATH);
    await submit();
    expect((await screen.findByRole("alert")).textContent).toBe(KEY_TEXT);
    expect(
      screen.getByRole("link", { name: "Ask for a new link" }),
    ).toBeTruthy();
    expect(screen.queryByLabelText("New password")).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("heading", { name: "Set a new password" }),
      ),
    );
  });

  it("leaves the key page in the history when a link goes away", async () => {
    const stub = stubReset(() =>
      jsonResponse({ errors: [{ message: KEY_TEXT, param: "key" }] }, 400),
    );
    renderWithBack(["/login", PATH]);
    await submit();
    fireEvent.click(
      await screen.findByRole("link", { name: "Ask for a new link" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await act(async () => {});
    expect(postsOf(stub)).toHaveLength(1);
    expect(screen.queryByLabelText("New password")).toBeNull();
  });

  it("does not reuse the key after Log in and Back", async () => {
    const stub = stubReset(() => jsonResponse({}, 401));
    renderWithBack(["/login", PATH]);
    await submit();
    fireEvent.click(await screen.findByRole("link", { name: "Log in" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await act(async () => {});
    expect(postsOf(stub)).toHaveLength(1);
    expect(screen.queryByLabelText("New password")).toBeNull();
  });

  it("shows the session text for a CSRF 403 with an HTML body", async () => {
    stubReset(() => new Response("<h1>CSRF failed</h1>", { status: 403 }));
    renderApp(PATH);
    await submit();
    expect((await screen.findByRole("alert")).textContent).toBe(CSRF_TEXT);
    expect(screen.getByLabelText("New password")).toBeTruthy();
  });

  it("shows the request failed text and allows a new try after a network failure", async () => {
    stubReset(() => {
      throw new TypeError("Failed to fetch");
    });
    renderApp(PATH);
    await submit();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The request failed. Try again.",
    );
    const button = screen.getByRole("button", { name: "Set new password" });
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });

  it("disables the button while the request runs", async () => {
    let finish: (response: Response) => void = () => undefined;
    stubReset(() => new Promise<Response>((resolve) => (finish = resolve)));
    renderApp(PATH);
    await submit();
    const button = screen.getByRole("button", {
      name: "Set new password",
    }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(true));
    finish(jsonResponse({}, 401));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(SUCCESS_TEXT),
    );
  });

  it("lets a logged-in visitor set a new password", async () => {
    const stub = stubReset(() => jsonResponse({}, 200), true);
    renderApp(PATH);
    await submit();
    expect(await screen.findByText(SUCCESS_TEXT)).toBeTruthy();
    expect(postsOf(stub)).toHaveLength(1);
  });

  it("shows the login form after a reset ends the session of a logged-in visitor", async () => {
    let reset = false;
    stubRoutes({
      [ROUTES.session]: () =>
        reset ? noSession() : userSession("owner@example.com"),
      [ROUTES.passwordReset]: () => {
        reset = true;
        return jsonResponse({}, 200);
      },
      [ROUTES.config]: () => jsonResponse({ saas_mode: false }, 200),
    });
    renderApp(PATH);
    await submit();
    fireEvent.click(await screen.findByRole("link", { name: "Log in" }));
    expect(await screen.findByLabelText("Email address")).toBeTruthy();
  });

  it("removes an old error after a good try", async () => {
    const answers = [
      () => new Response("<h1>CSRF failed</h1>", { status: 403 }),
      () => jsonResponse({}, 401),
    ];
    stubReset(() => answers.shift()!());
    renderApp(PATH);
    await submit();
    expect((await screen.findByRole("alert")).textContent).toBe(CSRF_TEXT);
    fireEvent.click(screen.getByRole("button", { name: "Set new password" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(SUCCESS_TEXT),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
