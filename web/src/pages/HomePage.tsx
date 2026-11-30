import { useEffect, useState } from "react";

import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";

const HEALTH_TIMEOUT_MS = 5000;

type ApiStatus = "checking" | "ok" | "not available";

async function readApiStatus(signal: AbortSignal): Promise<ApiStatus> {
  try {
    const { data } = await api.GET("/api/v1/health/", { signal });
    return data?.status === "ok" ? "ok" : "not available";
  } catch {
    return "not available";
  }
}

/** Show the email address of the user, the state of the API, and a Log out button. */
export default function HomePage() {
  const { state, logout } = useAuth();
  const [status, setStatus] = useState<ApiStatus>("checking");

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
    let active = true;
    readApiStatus(controller.signal).then((result) => {
      clearTimeout(timer);
      if (active) {
        setStatus(result);
      }
    });
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, []);

  return (
    <main>
      <h1>compressor-log</h1>
      {state.status === "user" && <p>Logged in as {state.email}</p>}
      <p>API: {status}</p>
      <button type="button" onClick={() => void logout()}>
        Log out
      </button>
    </main>
  );
}
