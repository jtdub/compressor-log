import { cleanup, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "../App";
import {
  jsonResponse,
  noSession,
  ROUTES,
  setCsrfCookie,
  stubRoutes,
} from "../test/http";
import { renderApp } from "../test/render";

const ENCODED_KEY = "MQ%3A1xYz%3Aabc";
const DECODED_KEY = "MQ:1xYz:abc";
const CSRF_TEXT = "Your session expired. Reload the page and try again.";
const NEXT_STEP = "Log in to get a new link.";

function stubVerify(answer: () => Response) {
  return stubRoutes({
    [ROUTES.session]: noSession,
    [ROUTES.verifyEmail]: answer,
  });
}

describe("VerifyEmailPage", () => {
  beforeEach(() => setCsrfCookie("token"));

  afterEach(() => {
    cleanup();
    setCsrfCookie(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it.each([200, 401])(
    "sends the decoded key once in StrictMode and shows success for %s",
    async (status) => {
      const logs = (["log", "info", "debug", "warn", "error"] as const).map(
        (method) => vi.spyOn(console, method),
      );
      const stub = stubVerify(() => jsonResponse({}, status));
      render(
        <StrictMode>
          <MemoryRouter initialEntries={[`/verify-email/${ENCODED_KEY}`]}>
            <App />
          </MemoryRouter>
        </StrictMode>,
      );
      expect(
        await screen.findByText("Your email address is verified."),
      ).toBeTruthy();
      expect(screen.getAllByRole("heading")).toHaveLength(1);
      expect(
        screen.getByRole("link", { name: "Log in" }).getAttribute("href"),
      ).toBe("/login");
      const posts = stub.mock.calls
        .map(([request]) => request)
        .filter((request) => request.method === "POST");
      expect(posts).toHaveLength(1);
      expect(posts[0].headers.get("X-CSRFToken")).toBe("token");
      expect(await posts[0].json()).toEqual({ key: DECODED_KEY });
      expect(localStorage.length + sessionStorage.length).toBe(0);
      expect(JSON.stringify(logs.map((spy) => spy.mock.calls))).not.toContain(
        DECODED_KEY,
      );
    },
  );

  it("shows the error text and the next step for 400", async () => {
    stubVerify(() =>
      jsonResponse(
        { errors: [{ message: "Invalid or expired key.", param: "key" }] },
        400,
      ),
    );
    renderApp(`/verify-email/${ENCODED_KEY}`);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Invalid or expired key.");
    expect(screen.getByText(NEXT_STEP, { exact: false })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Log in" })).toBeTruthy();
    expect(screen.queryByText("Your email address is verified.")).toBeNull();
  });

  it("shows the session text for an HTML 403", async () => {
    stubVerify(() => new Response("<h1>CSRF</h1>", { status: 403 }));
    renderApp(`/verify-email/${ENCODED_KEY}`);
    expect((await screen.findByRole("alert")).textContent).toBe(CSRF_TEXT);
  });

  it("shows the general text after a network failure", async () => {
    stubVerify(() => {
      throw new TypeError("Failed to fetch");
    });
    renderApp(`/verify-email/${ENCODED_KEY}`);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The request failed. Try again.",
    );
    expect(screen.getByRole("link", { name: "Log in" })).toBeTruthy();
  });

  it("shows a status text while the request runs", async () => {
    stubVerify(() => jsonResponse({}, 200));
    renderApp(`/verify-email/${ENCODED_KEY}`);
    expect(screen.getByRole("status").textContent).toBe("Checking your link.");
    expect(
      await screen.findByText("Your email address is verified."),
    ).toBeTruthy();
  });
});
