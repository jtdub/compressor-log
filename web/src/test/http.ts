import { vi } from "vitest";

/** Build a JSON response with the given body and status. */
export function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Replace the global fetch with a stub that calls the implementation. */
export function stubFetch(
  implementation: (request: Request) => Promise<Response>,
) {
  const stub = vi.fn(implementation);
  vi.stubGlobal("fetch", stub);
  return stub;
}
