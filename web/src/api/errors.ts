/** Error texts for a form: one text for the form and one text for each field. */
export type FormErrors = {
  form: string | null;
  fields: Record<string, string>;
};

const FALLBACK_TEXT = "The request failed. Try again.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firstText(value: unknown): string | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const text = value.find((item): item is string => typeof item === "string");
  return text ?? null;
}

function addAllauthErrors(errors: unknown, result: FormErrors) {
  if (!Array.isArray(errors)) {
    return;
  }
  for (const error of errors) {
    if (!isRecord(error) || typeof error.message !== "string") {
      continue;
    }
    if (typeof error.param === "string") {
      result.fields[error.param] ??= error.message;
    } else {
      result.form ??= error.message;
    }
  }
}

/** Map an error body of the API or of allauth to form texts. Never throws. */
export function toFormErrors(body: unknown): FormErrors {
  const result: FormErrors = { form: null, fields: {} };
  if (isRecord(body)) {
    if (typeof body.detail === "string") {
      result.form = body.detail;
    }
    addAllauthErrors(body.errors, result);
    for (const [key, value] of Object.entries(body)) {
      const text = firstText(value);
      if (text === null) {
        continue;
      }
      if (key === "non_field_errors") {
        result.form ??= text;
      } else {
        result.fields[key] ??= text;
      }
    }
  }
  if (result.form === null && Object.keys(result.fields).length === 0) {
    result.form = FALLBACK_TEXT;
  }
  return result;
}
