import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { noSession, ROUTES, stubRoutes } from "./test/http";
import { renderApp } from "./test/render";

describe("App", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("shows the login page to an anonymous visitor of /", async () => {
    stubRoutes({ [ROUTES.session]: noSession });
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "Log in" })).toBeTruthy();
  });
});
