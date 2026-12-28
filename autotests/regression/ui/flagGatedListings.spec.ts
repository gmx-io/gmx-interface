import { expect } from "@playwright/test";

import { announcementTime, chainAnnouncements, mockUiFlags } from "../fixtures/announcements";
import { test } from "../fixtures/browser";

const HOUR = 60 * 60 * 1000;

// Flag-gated listings target Arbitrum, and the gating does not depend on the chain, so an Avalanche run checks it here.
test.use({ chainId: 42161 });

// The newest flag-gated listing with or without a start date, another listing with its own flag, and a time when both
// are live. A listing without a start date is live until its end; the mocked flags carry no createdAt, so it sorts
// by its end and stays in the card.
function flagGatedListingPair(chainId: number, dated: boolean) {
  const listings = chainAnnouncements(chainId)
    .filter((event) => event.flagId && event.title)
    .map((event) => ({ ...event, start: event.startDate ? announcementTime(event.startDate) : -Infinity }))
    .sort((a, b) => b.end - a.end);
  for (const event of listings.filter((candidate) => Boolean(candidate.startDate) === dated)) {
    for (const other of listings) {
      const from = Math.max(event.start, other.start);
      const to = Math.min(event.end, other.end);
      if (other.flagId === event.flagId || from >= to) continue;
      return { event, other, time: from === -Infinity ? to - HOUR : from + Math.min(HOUR, (to - from) / 2) };
    }
  }
}

for (const dated of [false, true]) {
  test(`2.24 a KLI flag-gated listing ${dated ? "with" : "without"} a start date appears in What's new only while its flag is on`, async ({
    page,
    context,
    chainId,
  }) => {
    const pair = flagGatedListingPair(chainId, dated);
    if (!pair)
      throw new Error(`No two flag-gated listings in src/config/events.tsx are live together (dated: ${dated})`);
    const { event, other, time } = pair;
    await page.clock.install({ time });
    const flags = await mockUiFlags(context, { [event.flagId!]: true, [other.flagId!]: true });
    await page.goto("/pools", { waitUntil: "domcontentloaded" });
    const whatsNew = page.getByRole("region", { name: "What's new" });
    await expect(whatsNew.getByText(event.title!, { exact: true }).last()).toBeAttached();
    await expect(whatsNew.getByRole("link", { name: "See more" }).first()).toBeVisible();

    flags[event.flagId!] = false;
    await page.reload({ waitUntil: "domcontentloaded" });
    // The card holds the titles of all its slides, so once the other listing shows, a missing title means it is off.
    await expect(whatsNew.getByText(other.title!, { exact: true }).filter({ visible: true }).first()).toBeVisible();
    await expect(whatsNew.getByText(event.title!, { exact: true })).toHaveCount(0);
  });
}
