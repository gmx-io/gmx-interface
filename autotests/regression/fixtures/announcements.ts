import { expect, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { WRAPPED_ANNOUNCEMENT_DISMISSED_KEY } from "../../../src/config/localStorage";

import { readRegressionAnnouncements } from "./deploymentConfig";

// Announcement dates are UTC in the "d MMM yyyy, H:mm" format.
export const announcementTime = (date: string) => Date.parse(`${date.replace(",", "")} UTC`);

// Announcements a disconnected wallet can get on this chain, from the deployed release config.
export function chainAnnouncements(chainId: number) {
  const chain = chainId === 43114 ? "AVALANCHE" : "ARBITRUM";
  return readRegressionAnnouncements()
    .filter((event) => !event.requiresOpenPosition && (!event.chains || event.chains.includes(chain)))
    .map((event) => ({ ...event, end: announcementTime(event.endDate) }));
}

export function datedChainAnnouncements(chainId: number) {
  return chainAnnouncements(chainId).flatMap((event) =>
    event.startDate ? [{ ...event, start: announcementTime(event.startDate) }] : []
  );
}

// Live flags with the given overrides, so unrelated KLI switches keep their production values. Flag-gated
// announcements and the outage banner are off unless overridden: live ones would crowd the tested message out.
export async function mockUiFlags(context: BrowserContext, overrides: Record<string, boolean> = {}) {
  const off: Record<string, boolean> = { showServiceDisruptionBanner: false };
  for (const { flagId } of readRegressionAnnouncements()) if (flagId) off[flagId] = false;
  await context.route(/\/ui-flags\/v2(?:\?|$)/, async (route) => {
    const live = await route
      .fetch()
      .then((response) => (response.ok() ? response.json() : {}))
      .catch(() => ({}));
    const flags = Object.entries({ ...off, ...overrides });
    await route.fulfill({
      json: { ...live, ...Object.fromEntries(flags.map(([name, enabled]) => [name, { enabled }])) },
    });
  });
  return overrides;
}

// What's new shows only when no other top-right message applies, so a live outage warning would hide it.
export async function dismissOutageWarning(page: Page) {
  await page.addInitScript(() =>
    localStorage.setItem("ui-flag-event-dismissed-service-disruption", String(Date.now()))
  );
}

// Marks every deployed announcement as seen and dismisses the outage warning and the Wrapped banner, so no top-right
// message shows up.
export async function hideTopRightMessages(page: Page) {
  await dismissOutageWarning(page);
  const announcements = readRegressionAnnouncements().map((event) => event.id);
  await page.addInitScript(
    ({ ids, wrappedKey }) => {
      localStorage.setItem("visited-announcements", JSON.stringify(ids));
      // The app stores this key JSON-encoded.
      localStorage.setItem(JSON.stringify(wrappedKey), "true");
    },
    { ids: announcements, wrappedKey: WRAPPED_ANNOUNCEMENT_DISMISSED_KEY }
  );
}

// Hover pauses the rotation first, so the slide cannot change between the dot clicks and the checks after them.
export async function showWhatsNewSlide(whatsNew: Locator, title: string) {
  await whatsNew.hover();
  const slideTitle = whatsNew.getByTestId("whats-new-slide").getByText(title, { exact: true });
  const dots = whatsNew.getByRole("button", { name: /^Go to slide/ });
  for (let i = 0; i < (await dots.count()) && !(await slideTitle.isVisible()); i++) await dots.nth(i).click();
  await expect(slideTitle).toBeVisible();
}
