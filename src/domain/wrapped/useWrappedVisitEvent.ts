import { useEffect, useRef } from "react";

import { getIsFlagEnabled } from "config/ab";
import { REFERRAL_CODE_QUERY_PARAM } from "lib/legacy";
import { WRAPPED_UTM_SOURCE } from "lib/shareImage";
import { userAnalytics } from "lib/userAnalytics";
import type { WrappedActionEvent } from "lib/userAnalytics/types";

/** The landing page's first path segment: "wrapped", "trade"; an empty path is "home" */
export function getWrappedVisitData(location: Pick<Location, "pathname" | "search">) {
  const params = new URLSearchParams(location.search);

  if (params.get("utm_source") !== WRAPPED_UTM_SOURCE) return undefined;

  return {
    action: "visitFromWrapped" as const,
    hasReferralCode: Boolean(params.get(REFERRAL_CODE_QUERY_PARAM)),
    landingPage: location.pathname.split("/").find(Boolean) ?? "home",
  };
}

export function useWrappedVisitEvent() {
  // read on the first render: the app drops ?ref= and redirects /wrapped before effects run
  const visit = useRef(getIsFlagEnabled("wrapped2026") ? getWrappedVisitData(window.location) : undefined).current;

  useEffect(() => {
    if (!visit) return;

    userAnalytics
      .pushEvent<WrappedActionEvent>({ event: "wrapped2026Action", data: visit }, { onlyOncePerSession: true })
      .catch(() => undefined);
  }, [visit]);
}
