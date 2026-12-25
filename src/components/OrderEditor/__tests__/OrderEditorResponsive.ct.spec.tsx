import { expect, test } from "@playwright/experimental-ct-react";
import type { Page } from "playwright/test";

import { MOCK_ACCOUNT_PRIVATE_KEY, MockChain } from "domain/testUtils/rpc/mockChain";
import { installRpcResponder } from "domain/testUtils/rpc/playwrightAdapter";
import { getDataQALocator } from "lib/__tests__/testUtils";
import { BREAKPOINTS } from "lib/breakpoints";

import { NetworkFeeSurfaceStory } from "components/NetworkFeeRow/__tests__/NetworkFeeSurfaces.ct.stories";

import { OrderEditorResponsiveStory } from "./OrderEditorResponsive.ct.stories";

async function installOfflineEditorRpc(page: Page) {
  const chain = new MockChain({ walletPrivateKey: MOCK_ACCOUNT_PRIVATE_KEY });
  chain.rejectSendTransaction = chain.rejectMessageSign = chain.rejectTypedDataSign = true;
  await installRpcResponder(page, chain);
  const solanaCalls: string[] = [];
  const methods = [
    "getLatestBlockhash",
    "getMultipleAccounts",
    "getMinimumBalanceForRentExemption",
    "getSlot",
    "getGenesisHash",
    "simulateTransaction",
    "sendTransaction",
  ];
  // Refuse offline at the first preparation read. This exercise must not build, sign or broadcast a transaction.
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, async (route) => {
    const request = route.request();
    if (!request.postData()?.includes('"jsonrpc"')) return route.fallback();
    const body = request.postDataJSON();
    if (!methods.includes(body.method)) return route.fallback();
    solanaCalls.push(body.method);
    await route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: {
        id: body.id,
        jsonrpc: "2.0",
        error: { code: -32000, message: "Offline editor test: preparation refused" },
      },
    });
  });
  return { chain, solanaCalls };
}

test("caps a $2500 EVM stop at $2000 and keeps a 50% slider edit TRD-306", async ({ mount, page }) => {
  await installOfflineEditorRpc(page);
  await mount(<NetworkFeeSurfaceStory surface="stopLossEditor" />);
  await page.locator(getDataQALocator("open-order-editor")).click();
  const size = page.locator(getDataQALocator("amount-input-input"));
  await expect(size).toHaveValue("2000.00");
  await page.getByText("50%", { exact: true }).click();
  await expect(size).toHaveValue("1000.00");
});

test("caps a $250 Solana order when the $200 position loads after Edit opens TRD-306", async ({ mount, page }) => {
  await installOfflineEditorRpc(page);
  const host = await mount(
    <OrderEditorResponsiveStory storedTriggerUsd={120} storedSizeUsd={250} positionLoaded={false} />
  );
  await page.getByRole("button", { name: "Open order", exact: true }).click();
  const size = page.locator(getDataQALocator("amount-input-input"));
  await expect(size).toHaveValue("250.00");
  await host.update(<OrderEditorResponsiveStory storedTriggerUsd={120} storedSizeUsd={250} />);
  await expect(size).toHaveValue("200.00");
  await page.locator(getDataQALocator("trigger-price-input-input")).fill("125");
  await page.getByRole("button", { name: /^Update /i }).click();
  const outgoing = page.locator(getDataQALocator("outgoing-updates"));
  await expect
    .poll(async () => JSON.parse(await outgoing.innerText()))
    .toMatchObject([{ type: "update", size: null, trigger: (125n * 10n ** 30n).toString() }]);
});

