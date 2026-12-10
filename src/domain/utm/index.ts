import { useEffect, useState } from "react";
import shallowEqual from "shallowequal";

import { UTM_PARAMS_KEY } from "config/localStorage";
import useRouteQuery from "lib/useRouteQuery";

export const UTM_KEYS = ["source", "medium", "campaign", "term", "content"] as const;
type UtmParams = Partial<Record<(typeof UTM_KEYS)[number], string>>;
const MAX_UTM_VALUE_LENGTH = 50;

function writeStoredUtmParams(params: UtmParams) {
  try {
    window.localStorage.setItem(UTM_PARAMS_KEY, JSON.stringify(params));
  } catch {
    // noop
  }
}

export function useUtmParams() {
  const [storedUtmParams, setStoredUtmParams] = useState<UtmParams | undefined>(getStoredUtmParams);
  const query = useRouteQuery();

  useEffect(() => {
    const utmParams = UTM_KEYS.reduce((acc, param) => {
      const value = query.get(`utm_${param}`);
      if (value && value.length < MAX_UTM_VALUE_LENGTH) {
        acc[param] = value;
      }
      return acc;
    }, {} as UtmParams);

    if (Object.keys(utmParams).length > 0 && !shallowEqual(utmParams, storedUtmParams)) {
      writeStoredUtmParams(utmParams);
      setStoredUtmParams(utmParams);
    }
  }, [query, storedUtmParams]);

  return storedUtmParams;
}

export function getStoredUtmParams(): UtmParams | undefined {
  try {
    const storedParams = window.localStorage.getItem(UTM_PARAMS_KEY);
    if (!storedParams) return undefined;
    return JSON.parse(storedParams) as UtmParams;
  } catch {
    return undefined;
  }
}
