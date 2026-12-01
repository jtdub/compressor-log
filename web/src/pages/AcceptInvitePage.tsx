import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { api } from "../api/client";
import {
  CSRF_FAILED_TEXT,
  FALLBACK_TEXT,
  isCsrfFailure,
  toFormErrors,
  type FormErrors,
} from "../api/errors";
import type { components } from "../api/schema";
import { useAuth, type AuthState } from "../auth/AuthContext";
import { ROLE_NAMES } from "../orgs/roles";
import { FieldError, formErrorTexts } from "./FormErrors";

type Invite = components["schemas"]["InviteLookupResult"];
type Panel = "form" | "accept" | "login" | "wrong";
type View =
  | { kind: "loading" }
  | { kind: "invalid" }
  | { kind: "failed"; errors: FormErrors }
  | { kind: "found"; invite: Invite };

const INPUTS = [
  ["first_name", "First name", "given-name"],
  ["last_name", "Last name", "family-name"],
  ["password", "Password", "new-password"],
];
const SHOWN_FIELDS = INPUTS.map(([name]) => name);
const NOT_VALID_TEXT =
  "This invite is not valid. Ask the person who invited you to send a new invite.";
const DENIED_CODES = ["wrong_account", "login_required"];
const FALLBACK_ERRORS: FormErrors = { form: FALLBACK_TEXT, fields: {} };

async function lookUp(token: string): Promise<View> {
  try {
    const { data, error, response } = await api.POST(
      "/api/v1/invites/lookup/",
      { body: { token } },
    );
    if (data) {
      return { kind: "found", invite: data };
    }
    return response.status === 404
      ? { kind: "invalid" }
      : { kind: "failed", errors: toFormErrors(error) };
  } catch {
    return { kind: "failed", errors: FALLBACK_ERRORS };
  }
}

function panelOf(invite: Invite, auth: AuthState): Panel | null {
  if (auth.status === "loading") {
    return null;
  }
  if (auth.status === "user") {
    return auth.email.toLowerCase() === invite.email.toLowerCase()
      ? "accept"
      : "wrong";
  }
  return invite.account_exists ? "login" : "form";
}

function isDenied(error: unknown): boolean {
  const { code } = (error ?? {}) as { code?: unknown };
  return typeof code === "string" && DENIED_CODES.includes(code);
}

function errorTexts(errors: FormErrors, shown: string[]) {
  return formErrorTexts(errors, shown).map((text) => (
    <p key={text} role="alert">
      {text}
    </p>
  ));
}

/** Show the invite of the link. The login of the visitor decides the action. A new token starts a new lookup. */
export default function AcceptInvitePage() {
  const { token = "" } = useParams();
  return <InviteView key={token} token={token} />;
}

function InviteView({ token }: { token: string }) {
  const [view, setView] = useState<View>({ kind: "loading" });
  const { state: auth } = useAuth();
  const looked = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (looked.current) {
      return;
    }
    looked.current = true;
    lookUp(token).then(setView);
  }, [token]);

  const panel = view.kind === "found" ? panelOf(view.invite, auth) : null;
  const waiting =
    view.kind === "loading" || (view.kind === "found" && panel === null);
  const stage = panel ?? view.kind;

  useEffect(() => {
    if (!waiting) {
      heading.current?.focus();
    }
  }, [stage, waiting]);

  return (
    <main>
      <h1 ref={heading} tabIndex={-1}>
        Accept your invite
      </h1>
      <p role="status">{waiting ? "The app checks your invite." : ""}</p>
      {view.kind === "invalid" && <p role="alert">{NOT_VALID_TEXT}</p>}
      {view.kind === "failed" && errorTexts(view.errors, [])}
      {view.kind === "found" && (
        <>
          <p>
            {view.invite.org_name} invited you as{" "}
            {ROLE_NAMES[view.invite.role as keyof typeof ROLE_NAMES]}.
          </p>
          <p>The invite is for {view.invite.email}.</p>
          {panel === "login" && (
            <>
              <p>This address already has an account.</p>
              <p>
                <Link
                  to={`/login?next=/accept-invite/${encodeURIComponent(token)}`}
                >
                  Log in
                </Link>{" "}
                with that address to accept the invite.
              </p>
            </>
          )}
          {panel === "wrong" && <WrongAccount email={view.invite.email} />}
          {(panel === "form" || panel === "accept") && (
            <AcceptForm
              token={token}
              withPassword={panel === "form"}
              onInvalid={() => setView({ kind: "invalid" })}
            />
          )}
        </>
      )}
    </main>
  );
}

function WrongAccount({ email }: { email: string }) {
  const { logout } = useAuth();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function handleLogout() {
    if (busy) {
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      await logout();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p>
        You are logged in with a different email address. Log out to accept the
        invite for {email}.
      </p>
      <button type="button" aria-disabled={busy} onClick={handleLogout}>
        Log out
      </button>
      {failed && <p role="alert">Log out failed. Try again.</p>}
    </>
  );
}

function AcceptForm({
  token,
  withPassword,
  onInvalid,
}: {
  token: string;
  withPassword: boolean;
  onInvalid: () => void;
}) {
  const [errors, setErrors] = useState<FormErrors | null>(null);
  const [busy, setBusy] = useState(false);
  const { refresh } = useAuth();
  const navigate = useNavigate();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) {
      return;
    }
    const data = new FormData(event.currentTarget);
    setBusy(true);
    let accepted = false;
    try {
      const {
        data: result,
        error,
        response,
      } = await api.POST("/api/v1/invites/accept/", {
        body: withPassword
          ? {
              token,
              password: String(data.get("password")),
              first_name: String(data.get("first_name")),
              last_name: String(data.get("last_name")),
            }
          : { token },
      });
      accepted = result !== undefined;
      if (accepted) {
        await refresh().catch(() => undefined);
        navigate("/", { replace: true });
      } else if (response.status === 404) {
        onInvalid();
      } else if (response.status === 403 && isCsrfFailure(error)) {
        setErrors({ form: CSRF_FAILED_TEXT, fields: {} });
      } else {
        setErrors(toFormErrors(error));
        if (isDenied(error)) {
          await refresh().catch(() => undefined);
        }
      }
    } catch {
      setErrors(FALLBACK_ERRORS);
    } finally {
      setBusy(accepted);
    }
  }

  const fields = errors?.fields ?? {};
  return (
    <form onSubmit={handleSubmit}>
      {errors && errorTexts(errors, SHOWN_FIELDS)}
      {withPassword &&
        INPUTS.map(([name, label, autoComplete]) => (
          <Fragment key={name}>
            <label>
              {label}
              <input
                name={name}
                type={name === "password" ? "password" : "text"}
                autoComplete={autoComplete}
                required={name === "password"}
                aria-describedby={fields[name] ? `${name}-error` : undefined}
              />
            </label>
            <FieldError id={`${name}-error`} text={fields[name]} />
          </Fragment>
        ))}
      <button type="submit" aria-disabled={busy}>
        {withPassword ? "Accept invite" : "Accept"}
      </button>
    </form>
  );
}
