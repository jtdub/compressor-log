import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { jsonResponse, setCsrfCookie, stubFetch } from "../test/http";
import { api, csrfMiddleware } from "./client";

type OnRequestInput = Parameters<
  NonNullable<typeof csrfMiddleware.onRequest>
>[0];

async function runMiddleware(method: string): Promise<Request> {
  const request = new Request("http://localhost:3000/api/v1/orgs/", { method });
  await csrfMiddleware.onRequest?.({ request } as unknown as OnRequestInput);
  return request;
}

describe("csrfMiddleware", () => {
  beforeEach(() => setCsrfCookie(null));

  afterEach(() => {
    setCsrfCookie(null);
    vi.unstubAllGlobals();
  });

  it("adds the X-CSRFToken header to a POST and not to a GET or a HEAD", async () => {
    setCsrfCookie("token-1");
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const request = await runMiddleware(method);
      expect(request.headers.get("X-CSRFToken")).toBe("token-1");
    }
    for (const method of ["GET", "HEAD"]) {
      const request = await runMiddleware(method);
      expect(request.headers.get("X-CSRFToken")).toBeNull();
    }
  });

  it("is registered on the api client", async () => {
    setCsrfCookie("token-2");
    const stub = stubFetch(async () => jsonResponse({}, 200));
    await api.POST("/api/v1/orgs/", { body: { name: "Org" } });
    await api.GET("/api/v1/orgs/");
    const [post, get] = stub.mock.calls.map(([request]) => request);
    expect(post.headers.get("X-CSRFToken")).toBe("token-2");
    expect(get.headers.get("X-CSRFToken")).toBeNull();
  });

  it("calls GET config first when the cookie is missing", async () => {
    const stub = stubFetch(async (request) => {
      if (request.url.endsWith("/api/auth/browser/v1/config")) {
        setCsrfCookie("from-config");
      }
      return jsonResponse({}, 200);
    });
    await api.POST("/api/v1/orgs/", { body: { name: "Org" } });
    const calls = stub.mock.calls.map(([request]) => request);
    expect(calls.map((request) => request.method)).toEqual(["GET", "POST"]);
    expect(calls[0].url).toMatch(/\/api\/auth\/browser\/v1\/config$/);
    expect(calls[0].credentials).toBe("same-origin");
    expect(calls[1].headers.get("X-CSRFToken")).toBe("from-config");
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it("sends no header when config sets no cookie", async () => {
    const stub = stubFetch(async () => jsonResponse({}, 200));
    await api.POST("/api/v1/orgs/", { body: { name: "Org" } });
    expect(stub.mock.calls[1][0].headers.get("X-CSRFToken")).toBeNull();
  });
});
