import { describe, expect, it } from "vitest";

import { toFormErrors } from "./errors";

const FALLBACK = { form: "The request failed. Try again.", fields: {} };

describe("toFormErrors", () => {
  it.each([
    ["a detail text to the form text", { detail: "No." }, "No.", {}],
    [
      "each field list to the first text of the field",
      { email: ["Bad.", "Second."], role: ["No."] },
      null,
      { email: "Bad.", role: "No." },
    ],
    [
      "non_field_errors to the form text",
      { non_field_errors: ["Bad pair.", "Second."] },
      "Bad pair.",
      {},
    ],
    [
      "the allauth errors with a param to the fields",
      {
        errors: [
          { message: "Bad.", code: "invalid", param: "email" },
          { message: "Short.", code: "too_short", param: "password" },
        ],
      },
      null,
      { email: "Bad.", password: "Short." },
    ],
    [
      "an allauth error without a param to the form text",
      { errors: [{ message: "Wrong login.", code: "x" }] },
      "Wrong login.",
      {},
    ],
    [
      "the first text when a field has two allauth errors",
      {
        errors: [
          { message: "First.", param: "email" },
          { message: "Second.", param: "email" },
        ],
      },
      null,
      { email: "First." },
    ],
  ])("maps %s", (_name, body, form, fields) => {
    expect(toFormErrors(body)).toEqual({ form, fields });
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
    expect(toFormErrors(body)).toEqual(FALLBACK);
  });
});
