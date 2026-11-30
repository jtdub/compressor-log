import type { FormErrors } from "../api/errors";

/** Show the error text of one field. Show nothing when the text is missing. */
export function FieldError({ id, text }: { id: string; text?: string }) {
  return text ? (
    <p id={id} role="alert">
      {text}
    </p>
  ) : null;
}

/** Return the texts for the form: the form error and the errors of fields that the form does not show. */
export function formErrorTexts(
  errors: FormErrors,
  shownFields: string[],
): string[] {
  const hiddenFieldTexts = Object.entries(errors.fields)
    .filter(([name]) => !shownFields.includes(name))
    .map(([, text]) => text);
  return [errors.form, ...hiddenFieldTexts].filter(
    (text): text is string => text !== null,
  );
}
