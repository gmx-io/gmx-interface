import { useEffect, useRef } from "react";

import { REFERRAL_CODE_QUERY_PARAM } from "lib/legacy";
import { WRAPPED_UTM_SOURCE } from "lib/shareImage";
import { userAnalytics } from "lib/userAnalytics";
import type { WrappedActionEvent } from "lib/userAnalytics/types";

import { useWrappedAvailability } from "./useWrappedAvailability";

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
  const visit = useRef(getWrappedVisitData(window.location)).current;
  const { isEnabled } = useWrappedAvailability();
  const isSent = useRef(false);

  useEffect(() => {
    if (!visit || !isEnabled || isSent.current) return;

    isSent.current = true;
    userAnalytics
      .pushEvent<WrappedActionEvent>({ event: "wrapped2026Action", data: visit }, { onlyOncePerSession: true })
      .catch(() => undefined);
  }, [isEnabled, visit]);
}
