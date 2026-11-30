import { act, cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderApp } from "./test/render";
import { jsonResponse, stubFetch } from "./test/http";

describe("App", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("shows the app name", () => {
    stubFetch(() => new Promise<Response>(() => {}));
    renderApp("/");
    expect(
      screen.getByRole("heading", { name: "compressor-log" }),
    ).toBeTruthy();
    expect(screen.getByText("API: checking")).toBeTruthy();
  });

  it("shows API: ok when the health request succeeds", async () => {
    stubFetch(async () => jsonResponse({ status: "ok" }, 200));
    renderApp("/");
    expect(await screen.findByText("API: ok")).toBeTruthy();
  });

  it("shows API: not available when the API returns 503", async () => {
    stubFetch(async () => jsonResponse({ status: "unavailable" }, 503));
    renderApp("/");
    expect(await screen.findByText("API: not available")).toBeTruthy();
  });

  it("shows API: not available when the request fails", async () => {
    stubFetch(async () => {
      throw new TypeError("Failed to fetch");
    });
    renderApp("/");
    expect(await screen.findByText("API: not available")).toBeTruthy();
  });

  it("shows API: not available when the API does not answer in 5 seconds", async () => {
    vi.useFakeTimers();
    stubFetch(
      (request) =>
        new Promise<Response>((_resolve, reject) => {
          request.signal.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );
    renderApp("/");
    expect(screen.getByText("API: checking")).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(4999));
    expect(screen.getByText("API: checking")).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByText("API: not available")).toBeTruthy();
  });
});
