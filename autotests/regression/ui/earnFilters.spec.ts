import { expect, type Page } from "@playwright/test";

import { test } from "../fixtures/browser";
import { selectNetwork } from "../fixtures/network";

function opportunityNames(page: Page) {
  return page.getByRole("heading", { level: 3 });
}

test("13.02 Earn opportunities follow the network selected in the header (Arbitrum and Avalanche)", async ({
  page,
  chainId,
}) => {
  await page.goto("/earn/additional_opportunities/all");
  const names = opportunityNames(page);
  const expectOpportunities = async (network: "Arbitrum" | "Avalanche") => {
    await expect(page).toHaveURL(/\/earn\/additional_opportunities\/all$/);
    if (network === "Arbitrum") {
      await expect(names).toHaveText(["Dolomite", "Morpho", "Venus"]);
    } else {
      await expect(page.getByText("No opportunities on this chain yet", { exact: true })).toBeVisible();
      await expect(names).toHaveCount(0);
    }
  };
  const current = chainId === 42161 ? "Arbitrum" : "Avalanche";
  const other = chainId === 42161 ? "Avalanche" : "Arbitrum";
  await expectOpportunities(current);
  await selectNetwork(page, other);
  await expectOpportunities(other);
  await selectNetwork(page, current);
  await expectOpportunities(current);
});

test("13.03 Earn opportunity search matches token names in each opportunity's assets", async ({ page, chainId }) => {
  await page.goto("/earn/additional_opportunities/all");
  if (chainId !== 42161) await selectNetwork(page, "Arbitrum");
  const search = page.getByPlaceholder("Search opportunities", { exact: true });
  const names = opportunityNames(page);
  await expect(names.first()).toBeVisible();
  const all = await names.count();
  const cases = [
    { query: "SOL", shown: ["Dolomite"] },
    { query: "glv", shown: ["Dolomite", "Morpho"] },
  ];
  for (const { query, shown } of cases) {
    await search.fill(query);
    await expect(names).toHaveText(shown);
  }
  await search.fill("PEPE-no-such-token");
  await expect(page.getByText("No opportunities match your search", { exact: true })).toBeVisible();
  await search.clear();
  await expect(names).toHaveCount(all);
});
