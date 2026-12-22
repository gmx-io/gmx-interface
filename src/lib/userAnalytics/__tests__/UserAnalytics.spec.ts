import { afterEach, describe, expect, it, vi } from "vitest";

import { UTM_PARAMS_KEY } from "config/localStorage";
import type { UserAnalyticsEventItem } from "lib/oracleKeeperFetcher";

import { captureLandingReferralCode, getLandingReferralCode } from "../../../../landing/src/utils/referralCode";
import { captureLandingUtmParams } from "../../../../landing/src/utils/utm";
import { setSessionId } from "../sessionId";
import { userAnalytics } from "../UserAnalytics";

const { sendBatchItems } = vi.hoisted(() => ({ sendBatchItems: vi.fn() }));

vi.mock("../../metrics/Metrics", () => ({
  metrics: { sendBatchItems, pushBatchItem: vi.fn() },
}));

describe("UserAnalytics", () => {
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it("sends the events from before the common params once, also when the analytics request fails TRD-164", async () => {
    vi.useFakeTimers();
    sendBatchItems.mockRejectedValue(new Error("Failed to fetch"));

    userAnalytics.pushEvent({ event: "NotificationsAction", data: { action: "DailyState" } });
    userAnalytics.pushEvent({ event: "NotificationsAction", data: { action: "Tap" } });
    userAnalytics.setCommonEventParams({
      ...userAnalytics.commonEventParams,
      isInited: true,
    });
    await vi.advanceTimersByTimeAsync(2000);

    expect(sendBatchItems).toHaveBeenCalledOnce();
    expect(
      sendBatchItems.mock.calls[0][0].map((item: UserAnalyticsEventItem) => item.payload.customFields.action)
    ).toEqual(["DailyState", "Tap"]);
  });

  it("forwards the referral and campaign tags captured from a landing link TRD-308", ({ onTestFinished }) => {
    const originalUrl = window.location.href;
    onTestFinished(() => window.history.replaceState(null, "", originalUrl));
    window.history.replaceState(
      null,
      "",
      "/?ref=testrelease112&utm_source=newsletter&utm_medium=email&utm_campaign=spring%26summer&utm_term=trade&utm_content=banner"
    );
    captureLandingReferralCode();
    captureLandingUtmParams();

    const url = new URL(
      `https://app.gmx.io/trade?${userAnalytics.getSessionForwardParams()}&ref=${getLandingReferralCode()}`
    );
    expect(url.searchParams.getAll("ref")).toEqual(["testrelease112"]);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      utm_source: "newsletter",
      utm_medium: "email",
      utm_campaign: "spring&summer",
      utm_term: "trade",
      utm_content: "banner",
    });
  });

  it("forwards stored campaign tags as single values that cannot add a referral code TRD-308", () => {
    setSessionId("landing-session");
    localStorage.setItem(
      UTM_PARAMS_KEY,
      JSON.stringify({
        source: "newsletter",
        medium: "email",
        campaign: "spring&ref=ATTACKER",
        term: "trading tips",
        content: "x#/trade?ref=ATTACKER",
        utmString:
          "utm_source=newsletter&utm_medium=email&utm_campaign=spring&ref=ATTACKER&utm_term=trading tips&utm_content=x#/trade?ref=ATTACKER",
      })
    );

    const url = new URL(`https://app.gmx.io/trade?${userAnalytics.getSessionForwardParams()}&ref=SHARECODE`);

    expect(url.hash).toBe("");
    expect(url.searchParams.getAll("ref")).toEqual(["SHARECODE"]);
    expect(url.searchParams.get("sessionId")).toBe("landing-session");
    expect(url.searchParams.get("utm_source")).toBe("newsletter");
    expect(url.searchParams.get("utm_medium")).toBe("email");
    expect(url.searchParams.get("utm_campaign")).toBe("spring&ref=ATTACKER");
    expect(url.searchParams.get("utm_term")).toBe("trading tips");
    expect(url.searchParams.get("utm_content")).toBe("x#/trade?ref=ATTACKER");
  });
});
