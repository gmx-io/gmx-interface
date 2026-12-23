import { expect, type Locator, type Page } from "@playwright/test";

import { test } from "../fixtures/browser";
import { displayedNumber } from "../fixtures/displayedNumber";
import { displayedSumMatches, openTooltip } from "../fixtures/marketData";

const TABS = ["overview", "fees", "protocol", "liquidity", "referrals"];
const invalid = /NaN|undefined|Infinity|null/;

function card(page: Page, title: string) {
  return page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: title, exact: true }) })
    .first();
}

// The large figure under a card's title: the value of the latest full UTC day.
function headline(page: Page, title: string) {
  return card(page, title).locator(".numbers.text-h1, .numbers.text-h2").first();
}

// A figure of the GMX card (Price, Total supply...): it follows its label.
function gmxFigure(page: Page, label: string) {
  return card(page, "GMX").locator(
    `xpath=.//*[contains(@class, "numbers")][preceding-sibling::*[1][starts-with(normalize-space(), "${label}")]]`
  );
}

// The USD amount of the staked GMX, in the GMX distribution card: "$36.02M · 5.36M GMX".
function stakedUsd(page: Page) {
  return card(page, "GMX distribution")
    .getByText(/^\$.+ · .+ GMX$/)
    .first();
}

async function openTab(page: Page, tab: string) {
  await page.goto(`/stats#${tab}`);
  await expect(page.getByTestId("stats-page")).toBeVisible();
  await expect(page.locator(".recharts-surface").first()).toBeVisible({ timeout: 45_000 });
}

async function positive(value: Locator, message: string) {
  await expect
    .poll(async () => displayedNumber(await value.innerText()), { message, timeout: 45_000 })
    .toBeGreaterThan(0);
  return displayedNumber(await value.innerText());
}

async function closeTooltips(page: Page) {
  await page.mouse.move(0, 0);
  await expect(page.locator(".Tooltip-popup")).toHaveCount(0);
}

test("18.01 18.02 18.03 the Stats overview shows the latest day's volume, open interest, TVL and fees, all positive", async ({
  page,
}) => {
  await openTab(page, "overview");
  // the heading names the day the figures are of
  await expect(page.getByRole("heading", { name: /^Latest day · .+ \d{4}$/ })).toBeVisible();
  for (const title of ["Volume", "Open interest", "TVL", "Fees"]) {
    await positive(headline(page, title), title);
    await expect(card(page, title)).not.toContainText(invalid);
  }
  // the info note lists open interest per network, as on the previous Stats page: Arbitrum and Avalanche are EVM
  const openInterest = await positive(headline(page, "Open interest"), "Open interest");
  const popup = await openTooltip(page, card(page, "Open interest").locator(".Tooltip-handle").first(), "Arbitrum");
  const networks = await popup.locator(".numbers").allInnerTexts();
  await expect(popup).not.toContainText("MegaETH");
  expect(networks).toHaveLength(4);
  const [arbitrum, avalanche, solana, total] = networks.map(displayedNumber);
  expect(total).toBe(openInterest);
  expect(displayedSumMatches(total, [arbitrum, avalanche, solana]), networks.join(" ")).toBe(true);
});

test("18.04 the Stats Protocol tab shows a positive GMX price, total supply, total staked and market cap", async ({
  page,
}) => {
  await openTab(page, "protocol");
  for (const label of ["Price", "Total supply", "Market cap"]) {
    await positive(gmxFigure(page, label), label);
  }
  await expect(card(page, "GMX")).not.toContainText(invalid);
  // the GMX staked, in USD and GMX, is in the distribution card
  await positive(stakedUsd(page), "Total staked");
  await expect(card(page, "GMX distribution")).not.toContainText(invalid);
  await expect(card(page, "GMX").getByRole("button", { name: "Buy GMX", exact: true })).toBeVisible();
});

test("18.08 every Stats tab loads its cards, and every table view has rows without NaN, undefined or Infinity", async ({
  page,
}) => {
  test.setTimeout(300_000);
  let tables = 0;
  for (const tab of TABS) {
    await openTab(page, tab);
    await expect(page.getByText("No data available", { exact: true })).toHaveCount(0);
    const toggles = page.getByRole("button", { name: "Table view", exact: true });
    for (let i = 0; i < (await toggles.count()); i++) {
      const section = toggles.nth(i).locator("xpath=ancestor::section[1]");
      await toggles.nth(i).scrollIntoViewIfNeeded();
      await toggles.nth(i).click();
      const table = section.getByRole("table");
      await expect(table).toBeVisible();
      await expect
        .poll(() => table.locator("tbody tr").count(), { message: `${tab} table ${i + 1}` })
        .toBeGreaterThan(0);
      await expect(table).not.toContainText(invalid);
      tables++;
    }
    await expect(page.locator("body")).not.toContainText(/\b(?:NaN|Infinity|undefined)\b/);
  }
  expect(tables).toBeGreaterThan(10);
});

