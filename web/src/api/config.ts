import { useEffect, useState } from "react";

import { api } from "./client";

/** Return saas_mode of the API, or null until the API answers. A failed request gives false. */
export function useSaasMode(): boolean | null {
  const [saasMode, setSaasMode] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    api
      .GET("/api/v1/config/")
      .then(({ data }) => data?.saas_mode === true)
      .catch(() => false)
      .then((value) => {
        if (active) {
          setSaasMode(value);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return saasMode;
}
