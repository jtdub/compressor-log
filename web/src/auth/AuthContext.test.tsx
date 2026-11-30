import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  jsonResponse,
  noSession,
  ROUTES,
  setCsrfCookie,
  stubRoutes,
  userSession,
} from "../test/http";
import { AuthProvider, RequireAuth, safeNext, useAuth } from "./AuthContext";

function LocationProbe() {
  const { pathname, search } = useLocation();
  return <p>{`at ${pathname}${search}`}</p>;
}

function renderProtected(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LocationProbe />} />
          <Route
            path="/orgs/new"
            element={
              <RequireAuth>
                <p>Protected content</p>
              </RequireAuth>
            }
          />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe("safeNext", () => {
  it.each([
    ["/orgs/new", "/orgs/new"],
    ["/accept-invite/abc?x=1", "/accept-invite/abc?x=1"],
    ["//evil.example", "/"],
    ["https://evil.example", "/"],
    ["/\\evil", "/"],
    ["/\t/evil.example", "/"],
    ["javascript:alert(1)", "/"],
    ["orgs/new", "/"],
    ["", "/"],
    [null, "/"],
  ])("safeNext(%j) gives %j", (value, expected) => {
    expect(safeNext(value)).toBe(expected);
  });
});

describe("RequireAuth", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each([
    ["/orgs/new", "at /login?next=%2Forgs%2Fnew"],
    ["/orgs/new?tab=1", "at /login?next=%2Forgs%2Fnew%3Ftab%3D1"],
  ])(
    "sends an anonymous visitor of %s to the login page",
    async (path, text) => {
      stubRoutes({ [ROUTES.session]: noSession });
      renderProtected(path);
      expect(await screen.findByText(text)).toBeTruthy();
      expect(screen.queryByText("Protected content")).toBeNull();
    },
  );

  it("sends the visitor to the login page when the session request fails", async () => {
    stubRoutes({
      [ROUTES.session]: () => {
        throw new TypeError("Failed to fetch");
      },
    });
    renderProtected("/orgs/new");
    expect(
      await screen.findByText("at /login?next=%2Forgs%2Fnew"),
    ).toBeTruthy();
  });

  it("shows the protected content to a logged-in user", async () => {
    stubRoutes({ [ROUTES.session]: () => userSession("a@example.com") });
    renderProtected("/orgs/new");
    expect(await screen.findByText("Protected content")).toBeTruthy();
  });

  it("shows nothing while the session is loading", () => {
    stubRoutes({ [ROUTES.session]: () => new Promise<Response>(() => {}) });
    const { container } = renderProtected("/orgs/new");
    expect(container.textContent).toBe("");
  });
});

function StateProbe() {
  const { state, logout } = useAuth();
  return (
    <>
      <p>{`state ${state.status}`}</p>
      <button type="button" onClick={() => void logout()}>
        Log out
      </button>
    </>
  );
}

describe("logout", () => {
  afterEach(() => {
    cleanup();
    setCsrfCookie(null);
    vi.unstubAllGlobals();
  });

  it("calls the logout endpoint and clears the state", async () => {
    setCsrfCookie("token");
    const logout = vi.fn(() => jsonResponse({}, 401));
    stubRoutes({
      [ROUTES.session]: () => userSession("a@example.com"),
      [ROUTES.logout]: logout,
    });
    render(
      <AuthProvider>
        <StateProbe />
      </AuthProvider>,
    );
    await screen.findByText("state user");
    screen.getByRole("button", { name: "Log out" }).click();
    expect(await screen.findByText("state anonymous")).toBeTruthy();
    expect(logout).toHaveBeenCalledTimes(1);
  });
});