test("18.09 every Stats tooltip opens with content and no NaN, undefined or Infinity", async ({ page }) => {
  test.setTimeout(300_000);
  const problems: string[] = [];
  let opened = 0;
  for (const tab of TABS) {
    await openTab(page, tab);
    const handles = page.locator(".Tooltip-handle");
    for (let i = 0; i < (await handles.count()); i++) {
      const handle = handles.nth(i);
      if (!(await handle.isVisible())) continue;
      // an info icon's handle reads "More info": name it by the title next to it
      const label = await handle.evaluate((el) => {
        const own = el.textContent ?? "";
        return own.trim() === "More info" ? el.parentElement?.previousElementSibling?.textContent ?? own : own;
      });
      const name = `${tab}: ${label.replace(/\s+/g, " ").slice(0, 40)}`;
      await handle.scrollIntoViewIfNeeded();
      const popup = await openTooltip(page, handle).catch(() => undefined);
      if (!popup) {
        problems.push(`${name}: did not open`);
        continue;
      }
      const text = await popup.innerText();
      await closeTooltips(page);
      opened++;
      if (!text.trim() || invalid.test(text)) problems.push(`${name}: ${JSON.stringify(text.slice(0, 120))}`);
    }
  }
  expect(opened).toBeGreaterThan(20);
  expect(problems).toEqual([]);
});

test("18.10 partial (TVL against its parts only): the overview TVL is the Liquidity GM pool value plus the staked GMX on Protocol", async ({
  page,
}) => {
  await openTab(page, "overview");
  const tvl = await positive(headline(page, "TVL"), "TVL");
  await openTab(page, "liquidity");
  const gmPools = await positive(headline(page, "GM pool value"), "GM pool value");
  await openTab(page, "protocol");
  const staked = await positive(stakedUsd(page), "Total staked");
  // TVL values the staked GMX at the day's close, the Protocol card at today's price: allow for a day's price move.
  expect(tvl).toBeGreaterThan(gmPools);
  expect(Math.abs((tvl - gmPools) / staked - 1), JSON.stringify({ tvl, gmPools, staked })).toBeLessThan(0.25);
});

test("18.08 partial (liquidations): on the last day, liquidations by market add up to liquidations by side", async ({
  page,
}) => {
  await openTab(page, "overview");
  const bySide = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Liquidations", exact: true }) })
    .filter({ hasText: "Long vs short" });
  const byMarket = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Liquidations", exact: true }) })
    .filter({ hasText: "By market" });
  await bySide.scrollIntoViewIfNeeded();
  await bySide.getByRole("button", { name: "D", exact: true }).click();
  await bySide.getByRole("button", { name: "Table view", exact: true }).click();
  // the latest day first: long, short, total
  const lastDay = bySide.getByRole("table").locator("tbody tr").first();
  await expect(lastDay).toBeVisible({ timeout: 45_000 });
  const sides = (await lastDay.locator("td").allInnerTexts()).slice(1).map(displayedNumber);
  await byMarket.scrollIntoViewIfNeeded();
  await byMarket.getByRole("button", { name: "D", exact: true }).click();
  const summary = byMarket.getByText(/liquidated$/);
  await expect(summary).toBeVisible({ timeout: 60_000 });
  const total = displayedNumber((await summary.innerText()).split("·").pop()!);
  expect(sides).toHaveLength(3);
  // both are added up from amounts in whole USD
  expect(Math.abs(total - sides[2]), JSON.stringify({ total, sides })).toBeLessThanOrEqual(2);
});

test("18.08 partial (volume by referral code): a range without volume keeps the chart and the range selector", async ({
  page,
}) => {
  await openTab(page, "referrals");
  const codes = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Trading volume", exact: true }) })
    .filter({ hasText: "By referral code" });
  const end = codes.getByRole("slider", { name: "Range end", exact: true });
  await expect(end).toBeVisible({ timeout: 60_000 });
  const bars = codes.locator(".recharts-bar-rectangle path");
  await codes.getByRole("button", { name: "Solana", exact: true }).click();
  await expect(bars).not.toHaveCount(0);
  // the first months are before Solana's launch
  await end.press("Home");
  await expect(bars).toHaveCount(0);
  await expect(codes.getByText("No data available", { exact: true })).toHaveCount(0);
  await end.press("End");
  await expect(bars).not.toHaveCount(0);
});

test("18.09 partial (GMX holders map): a click keeps a holder's details open inside the map, with its full address to copy", async ({
  page,
}) => {
  await openTab(page, "protocol");
  const holders = card(page, "GMX holders map");
  const map = holders.locator(".recharts-surface");
  const details = page.getByRole("dialog", { name: "Holder details" });
  // 1024: the map takes half of the page; 390: a phone
  for (const width of [1280, 1024, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(map).toBeVisible({ timeout: 45_000 });
    await holders.scrollIntoViewIfNeeded();
    const box = (await map.boundingBox())!;
    // the largest holder's square is the map's top left one
    await page.mouse.click(box.x + 20, box.y + 20);
    await expect(details).toBeVisible();
    await expect(details).toContainText(/0x[0-9a-fA-F]{40}/);
    // it stays open when the pointer leaves the map
    await page.mouse.move(0, 0);
    await expect(details).toBeVisible();
    await expect(details.getByRole("button", { name: "Copy address", exact: true })).toBeVisible();
    const popup = (await details.boundingBox())!;
    const inside =
      popup.x >= box.x - 1 &&
      popup.y >= box.y - 1 &&
      popup.x + popup.width <= box.x + box.width + 1 &&
      popup.y + popup.height <= box.y + box.height + 1;
    expect(inside, JSON.stringify({ width, box, popup })).toBe(true);
    await page.keyboard.press("Escape");
    await expect(details).toHaveCount(0);
  }
  // the same from the keyboard
  const square = map.getByRole("button").first();
  await square.focus();
  await page.keyboard.press("Enter");
  await expect(details).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(details.getByRole("button", { name: "Copy address", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(square).toBeFocused();
});
