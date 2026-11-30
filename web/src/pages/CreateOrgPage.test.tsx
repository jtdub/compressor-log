import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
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

const CSRF_TEXT = "Your session expired. Reload the page and try again.";
const LIMIT_TEXT =
  "You tried to create too many organizations today. Try again tomorrow.";
const ORG_ID = "6b1f0f5e-0c6e-4d7e-9a53-2f7f3f0f9a11";
const CREATED = {
  id: ORG_ID,
  name: "Reef Divers",
  role: "owner",
  currency: "USD",
  unit_system: "metric",
  timezone: "UTC",
  default_location: null,
};

function Probe() {
  return <p data-testid="path">{useLocation().pathname}</p>;
}

function stubCreate(answer: () => Response | Promise<Response>) {
  return stubRoutes({
    [ROUTES.session]: () => userSession("owner@example.com"),
    [ROUTES.orgCreate]: answer,
  });
}

function renderCreatePage() {
  return render(
    <MemoryRouter initialEntries={["/orgs/new"]}>
      <App />
      <Probe />
    </MemoryRouter>,
  );
}

async function submit(name = "Reef Divers") {
  fireEvent.change(await screen.findByLabelText("Name"), {
    target: { value: name },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create organization" }));
}

describe("CreateOrgPage", () => {
  beforeEach(() => {
    setCsrfCookie("token");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup();
    setCsrfCookie(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("has one h1 and a label for the name", async () => {
    stubCreate(() => jsonResponse(CREATED, 201));
    renderCreatePage();
    expect(await screen.findByLabelText("Name")).toBeTruthy();
    expect(screen.getAllByRole("heading")).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toBeTruthy();
  });

  it("sends a visitor without a session to the login page", async () => {
    stubRoutes({ [ROUTES.session]: noSession });
    renderCreatePage();
    expect(await screen.findByLabelText("Email address")).toBeTruthy();
    expect(screen.getByTestId("path").textContent).toBe("/login");
  });

  it("posts the name with the CSRF token and goes to the settings page of the new org", async () => {
    const stub = stubCreate(() => jsonResponse(CREATED, 201));
    renderCreatePage();
    await submit();
    expect(await screen.findByText(`/orgs/${ORG_ID}/settings`)).toBeTruthy();
    const post = stub.mock.calls
      .map(([request]) => request)
      .find((request) => request.method === "POST");
    expect(await post?.json()).toEqual({ name: "Reef Divers" });
    expect(post?.headers.get("X-CSRFToken")).toBe("token");
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it("disables the button while the request runs", async () => {
    let answer: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => (answer = resolve));
    stubCreate(() => pending);
    renderCreatePage();
    await submit();
    const button = screen.getByRole("button", {
      name: "Create organization",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    answer(jsonResponse({ name: ["Name text."] }, 400));
    await screen.findByRole("alert");
    expect(button.disabled).toBe(false);
  });

  it("shows the 400 error next to the name field", async () => {
    stubCreate(() => jsonResponse({ name: ["Name text."] }, 400));
    renderCreatePage();
    await submit();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Name text.");
    expect(screen.getByLabelText("Name").getAttribute("aria-describedby")).toBe(
      alert.id,
    );
    expect(screen.getByTestId("path").textContent).toBe("/orgs/new");
  });

  it("shows an error for a field that the form does not show as a form error", async () => {
    stubCreate(() => jsonResponse({ other: ["Other text."] }, 400));
    renderCreatePage();
    await submit();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Other text.");
    expect(screen.getByLabelText("Name").getAttribute("aria-describedby")).toBe(
      null,
    );
  });

  it("shows the limit text for a 429 answer", async () => {
    stubCreate(() =>
      jsonResponse(
        {
          detail: "Request was throttled. Expected available in 3600 seconds.",
        },
        429,
      ),
    );
    renderCreatePage();
    await submit();
    expect((await screen.findByRole("alert")).textContent).toBe(LIMIT_TEXT);
  });

  it.each([
    "You can create an organization only on the hosted service.",
    "Verify your email address before you create an organization.",
  ])("shows the text of a JSON 403: %s", async (detail) => {
    stubCreate(() => jsonResponse({ detail }, 403));
    renderCreatePage();
    await submit();
    expect((await screen.findByRole("alert")).textContent).toBe(detail);
  });

  it.each([
    [
      "an HTML body",
      () => new Response("<h1>CSRF failed</h1>", { status: 403 }),
    ],
    [
      "a JSON body from DRF",
      () => jsonResponse({ detail: "CSRF Failed: CSRF token missing." }, 403),
    ],
  ])("shows the session text for a CSRF 403 with %s", async (_name, answer) => {
    stubCreate(answer);
    renderCreatePage();
    await submit();
    expect((await screen.findByRole("alert")).textContent).toBe(CSRF_TEXT);
  });

  it("shows the request failed text for a 500 answer with an HTML body", async () => {
    stubCreate(() => new Response("<h1>Server Error</h1>", { status: 500 }));
    renderCreatePage();
    await submit();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The request failed. Try again.",
    );
  });

  it("shows the detail text of a 404 answer, not the limit text", async () => {
    stubCreate(() => jsonResponse({ detail: "Not found." }, 404));
    renderCreatePage();
    await submit();
    expect((await screen.findByRole("alert")).textContent).toBe("Not found.");
  });

  it("shows the request failed text and allows a new try after a network failure", async () => {
    stubCreate(() => {
      throw new TypeError("Failed to fetch");
    });
    renderCreatePage();
    await submit();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The request failed. Try again.",
    );
    const button = screen.getByRole("button", { name: "Create organization" });
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });
});
