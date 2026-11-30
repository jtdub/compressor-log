import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { jsonResponse, stubFetch } from "../test/http";
import { getSession, login, logout } from "./auth";

const BASE = "/api/auth/browser/v1";
const FALLBACK = "The request failed. Try again.";

function clearCsrfCookie() {
  document.cookie = "csrftoken=; max-age=0; path=/";
}

function pathOf(request: Request): string {
  return new URL(request.url).pathname;
}

describe("auth", () => {
  beforeEach(clearCsrfCookie);

  afterEach(() => {
    clearCsrfCookie();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  describe("getSession", () => {
    it("returns the user for 200", async () => {
      const stub = stubFetch(async () =>
        jsonResponse(
          { status: 200, data: { user: { email: "a@example.com" } } },
          200,
        ),
      );
      expect(await getSession()).toEqual({ email: "a@example.com" });
      const request = stub.mock.calls[0][0];
      expect(pathOf(request)).toBe(`${BASE}/auth/session`);
      expect(request.method).toBe("GET");
      expect(request.credentials).toBe("same-origin");
      expect(request.headers.get("X-CSRFToken")).toBeNull();
    });

    it("returns null for 401", async () => {
      stubFetch(async () =>
        jsonResponse({ status: 401, data: { flows: [] }, meta: {} }, 401),
      );
      expect(await getSession()).toBeNull();
    });

    it("returns null when the body has no user", async () => {
      stubFetch(async () => jsonResponse({ status: 200 }, 200));
      expect(await getSession()).toBeNull();
    });
  });

  describe("login", () => {
    it("sends X-CSRFToken from the cookie and the credentials as JSON", async () => {
      document.cookie = "csrftoken=cookie-token; path=/";
      const stub = stubFetch(async () => jsonResponse({ status: 200 }, 200));
      expect(await login("a@example.com", "pw")).toEqual({ ok: true });
      expect(stub).toHaveBeenCalledTimes(1);
      const request = stub.mock.calls[0][0];
      expect(request.method).toBe("POST");
      expect(pathOf(request)).toBe(`${BASE}/auth/login`);
      expect(request.headers.get("X-CSRFToken")).toBe("cookie-token");
      expect(request.credentials).toBe("same-origin");
      expect(await request.json()).toEqual({
        email: "a@example.com",
        password: "pw",
      });
    });

    it("calls GET config first when the cookie is missing", async () => {
      const stub = stubFetch(async (request) => {
        if (pathOf(request) === `${BASE}/config`) {
          document.cookie = "csrftoken=fresh; path=/";
        }
        return jsonResponse({ status: 200 }, 200);
      });
      await login("a@example.com", "pw");
      const calls = stub.mock.calls.map(([request]) => request);
      expect(calls.map((r) => `${r.method} ${pathOf(r)}`)).toEqual([
        `GET ${BASE}/config`,
        `POST ${BASE}/auth/login`,
      ]);
      expect(calls[0].headers.get("X-CSRFToken")).toBeNull();
      expect(calls[0].credentials).toBe("same-origin");
      expect(calls[1].headers.get("X-CSRFToken")).toBe("fresh");
      expect(localStorage.length).toBe(0);
    });

    it("returns pendingVerification for the 401 with the pending verify_email flow", async () => {
      document.cookie = "csrftoken=t; path=/";
      stubFetch(async () =>
        jsonResponse(
          {
            status: 401,
            data: {
              flows: [
                { id: "login" },
                { id: "verify_email", is_pending: true },
              ],
            },
          },
          401,
        ),
      );
      const result = await login("a@example.com", "pw");
      expect(result).toMatchObject({ ok: false, pendingVerification: true });
    });

    it("returns the field and form texts of a 400", async () => {
      document.cookie = "csrftoken=t; path=/";
      stubFetch(async () =>
        jsonResponse(
          {
            status: 400,
            errors: [
              {
                message: "Wrong email or password.",
                code: "email_password_mismatch",
              },
              {
                message: "Enter a valid email.",
                code: "invalid",
                param: "email",
              },
            ],
          },
          400,
        ),
      );
      expect(await login("a", "pw")).toEqual({
        ok: false,
        pendingVerification: false,
        errors: {
          form: "Wrong email or password.",
          fields: { email: "Enter a valid email." },
        },
      });
    });

    it("gives the fallback text for a 403 that is not JSON", async () => {
      document.cookie = "csrftoken=t; path=/";
      stubFetch(
        async () =>
          new Response("<h1>CSRF verification failed.</h1>", {
            status: 403,
            headers: { "Content-Type": "text/html" },
          }),
      );
      expect(await login("a@example.com", "pw")).toEqual({
        ok: false,
        pendingVerification: false,
        errors: { form: FALLBACK, fields: {} },
      });
    });

    it("keeps the token and the password out of the storage", async () => {
      document.cookie = "csrftoken=secret-token; path=/";
      stubFetch(async () => jsonResponse({ status: 200 }, 200));
      await login("a@example.com", "secret-password");
      expect(localStorage.length).toBe(0);
      expect(sessionStorage.length).toBe(0);
    });
  });

  describe("logout", () => {
    it("sends DELETE with the CSRF header and accepts the 401 answer", async () => {
      document.cookie = "csrftoken=out-token; path=/";
      const stub = stubFetch(async () => jsonResponse({ status: 401 }, 401));
      await expect(logout()).resolves.toBeUndefined();
      const request = stub.mock.calls[0][0];
      expect(request.method).toBe("DELETE");
      expect(pathOf(request)).toBe(`${BASE}/auth/session`);
      expect(request.headers.get("X-CSRFToken")).toBe("out-token");
    });
  });
});
