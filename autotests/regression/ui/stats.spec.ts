import { expect, type Locator, type Page } from "@playwright/test";

import { test } from "../fixtures/browser";
import { displayedNumber } from "../fixtures/displayedNumber";
import {
  displayedSumMatches,
  factor,
  findMarket,
  findValues,
  openTooltip,
  watchMarketsApi,
} from "../fixtures/marketData";

const TABS = ["overview", "fees", "protocol", "liquidity"];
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

// A figure tile (Price, Total supply...): its label and value share a parent.
function tile(page: Page, label: string) {
  return page.getByText(label, { exact: true }).locator("xpath=..");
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
});

test("18.04 the Stats Protocol tab shows a positive GMX price, total supply, total staked and market cap", async ({
  page,
}) => {
  await openTab(page, "protocol");
  for (const label of ["Price", "Total supply", "Total staked", "Market cap"]) {
    await positive(tile(page, label).locator(".numbers").first(), label);
    await expect(tile(page, label)).not.toContainText(invalid);
  }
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

test("18.06 18.08 the Liquidity tab's GM pools table finds ETH with pool TVLs matching /v1/markets/values and recovers from no results", async ({
  page,
  chainId,
}) => {
  const api = watchMarketsApi(page, chainId);
  await openTab(page, "liquidity");
  const pools = card(page, "GM pools");
  const search = pools.getByPlaceholder("Search market", { exact: true });
  const table = pools.getByRole("table");
  await search.fill("ETH");
  const row = table.locator("tbody tr").first();
  await expect(row).toContainText("ETH/USD");
  await expect.poll(async () => displayedNumber(await row.locator("td").nth(1).innerText())).toBeGreaterThan(0);
  const tvl = row.locator("td").nth(2).locator(".Tooltip-handle");
  await expect
    .poll(
      async () => {
        const popup = await openTooltip(page, tvl);
        const [total, text] = [displayedNumber(await tvl.innerText()), await popup.innerText()];
        await page.mouse.move(0, 0);
        const parts = [...text.matchAll(/(\S+\/USD)\s*\[([^\]]+)\]\s*(\$\s*[\d.,]+[kmbt]?)/g)].map(
          ([, index, pool, value]) => ({ name: `${index} [${pool}]`, value: displayedNumber(value) })
        );
        return (
          parts.length > 0 &&
          displayedSumMatches(
            total,
            parts.map((p) => p.value)
          ) &&
          parts.every(({ name, value }) =>
            displayedSumMatches(
              factor(findValues(api.values, findMarket(api.config, name)).poolValueMax),
              [value],
              0.005
            )
          )
        );
      },
      { message: "ETH pool TVLs match the poolValueMax the app received" }
    )
    .toBe(true);
  await expect(table).not.toContainText(invalid);
  await search.fill("no-such-market");
  await expect(table.getByText("No markets found", { exact: true })).toBeVisible();
  await search.clear();
  await expect(table.getByText("No markets found", { exact: true })).toBeHidden();
  await expect.poll(() => table.locator("tbody tr").count()).toBeGreaterThan(2);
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
  const staked = await positive(tile(page, "Total staked").locator(".numbers").first(), "Total staked");
  // TVL values the staked GMX at the day's close, the Protocol tile at today's price: allow for a day's price move.
  expect(tvl).toBeGreaterThan(gmPools);
  expect(Math.abs((tvl - gmPools) / staked - 1), JSON.stringify({ tvl, gmPools, staked })).toBeLessThan(0.25);
});