test("refetch 120 → 125 then resize across the tablet breakpoint: no old trigger reaches the sender", async ({
  mount,
  page,
}) => {
  const { chain, solanaCalls } = await installOfflineEditorRpc(page);
  await page.setViewportSize({ width: BREAKPOINTS.tablet + 1, height: 900 });
  const host = await mount(<OrderEditorResponsiveStory storedTriggerUsd={120} />);
  const open = page.getByRole("button", { name: "Open order", exact: true });
  const trigger = page.locator(getDataQALocator("trigger-price-input-input"));
  const size = page.locator(getDataQALocator("amount-input-input"));
  const outgoing = page.locator(getDataQALocator("outgoing-updates"));
  const prompts = page.locator(getDataQALocator("wallet-prompts"));
  await open.click();
  await expect(trigger).toHaveValue("120");
  const desktopInput = await trigger.elementHandle();
  await host.update(<OrderEditorResponsiveStory storedTriggerUsd={125} />);
  await expect(page.locator(getDataQALocator("refetched-trigger"))).toHaveText("125");
  expect(await desktopInput!.evaluate((input) => input.isConnected)).toBe(true);
  await expect(trigger).toHaveValue("120");
  await page.setViewportSize({ width: BREAKPOINTS.tablet, height: 900 });
  await expect(page.locator(getDataQALocator("trade-table-small"))).toHaveCount(1);
  await expect.poll(() => desktopInput!.evaluate((input) => input.isConnected)).toBe(false);
  await expect(trigger).toHaveValue("120");
  await size.fill("60");
  await size.press("Enter");
  await expect(page.getByRole("button", { name: /order changed/i })).toBeDisabled();
  await expect(outgoing).toHaveText("[]");
  expect(solanaCalls).not.toContain("getLatestBlockhash");

  await size.press("Escape");
  await expect(trigger).toHaveCount(0);
  await open.click();
  await expect(trigger).toHaveValue("125");
  await size.fill("60");
  const update = page.getByRole("button", { name: /^Update /i });
  await expect(update).toBeEnabled();
  await update.click();
  // An omitted trigger leaves the refetched $125 untouched; no $120 override is transmitted.
  await expect(outgoing).toHaveText(
    JSON.stringify([
      {
        type: "update",
        order: "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR",
        owner: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
        size: (60n * 10n ** 30n).toString(),
        trigger: null,
        acceptable: null,
      },
    ])
  );
  await expect.poll(() => solanaCalls).toContain("getLatestBlockhash");
  await expect(update).toBeEnabled();
  await expect(prompts).toHaveText("0");
  expect(solanaCalls).not.toContain("sendTransaction");
  expect(chain.sentTransactions).toHaveLength(0);
});

test("an unchanged $100 order sends the typed $60 and new trigger after a responsive remount", async ({
  mount,
  page,
}) => {
  const { chain, solanaCalls } = await installOfflineEditorRpc(page);
  await page.setViewportSize({ width: BREAKPOINTS.tablet + 1, height: 900 });
  await mount(<OrderEditorResponsiveStory storedTriggerUsd={120} />);
  const open = page.getByRole("button", { name: "Open order", exact: true });
  const trigger = page.locator(getDataQALocator("trigger-price-input-input"));
  const size = page.locator(getDataQALocator("amount-input-input"));
  const update = page.getByRole("button", { name: /^Update /i });
  await open.click();
  await expect(size).toHaveValue("100.00");
  await size.fill("60");
  await trigger.fill("125");
  await expect(update).toBeEnabled();
  const oldInput = await size.elementHandle();
  await page.setViewportSize({ width: BREAKPOINTS.tablet, height: 900 });
  await expect(page.locator(getDataQALocator("trade-table-small"))).toHaveCount(1);
  await expect.poll(() => oldInput!.evaluate((input) => input.isConnected)).toBe(false);
  await expect(size).toHaveValue("60");
  await expect(trigger).toHaveValue("125");
  await update.click();
  await expect(page.locator(getDataQALocator("outgoing-updates"))).toHaveText(
    JSON.stringify([
      {
        type: "update",
        order: "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR",
        owner: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
        size: (60n * 10n ** 30n).toString(),
        trigger: (125n * 10n ** 30n).toString(),
        acceptable: null,
      },
    ])
  );
  await expect.poll(() => solanaCalls).toContain("getLatestBlockhash");
  await expect(update).toBeEnabled();
  await size.press("Escape");
  await expect(size).toHaveCount(0);
  await open.click();
  await expect(size).toHaveValue("100.00");
  await expect(trigger).toHaveValue("120");
  await expect(page.locator(getDataQALocator("wallet-prompts"))).toHaveText("0");
  expect(solanaCalls).not.toContain("sendTransaction");
  expect(chain.sentTransactions).toHaveLength(0);
});
