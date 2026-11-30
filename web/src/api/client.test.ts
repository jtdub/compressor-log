import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { stubFetch, jsonResponse } from "../test/http";
import { api, csrfMiddleware } from "./client";

function clearCsrfCookie() {
  document.cookie = "csrftoken=; max-age=0; path=/";
}

function middlewareInput(method: string) {
  const request = new Request("http://localhost:3000/api/v1/orgs/", { method });
  const input = { request } as unknown as Parameters<
    NonNullable<typeof csrfMiddleware.onRequest>
  >[0];
  return { request, input };
}

describe("csrfMiddleware", () => {
  beforeEach(clearCsrfCookie);

  afterEach(() => {
    clearCsrfCookie();
    vi.unstubAllGlobals();
  });

  it("adds the X-CSRFToken header to a POST and not to a GET or a HEAD", async () => {
    document.cookie = "csrftoken=token-1; path=/";
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const { request, input } = middlewareInput(method);
      await csrfMiddleware.onRequest?.(input);
      expect(request.headers.get("X-CSRFToken")).toBe("token-1");
    }
    for (const method of ["GET", "HEAD"]) {
      const { request, input } = middlewareInput(method);
      await csrfMiddleware.onRequest?.(input);
      expect(request.headers.get("X-CSRFToken")).toBeNull();
    }
  });

  it("is registered on the api client", async () => {
    document.cookie = "csrftoken=token-2; path=/";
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
        document.cookie = "csrftoken=from-config; path=/";
      }
      return jsonResponse({}, 200);
    });
    await api.POST("/api/v1/orgs/", { body: { name: "Org" } });
    const calls = stub.mock.calls.map(([request]) => request);
    expect(calls.map((request) => request.method)).toEqual(["GET", "POST"]);
    expect(calls[0].url).toMatch(/\/api\/auth\/browser\/v1\/config$/);
    expect(calls[0].credentials).toBe("same-origin");
    expect(calls[1].headers.get("X-CSRFToken")).toBe("from-config");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("sends no header when config sets no cookie", async () => {
    const stub = stubFetch(async () => jsonResponse({}, 200));
    await api.POST("/api/v1/orgs/", { body: { name: "Org" } });
    const post = stub.mock.calls[1][0];
    expect(post.headers.get("X-CSRFToken")).toBeNull();
  });
});
