import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";

import { verifyEmail } from "../api/auth";
import { FALLBACK_TEXT, type FormErrors } from "../api/errors";
import { formErrorTexts } from "./FormErrors";

type Outcome = "checking" | "verified" | { errors: FormErrors };

/** Verify the email address with the key in the URL. A new key starts a new check. */
export default function VerifyEmailPage() {
  const { key = "" } = useParams();
  return <KeyCheck key={key} verifyKey={key} />;
}

/** Send the key one time, because a key works one time. */
function KeyCheck({ verifyKey: key }: { verifyKey: string }) {
  const [outcome, setOutcome] = useState<Outcome>("checking");
  const sentKey = useRef<string | null>(null);

  useEffect(() => {
    if (sentKey.current === key) {
      return;
    }
    sentKey.current = key;
    verifyEmail(key)
      .then((result) => setOutcome(result.ok ? "verified" : result))
      .catch(() => setOutcome({ errors: { form: FALLBACK_TEXT, fields: {} } }));
  }, [key]);

  return (
    <main>
      <h1>Verify your email address</h1>
      {outcome === "checking" && <p role="status">The app checks your link.</p>}
      {outcome === "verified" && <p>Your email address is verified.</p>}
      {typeof outcome === "object" &&
        formErrorTexts(outcome.errors, []).map((text) => (
          <p key={text} role="alert">
            {text}
          </p>
        ))}
      {typeof outcome === "object" && (
        <p>
          Log in to get a new link. If you already verified your address, log in
          to continue.
        </p>
      )}
      {outcome !== "checking" && (
        <Link to="/login" replace>
          Log in
        </Link>
      )}
    </main>
  );
}
