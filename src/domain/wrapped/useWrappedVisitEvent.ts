import once from "lodash/once";
import { useEffect } from "react";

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

// read on the first render, as the app drops ?ref= and redirects /wrapped before effects run, and kept for the page
// load, as a network switch mounts the app again
const getLandingVisit = once(() => ({ data: getWrappedVisitData(window.location), isSent: false }));

export function useWrappedVisitEvent() {
  const visit = getLandingVisit();
  const { isConfirmed } = useWrappedAvailability();

  useEffect(() => {
    if (!visit.data || !isConfirmed || visit.isSent) return;

    visit.isSent = true;
    userAnalytics
      .pushEvent<WrappedActionEvent>({ event: "wrapped2026Action", data: visit.data }, { onlyOncePerSession: true })
      .catch(() => undefined);
  }, [isConfirmed, visit]);
}
