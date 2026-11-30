/** Error texts for a form: one text for the form and one text for each field. */
export type FormErrors = {
  form: string | null;
  fields: Record<string, string>;
};

export const FALLBACK_TEXT = "The request failed. Try again.";

export const CSRF_FAILED_TEXT =
  "Your session expired. Reload the page and try again.";

/** Return true for a 403 body that is a CSRF failure: a JSON detail that starts with "CSRF Failed", or a body that is not JSON. */
export function isCsrfFailure(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return true;
  }
  const { detail } = error as { detail?: unknown };
  return typeof detail === "string" && detail.startsWith("CSRF Failed");
}

type Body = Record<string, unknown>;

function isBody(value: unknown): value is Body {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firstText(list: unknown): string | undefined {
  return Array.isArray(list)
    ? list.find((item): item is string => typeof item === "string")
    : undefined;
}

/** Map an error body of the API or of allauth to form texts. Never throws. */
export function toFormErrors(body: unknown): FormErrors {
  const result: FormErrors = { form: null, fields: {} };
  const record: Body = isBody(body) ? body : {};
  if (typeof record.detail === "string") {
    result.form = record.detail;
  }
  const allauthErrors: unknown[] = Array.isArray(record.errors)
    ? record.errors
    : [];
  for (const error of allauthErrors.filter(isBody)) {
    if (typeof error.message !== "string") {
      continue;
    }
    if (typeof error.param === "string") {
      result.fields[error.param] ??= error.message;
    } else {
      result.form ??= error.message;
    }
  }
  for (const [key, value] of Object.entries(record)) {
    const text = firstText(value);
    if (key === "non_field_errors") {
      result.form ??= text ?? null;
    } else if (text !== undefined) {
      result.fields[key] ??= text;
    }
  }
  const isEmpty = result.form === null && !Object.keys(result.fields).length;
  return isEmpty ? { form: FALLBACK_TEXT, fields: {} } : result;
}
