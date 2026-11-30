import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { jsonResponse, setCsrfCookie, stubFetch } from "../test/http";
import {
  getSession,
  login,
  logout,
  requestPasswordReset,
  resetPassword,
  signup,
  verifyEmail,
} from "./auth";

const BASE = "/api/auth/browser/v1";
const FAILED = { ok: false, pendingVerification: false };

function describeCall(request: Request): string {
  return `${request.method} ${new URL(request.url).pathname}`;
}

describe("auth", () => {
  beforeEach(() => setCsrfCookie(null));

  afterEach(() => {
    setCsrfCookie(null);
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  describe("getSession", () => {
    it("returns the user for 200 with a GET and no CSRF header", async () => {
      const stub = stubFetch(async () =>
        jsonResponse({ data: { user: { email: "a@example.com" } } }, 200),
      );
      expect(await getSession()).toEqual({ email: "a@example.com" });
      const request = stub.mock.calls[0][0];
      expect(describeCall(request)).toBe(`GET ${BASE}/auth/session`);
      expect(request.credentials).toBe("same-origin");
      expect(request.headers.get("X-CSRFToken")).toBeNull();
    });

    it.each([
      ["401", { data: { user: { email: "a@example.com" } } }, 401],
      ["a body without a user", { status: 200 }, 200],
      ["a null body", null, 200],
    ])("returns null for %s", async (_name, body, status) => {
      stubFetch(async () => jsonResponse(body, status));
      expect(await getSession()).toBeNull();
    });
  });

  describe("login", () => {
    it("sends X-CSRFToken from the cookie and the credentials as JSON", async () => {
      document.cookie = "other_csrftoken=wrong; path=/";
      setCsrfCookie("cookie-token");
      const stub = stubFetch(async () => jsonResponse({}, 200));
      expect(await login("a@example.com", "pw")).toEqual({ ok: true });
      expect(localStorage.length + sessionStorage.length).toBe(0);
      expect(stub).toHaveBeenCalledTimes(1);
      const request = stub.mock.calls[0][0];
      expect(describeCall(request)).toBe(`POST ${BASE}/auth/login`);
      expect(request.headers.get("X-CSRFToken")).toBe("cookie-token");
      expect(request.credentials).toBe("same-origin");
      expect(await request.json()).toEqual({
        email: "a@example.com",
        password: "pw",
      });
    });

    it("calls GET config first when the cookie is missing", async () => {
      const stub = stubFetch(async (request) => {
        if (request.method === "GET") {
          setCsrfCookie("fresh");
        }
        return jsonResponse({}, 200);
      });
      await login("a@example.com", "pw");
      const calls = stub.mock.calls.map(([request]) => request);
      expect(calls.map(describeCall)).toEqual([
        `GET ${BASE}/config`,
        `POST ${BASE}/auth/login`,
      ]);
      expect(calls[0].headers.get("X-CSRFToken")).toBeNull();
      expect(calls[0].credentials).toBe("same-origin");
      expect(calls[1].headers.get("X-CSRFToken")).toBe("fresh");
    });

    it("returns pendingVerification for the 401 with the pending verify_email flow", async () => {
      setCsrfCookie("t");
      const flows = [{ id: "login" }, { id: "verify_email", is_pending: true }];
      stubFetch(async () => jsonResponse({ data: { flows } }, 401));
      expect(await login("a@example.com", "pw")).toMatchObject({
        ok: false,
        pendingVerification: true,
      });
    });

    it("returns the field and form texts of a 400", async () => {
      setCsrfCookie("t");
      const errors = [
        { message: "Wrong email or password.", code: "mismatch" },
        { message: "Enter a valid email.", code: "invalid", param: "email" },
      ];
      stubFetch(async () => jsonResponse({ errors }, 400));
      expect(await login("a", "pw")).toEqual({
        ...FAILED,
        errors: {
          form: "Wrong email or password.",
          fields: { email: "Enter a valid email." },
        },
      });
    });

    it.each([
      [
        "JSON",
        jsonResponse({ detail: "CSRF Failed: CSRF token missing." }, 403),
      ],
      [
        "HTML",
        new Response("<h1>CSRF verification failed.</h1>", { status: 403 }),
      ],
    ])(
      "gives the session expired text for a 403 with %s",
      async (_name, answer) => {
        setCsrfCookie("t");
        stubFetch(async () => answer);
        expect(await login("a@example.com", "pw")).toEqual({
          ...FAILED,
          errors: {
            form: "Your session expired. Reload the page and try again.",
            fields: {},
          },
        });
      },
    );
  });

  describe("signup", () => {
    beforeEach(() => setCsrfCookie("t"));

    it("sends the credentials to signup with the CSRF header and accepts the pending 401", async () => {
      const flows = [{ id: "verify_email", is_pending: true }];
      const stub = stubFetch(async () =>
        jsonResponse({ data: { flows } }, 401),
      );
      expect(await signup("a@example.com", "pw")).toEqual({ ok: true });
      const request = stub.mock.calls[0][0];
      expect(describeCall(request)).toBe(`POST ${BASE}/auth/signup`);
      expect(request.headers.get("X-CSRFToken")).toBe("t");
      expect(await request.json()).toEqual({
        email: "a@example.com",
        password: "pw",
      });
    });

    it.each([
      ["the allauth 403", () => jsonResponse({ status: 403 }, 403), true],
      [
        "an HTML 403",
        () => new Response("<h1>CSRF</h1>", { status: 403 }),
        false,
      ],
      [
        "a JSON 403 with detail",
        () => jsonResponse({ detail: "No." }, 403),
        false,
      ],
    ])("returns closed only for %s", async (_name, answer, closed) => {
      stubFetch(async () => answer());
      expect(await signup("a@example.com", "pw")).toMatchObject({ closed });
    });

    it("does not accept a 401 without the pending flow", async () => {
      stubFetch(async () => jsonResponse({ data: { flows: [] } }, 401));
      expect(await signup("a@example.com", "pw")).toMatchObject({ ok: false });
    });
  });

  describe("verifyEmail", () => {
    beforeEach(() => setCsrfCookie("t"));

    it.each([200, 401])(
      "posts the key with the CSRF header and accepts %s",
      async (status) => {
        const stub = stubFetch(async () => jsonResponse({}, status));
        expect(await verifyEmail("MQ:1x")).toEqual({ ok: true });
        const request = stub.mock.calls[0][0];
        expect(describeCall(request)).toBe(`POST ${BASE}/auth/email/verify`);
        expect(request.headers.get("X-CSRFToken")).toBe("t");
        expect(await request.json()).toEqual({ key: "MQ:1x" });
      },
    );

    it("returns the allauth text for 400", async () => {
      stubFetch(async () =>
        jsonResponse({ errors: [{ message: "Bad key.", param: "key" }] }, 400),
      );
      expect(await verifyEmail("old")).toEqual({
        ok: false,
        errors: { form: null, fields: { key: "Bad key." } },
      });
    });

    it("returns the session text for an HTML 403", async () => {
      stubFetch(async () => new Response("<h1>CSRF</h1>", { status: 403 }));
      expect(await verifyEmail("k")).toEqual({
        ok: false,
        errors: {
          form: "Your session expired. Reload the page and try again.",
          fields: {},
        },
      });
    });
  });

  describe("requestPasswordReset", () => {
    beforeEach(() => setCsrfCookie("t"));

    it("posts the address with the CSRF header and returns ok for 200", async () => {
      const stub = stubFetch(async () => jsonResponse({ status: 200 }, 200));
      expect(await requestPasswordReset("a@example.com")).toEqual({ ok: true });
      const request = stub.mock.calls[0][0];
      expect(describeCall(request)).toBe(`POST ${BASE}/auth/password/request`);
      expect(request.headers.get("X-CSRFToken")).toBe("t");
      expect(await request.json()).toEqual({ email: "a@example.com" });
    });

    it("returns the allauth text of the email field for 400", async () => {
      stubFetch(async () =>
        jsonResponse({ errors: [{ message: "Bad.", param: "email" }] }, 400),
      );
      expect(await requestPasswordReset("x")).toEqual({
        ok: false,
        errors: { form: null, fields: { email: "Bad." } },
      });
    });

    it("returns the session text for an HTML 403", async () => {
      stubFetch(async () => new Response("<h1>CSRF</h1>", { status: 403 }));
      expect(await requestPasswordReset("a@example.com")).toEqual({
        ok: false,
        errors: {
          form: "Your session expired. Reload the page and try again.",
          fields: {},
        },
      });
    });
  });

  describe("resetPassword", () => {
    beforeEach(() => setCsrfCookie("t"));

    it.each([200, 401])(
      "posts the key and the password with the CSRF header and accepts %s",
      async (status) => {
        const stub = stubFetch(async () => jsonResponse({}, status));
        expect(await resetPassword("MQ:1x", "new-secret-1")).toEqual({
          ok: true,
        });
        const request = stub.mock.calls[0][0];
        expect(describeCall(request)).toBe(`POST ${BASE}/auth/password/reset`);
        expect(request.headers.get("X-CSRFToken")).toBe("t");
        expect(await request.json()).toEqual({
          key: "MQ:1x",
          password: "new-secret-1",
        });
      },
    );

    it("returns the allauth texts of the key and password fields for 400", async () => {
      stubFetch(async () =>
        jsonResponse(
          {
            errors: [
              { message: "Bad key.", param: "key" },
              { message: "Too short.", param: "password" },
            ],
          },
          400,
        ),
      );
      expect(await resetPassword("old", "x")).toEqual({
        ok: false,
        errors: {
          form: null,
          fields: { key: "Bad key.", password: "Too short." },
        },
      });
    });

    it("returns the session text for an HTML 403", async () => {
      stubFetch(async () => new Response("<h1>CSRF</h1>", { status: 403 }));
      expect(await resetPassword("k", "p")).toEqual({
        ok: false,
        errors: {
          form: "Your session expired. Reload the page and try again.",
          fields: {},
        },
      });
    });
  });

  describe("logout", () => {
    it("sends DELETE with the CSRF header and accepts the 401 answer", async () => {
      setCsrfCookie("out-token");
      const stub = stubFetch(async () => jsonResponse({}, 401));
      await expect(logout()).resolves.toBeUndefined();
      const request = stub.mock.calls[0][0];
      expect(describeCall(request)).toBe(`DELETE ${BASE}/auth/session`);
      expect(request.headers.get("X-CSRFToken")).toBe("out-token");
    });

    it.each([200, 403, 500])("rejects for the answer %s", async (status) => {
      setCsrfCookie("t");
      stubFetch(async () => jsonResponse({}, status));
      await expect(logout()).rejects.toThrow();
    });
  });
});
