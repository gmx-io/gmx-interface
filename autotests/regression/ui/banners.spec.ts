import { expect, type Page } from "@playwright/test";

import {
  chainAnnouncements,
  datedChainAnnouncements,
  hideTopRightMessages,
  mockUiFlags,
} from "../fixtures/announcements";
import { test } from "../fixtures/browser";

const DAY = 24 * 60 * 60 * 1000;

function banner(page: Page, title: string | RegExp) {
  return page.getByTestId("announcement-banner").filter({ hasText: title });
}

function whatsNewCard(page: Page) {
  return page.getByRole("region", { name: "What's new" });
}

test("2.24 the KLI service-disruption banner shows while its flag is on, dismisses for a day, returns after the cooldown and hides when the flag is off", async ({
  page,
  context,
}) => {
  const now = Date.now();
  await page.clock.install({ time: now });
  const flags = await mockUiFlags(context, { showServiceDisruptionBanner: true });
  await page.goto("/pools", { waitUntil: "domcontentloaded" });
  const disruption = banner(page, "Service disruption");
  await expect(disruption).toBeVisible();
  await expect(disruption).toContainText("Trading may be temporarily unavailable");
  await disruption.getByTestId("announcement-banner-close").click();
  await expect(disruption).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => Number(localStorage.getItem("ui-flag-event-dismissed-service-disruption"))))
    .toBeGreaterThanOrEqual(now);

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText("TVL in vaults and pools", { exact: true })).toBeVisible();
  await expect(disruption).toHaveCount(0);

  await page.clock.setSystemTime(now + DAY + 60_000);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(disruption).toBeVisible();

  flags.showServiceDisruptionBanner = false;
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText("TVL in vaults and pools", { exact: true })).toBeVisible();
  await expect(page.getByTestId("whats-new-toast-container")).toBeAttached();
  await expect(disruption).toHaveCount(0);
});

test("2.24 a KLI flag-gated listing appears in What's new only while its flag is on", async ({
  page,
  context,
  chainId,
}) => {
  // Without a start date a listing is live until its end, so the newest two are both live before the earlier end.
  const [event, ...rest] = chainAnnouncements(chainId)
    .filter((candidate) => candidate.flagId && candidate.title && !candidate.startDate)
    .sort((a, b) => b.end - a.end);
  const other = rest.find((candidate) => candidate.flagId !== event.flagId);
  if (!other) return test.skip(true, "Fewer than two flag-gated announcements without a start date target this chain");
  await page.clock.install({ time: other.end - 60 * 60 * 1000 });
  const flags = await mockUiFlags(context, { [event.flagId!]: true, [other.flagId!]: true });
  await page.goto("/pools", { waitUntil: "domcontentloaded" });
  const whatsNew = whatsNewCard(page);
  await expect(whatsNew.getByText(event.title!, { exact: true }).last()).toBeAttached();
  await expect(whatsNew.getByRole("link", { name: "See more" }).first()).toBeVisible();

  flags[event.flagId!] = false;
  await page.reload({ waitUntil: "domcontentloaded" });
  // The card holds the titles of all its slides, so once the other listing shows, a missing title means it is off.
  await expect(whatsNew.getByText(other.title!, { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(whatsNew.getByText(event.title!, { exact: true })).toHaveCount(0);
});

test("2.24 the Update available banner offers a reload for a newer build and its dismissal snoozes it", async ({
  page,
}) => {
  // Fast-forwarding leaves the page's animation timeline behind the clock, so a What's new card shown after the
  // dismissal would not finish its exit and the banner could not take the slot back. Keep the slot to this banner.
  await hideTopRightMessages(page);
  await page.clock.install();
  // A newer build id on the app shell; the debug flag makes the running build "1".
  await page.route(
    (url) => url.pathname === "/",
    async (route) => {
      if (route.request().resourceType() !== "fetch") return route.fallback();
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><meta name="gmx-pwa-build-id" content="2">',
      });
    }
  );
  await page.goto("/pools?appUpdateDebug=1", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("TVL in vaults and pools", { exact: true })).toBeVisible();
  // An interacted session gets the banner instead of a silent reload.
  await page.keyboard.press("Shift");
  await page.clock.fastForward(6_000);
  const update = banner(page, "Update available");
  await expect(update).toBeVisible();
  await expect(update).toContainText("A new version of GMX is ready");
  await expect(update.getByText("Reload now", { exact: true })).toBeVisible();
  await update.getByTestId("announcement-banner-close").click();
  await expect(update).toHaveCount(0);
  await page.clock.fastForward(12_000);
  await expect(update).toHaveCount(0);
  await page.clock.fastForward(30_000);
  await expect(update).toBeVisible();
});

test("2.24 the top-right corner shows one message at a time: an outage warning first, What's new after it is closed", async ({
  page,
  context,
  chainId,
}) => {
  const latest = datedChainAnnouncements(chainId)
    .filter((event) => event.isActive && !event.flagId && event.title)
    .sort((a, b) => b.start - a.start)[0];
  expect(latest, "a titled, always-on announcement in src/config/events.tsx").toBeDefined();
  await page.clock.install({ time: latest.start + 60 * 60 * 1000 });
  await mockUiFlags(context, { showServiceDisruptionBanner: true });
  await page.goto("/pools", { waitUntil: "domcontentloaded" });
  const cards = page.getByTestId("whats-new-toast-container").getByTestId("announcement-banner");
  const disruption = banner(page, "Service disruption");
  await expect(disruption).toBeVisible();
  await expect(cards).toHaveCount(1);
  await disruption.getByTestId("announcement-banner-close").click();
  await expect(whatsNewCard(page)).toBeVisible();
  await expect(whatsNewCard(page).getByText(latest.title!, { exact: true }).first()).toBeAttached();
  await expect(cards).toHaveCount(1);
});
