import { describe, expect, it } from "vitest";

import { toFormErrors } from "./errors";

const FALLBACK = "The request failed. Try again.";

describe("toFormErrors", () => {
  it("maps a detail text to the form text", () => {
    expect(toFormErrors({ detail: "You cannot do this." })).toEqual({
      form: "You cannot do this.",
      fields: {},
    });
  });

  it("maps each field list to the first text of the field", () => {
    expect(
      toFormErrors({
        email: ["Enter a valid email.", "Second."],
        role: ["No."],
      }),
    ).toEqual({
      form: null,
      fields: { email: "Enter a valid email.", role: "No." },
    });
  });

  it("maps non_field_errors to the form text", () => {
    expect(
      toFormErrors({ non_field_errors: ["Bad pair.", "Second."] }),
    ).toEqual({
      form: "Bad pair.",
      fields: {},
    });
  });

  it("maps the allauth errors with a param to the field", () => {
    const body = {
      status: 400,
      errors: [
        { message: "Enter a valid email.", code: "invalid", param: "email" },
        { message: "Too short.", code: "too_short", param: "password" },
      ],
    };
    expect(toFormErrors(body)).toEqual({
      form: null,
      fields: { email: "Enter a valid email.", password: "Too short." },
    });
  });

  it("maps an allauth error without a param to the form text", () => {
    const body = {
      status: 400,
      errors: [{ message: "Wrong login.", code: "x" }],
    };
    expect(toFormErrors(body)).toEqual({ form: "Wrong login.", fields: {} });
  });

  it("keeps the first text when a field has two allauth errors", () => {
    const body = {
      errors: [
        { message: "First.", param: "email" },
        { message: "Second.", param: "email" },
      ],
    };
    expect(toFormErrors(body).fields).toEqual({ email: "First." });
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["a string", "<html>CSRF verification failed.</html>"],
    ["a number", 403],
    ["an array", ["a"]],
    ["an empty object", {}],
    ["a detail that is not text", { detail: 5 }],
    ["an empty field list", { email: [] }],
    ["an errors value that is not a list", { errors: "x" }],
    ["errors entries that are not objects", { errors: [null, 3, {}] }],
  ])("gives the fallback text for %s", (_name, body) => {
    expect(toFormErrors(body)).toEqual({ form: FALLBACK, fields: {} });
  });
});
