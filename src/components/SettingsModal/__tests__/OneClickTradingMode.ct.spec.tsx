import type { Locator } from "@playwright/experimental-ct-core";
import { test, expect } from "@playwright/experimental-ct-react";
import { ethers } from "ethers";

import { getSubaccountApprovalKey, getSubaccountConfigKey } from "config/localStorage";
import {
  ARBITRUM_CONTRACTS,
  MOCK_ACCOUNT_PRIVATE_KEY,
  MockChain,
  SEEDED_SUBACCOUNT_ADDRESS,
  SEEDED_SUBACCOUNT_PRIVATE_KEY,
} from "domain/testUtils/rpc/mockChain";
import { assertNoRpcHoles, installRpcResponder } from "domain/testUtils/rpc/playwrightAdapter";
import { ARBITRUM } from "sdk/configs/chainIds";
import { minCollateralFactorKey } from "sdk/configs/dataStore";
import { getMarketsByChainId } from "sdk/configs/markets";

import { OneClickTradingModeStory } from "./OneClickTradingMode.ct.stories";

const MOCK_ACCOUNT = new ethers.Wallet(MOCK_ACCOUNT_PRIVATE_KEY).address;

const FAR_FUTURE = 9999999999n;

const INSUFFICIENT_FUNDS_RPC_ERROR = "insufficient funds for gas * price + value: balance 0, tx cost 21000000000000";

test.setTimeout(60_000);

test.afterEach(assertNoRpcHoles);

type PageLike = {
  locator: (selector: string) => Locator;
  getByText: (text: string | RegExp, options?: { exact?: boolean }) => Locator;
  evaluate: <R, Arg>(fn: (arg: Arg) => R, arg: Arg) => Promise<R>;
};

function settingsModal(page: PageLike) {
  return page.locator('[data-qa="settings-modal"]');
}

function modeButton(page: PageLike, title: "Classic" | "Express" | "Express + One-Click"): Locator {
  return settingsModal(page)
    .locator("div.min-h-66")
    .filter({ has: page.getByText(title, { exact: true }) });
}

function expectModeActive(button: Locator) {
  return expect(button).toHaveClass(/(?:^|\s)border-slate-100(?:\s|$)/);
}

function expectModeInactive(button: Locator) {
  return expect(button).toHaveClass(/(?:^|\s)border-slate-600(?:\s|$)/);
}

function readLocalStorage(page: PageLike, key: unknown): Promise<string | null> {
  return page.evaluate((k: string) => localStorage.getItem(k), JSON.stringify(key));
}

const CONFIG_KEY = getSubaccountConfigKey(ARBITRUM, MOCK_ACCOUNT);
const SETTLEMENT_APPROVAL_KEY = getSubaccountApprovalKey(ARBITRUM, MOCK_ACCOUNT, undefined);

test.describe("Trading Settings: Express+1CT -> Express deactivation (FEDEV-2133)", () => {
  test("failed deactivation keeps Express+1CT with an actionable reason; fixing the cause and retrying succeeds", async ({
    mount,
    page,
  }) => {
    const chain = new MockChain({
      walletPrivateKey: MOCK_ACCOUNT_PRIVATE_KEY,
      subaccountAddress: SEEDED_SUBACCOUNT_ADDRESS,
      onchain: {
        active: true,
        maxAllowedCount: 10n,
        currentActionsCount: 0n,
        expiresAt: FAR_FUTURE,
      },
    });
    chain.estimateGasError = INSUFFICIENT_FUNDS_RPC_ERROR;
    await installRpcResponder(page, chain);

    await mount(
      <OneClickTradingModeStory
        expressEnabled
        seedSubaccountAddress={SEEDED_SUBACCOUNT_ADDRESS}
        seedSubaccountPrivateKey={SEEDED_SUBACCOUNT_PRIVATE_KEY}
      />
    );

    await expectModeActive(modeButton(page, "Express + One-Click"));

    await modeButton(page, "Express").click();

    await expect(page.getByText("Deactivation failed")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Insufficient ETH in your Wallet for gas. Swap or bridge ETH.")).toBeVisible();

    await expectModeActive(modeButton(page, "Express + One-Click"));
    await expectModeInactive(modeButton(page, "Express"));
    expect(await readLocalStorage(page, CONFIG_KEY)).toContain(SEEDED_SUBACCOUNT_ADDRESS);
    expect(chain.sentTransactions).toHaveLength(0);

    chain.estimateGasError = undefined;

    await modeButton(page, "Express").click();

    await expect(page.getByText("Deactivated")).toBeVisible({ timeout: 20_000 });

    expect(chain.sentTransactions).toHaveLength(1);
    expect(chain.sentTransactions[0].to && ethers.getAddress(chain.sentTransactions[0].to)).toBe(
      ARBITRUM_CONTRACTS.SubaccountRouter
    );

    await expectModeActive(modeButton(page, "Express"));
    await expectModeInactive(modeButton(page, "Express + One-Click"));

    expect(await readLocalStorage(page, CONFIG_KEY)).toBeFalsy();
    expect(await readLocalStorage(page, SETTLEMENT_APPROVAL_KEY)).toBeFalsy();
  });

  test("rejecting the deactivation transaction in the wallet keeps Express+1CT retryable; confirming on retry deactivates", async ({
    mount,
    page,
  }) => {
    const chain = new MockChain({
      walletPrivateKey: MOCK_ACCOUNT_PRIVATE_KEY,
      subaccountAddress: SEEDED_SUBACCOUNT_ADDRESS,
      onchain: {
        active: true,
        maxAllowedCount: 10n,
        currentActionsCount: 0n,
        expiresAt: FAR_FUTURE,
      },
    });
    chain.rejectSendTransaction = true;
    await installRpcResponder(page, chain);

    await mount(
      <OneClickTradingModeStory
        expressEnabled
        seedSubaccountAddress={SEEDED_SUBACCOUNT_ADDRESS}
        seedSubaccountPrivateKey={SEEDED_SUBACCOUNT_PRIVATE_KEY}
      />
    );

    await expectModeActive(modeButton(page, "Express + One-Click"));

    const configBefore = await readLocalStorage(page, CONFIG_KEY);
    expect(configBefore).toContain(SEEDED_SUBACCOUNT_ADDRESS);

    await modeButton(page, "Express").click();

    await expect(page.getByText("Deactivation failed")).toBeVisible({ timeout: 20_000 });
    await expect(
      page.getByText("The signature request was rejected in your wallet. Retry and confirm the request to deactivate")
    ).toBeVisible();

    const sendRequests = chain.rpcLog.filter((e) => e.method === "eth_sendTransaction");
    expect(sendRequests).toHaveLength(1);
    expect(sendRequests[0].error).toBe("User rejected the request.");
    expect(chain.sentTransactions).toHaveLength(0);

    await expectModeActive(modeButton(page, "Express + One-Click"));
    await expectModeInactive(modeButton(page, "Express"));
    expect(await readLocalStorage(page, CONFIG_KEY)).toBe(configBefore);

    chain.rejectSendTransaction = false;

    await modeButton(page, "Express").click();

    await expect(page.getByText("Deactivated")).toBeVisible({ timeout: 20_000 });

    expect(chain.sentTransactions).toHaveLength(1);
    expect(chain.sentTransactions[0].to && ethers.getAddress(chain.sentTransactions[0].to)).toBe(
      ARBITRUM_CONTRACTS.SubaccountRouter
    );

    await expectModeActive(modeButton(page, "Express"));
    await expectModeInactive(modeButton(page, "Express + One-Click"));

    expect(await readLocalStorage(page, CONFIG_KEY)).toBeFalsy();
    expect(await readLocalStorage(page, SETTLEMENT_APPROVAL_KEY)).toBeFalsy();
  });

  test("deactivating a subaccount that is not registered on-chain skips the wallet transaction", async ({
    mount,
    page,
  }) => {
    const chain = new MockChain({
      walletPrivateKey: MOCK_ACCOUNT_PRIVATE_KEY,
      subaccountAddress: SEEDED_SUBACCOUNT_ADDRESS,
      onchain: { active: false },
    });
    const probeMarket = Object.values(getMarketsByChainId(ARBITRUM))[0];
    chain.setDataStoreUint(minCollateralFactorKey(probeMarket.marketTokenAddress), 1n);
    await installRpcResponder(page, chain);

    await mount(
      <OneClickTradingModeStory
        expressEnabled
        seedSubaccountAddress={SEEDED_SUBACCOUNT_ADDRESS}
        seedSubaccountPrivateKey={SEEDED_SUBACCOUNT_PRIVATE_KEY}
        seedSettlementApproval
      />
    );

    await expect(page.getByRole("button", { name: "One-Click settings" })).toBeVisible();
    await expectModeActive(modeButton(page, "Express + One-Click"));

    await modeButton(page, "Express").click();

    await expect(page.getByText("Deactivated")).toBeVisible({ timeout: 20_000 });
    await expectModeActive(modeButton(page, "Express"));

    expect(chain.sentTransactions).toHaveLength(0);
    await expect.poll(() => readLocalStorage(page, CONFIG_KEY)).toBeFalsy();
    await expect.poll(() => readLocalStorage(page, SETTLEMENT_APPROVAL_KEY)).toBeFalsy();
  });
});

test.describe("Trading Settings: enabling One-Click with real signatures (FEDEV-2132)", () => {
  test("rejecting the approval re-sign for an already stored subaccount keeps the stored config byte-for-byte", async ({
    mount,
    page,
  }) => {
    const chain = new MockChain({
      walletPrivateKey: MOCK_ACCOUNT_PRIVATE_KEY,
      subaccountAddress: SEEDED_SUBACCOUNT_ADDRESS,
      onchain: { active: false },
    });
    chain.rejectTypedDataSign = true;
    await installRpcResponder(page, chain);

    await mount(
      <OneClickTradingModeStory
        expressEnabled
        seedSubaccountAddress={SEEDED_SUBACCOUNT_ADDRESS}
        seedSubaccountPrivateKey={SEEDED_SUBACCOUNT_PRIVATE_KEY}
      />
    );

    await expectModeActive(modeButton(page, "Express"));
    await expectModeInactive(modeButton(page, "Express + One-Click"));

    const configBefore = await readLocalStorage(page, CONFIG_KEY);
    expect(configBefore).toContain(SEEDED_SUBACCOUNT_ADDRESS);

    await modeButton(page, "Express + One-Click").click();

    await expect(page.getByText("Approval signing failed")).toBeVisible();

    expect(chain.signedMessages).toHaveLength(0);
    expect(chain.rpcLog.filter((e) => e.method === "eth_sign" || e.method === "personal_sign")).toHaveLength(0);

    const typedDataRequests = chain.rpcLog.filter((e) => e.method === "eth_signTypedData_v4");
    expect(typedDataRequests).toHaveLength(1);
    expect(typedDataRequests[0].error).toBe("User rejected the request.");
    expect(chain.signedTypedData).toHaveLength(0);

    await expectModeActive(modeButton(page, "Express"));
    await expectModeInactive(modeButton(page, "Express + One-Click"));
    expect(await readLocalStorage(page, SETTLEMENT_APPROVAL_KEY)).toBeFalsy();

    expect(await readLocalStorage(page, CONFIG_KEY)).toBe(configBefore);
  });

  test("rejecting the approval signature leaves no partial state; retry activates One-Click without a message signature PRO-4458", async ({
    mount,
    page,
  }) => {
    const chain = new MockChain({
      walletPrivateKey: MOCK_ACCOUNT_PRIVATE_KEY,
      onchain: { active: false },
    });
    chain.rejectTypedDataSign = true;
    await installRpcResponder(page, chain);

    await mount(<OneClickTradingModeStory expressEnabled />);

    await expectModeActive(modeButton(page, "Express"));

    await modeButton(page, "Express + One-Click").click();

    await expect(page.getByText("Approval signing failed")).toBeVisible();

    await expectModeActive(modeButton(page, "Express"));
    await expectModeInactive(modeButton(page, "Express + One-Click"));
    expect(await readLocalStorage(page, CONFIG_KEY)).toBeFalsy();
    expect(await readLocalStorage(page, SETTLEMENT_APPROVAL_KEY)).toBeFalsy();
    await expect(page.getByText(/remaining in old 1CT subaccount/)).not.toBeVisible();

    chain.rejectTypedDataSign = false;

    await modeButton(page, "Express + One-Click").click();

    await expect(page.getByText("Approval signed")).toBeVisible({ timeout: 15_000 });
    await expectModeActive(modeButton(page, "Express + One-Click"));

    const storedConfig = JSON.parse((await readLocalStorage(page, CONFIG_KEY))!);
    expect(storedConfig.version).toBe(2);

    const storedApprovalRaw = await readLocalStorage(page, SETTLEMENT_APPROVAL_KEY);
    expect(storedApprovalRaw).toBeTruthy();
    const storedApproval = JSON.parse(storedApprovalRaw!);
    expect(storedApproval.subaccount).toBe(storedConfig.address);

    expect(chain.signedMessages).toHaveLength(0);
    expect(chain.rpcLog.filter((e) => e.method === "eth_sign" || e.method === "personal_sign")).toHaveLength(0);

    expect(chain.signedTypedData).toHaveLength(1);
    const typedDataRecord = chain.signedTypedData[0];
    const typesWithoutDomain = { ...typedDataRecord.payload.types };
    delete (typesWithoutDomain as Record<string, unknown>).EIP712Domain;
    const recoveredTypedDataSigner = ethers.verifyTypedData(
      typedDataRecord.payload.domain as ethers.TypedDataDomain,
      typesWithoutDomain,
      typedDataRecord.payload.message,
      storedApproval.signature
    );
    expect(recoveredTypedDataSigner).toBe(MOCK_ACCOUNT);
  });

  test("turning One-Click off and on again approves a new address PRO-4458", async ({ mount, page }) => {
    const chain = new MockChain({
      walletPrivateKey: MOCK_ACCOUNT_PRIVATE_KEY,
      onchain: { active: false },
    });
    await installRpcResponder(page, chain);

    await mount(<OneClickTradingModeStory expressEnabled />);

    await modeButton(page, "Express + One-Click").click();
    await expect.poll(() => chain.signedTypedData.length, { timeout: 15_000 }).toBe(1);
    await expectModeActive(modeButton(page, "Express + One-Click"));

    const firstAddress = JSON.parse((await readLocalStorage(page, CONFIG_KEY))!).address;
    expect(JSON.parse((await readLocalStorage(page, SETTLEMENT_APPROVAL_KEY))!).subaccount).toBe(firstAddress);

    await modeButton(page, "Express").click();
    await expect(page.getByText("Deactivated")).toBeVisible({ timeout: 20_000 });
    await expectModeActive(modeButton(page, "Express"));
    expect(await readLocalStorage(page, CONFIG_KEY)).toBeFalsy();

    await modeButton(page, "Express + One-Click").click();
    await expect.poll(() => chain.signedTypedData.length, { timeout: 15_000 }).toBe(2);
    await expectModeActive(modeButton(page, "Express + One-Click"));

    const secondAddress = JSON.parse((await readLocalStorage(page, CONFIG_KEY))!).address;
    expect(JSON.parse((await readLocalStorage(page, SETTLEMENT_APPROVAL_KEY))!).subaccount).toBe(secondAddress);
    expect(secondAddress).not.toBe(firstAddress);
    expect(chain.signedMessages).toHaveLength(0);
    expect(chain.sentTransactions).toHaveLength(0);
  });
});

test.describe("Trading Settings: One-Click limits before activation", () => {
  for (const isContractAccount of [false, true]) {
    test(`${isContractAccount ? "a smart wallet does not see" : "an EOA can set"} One-Click limits before activating`, async ({
      mount,
      page,
    }) => {
      const chain = new MockChain({ walletPrivateKey: MOCK_ACCOUNT_PRIVATE_KEY, isContractAccount });
      await installRpcResponder(page, chain);

      await mount(<OneClickTradingModeStory expressEnabled />);

      const oneClick = modeButton(page, "Express + One-Click");
      const settings = page.getByRole("button", { name: "One-Click settings" });
      if (isContractAccount) {
        await expect(oneClick).toHaveClass(/(?:^|\s)cursor-not-allowed(?:\s|$)/);
        await expect(settings).toHaveCount(0);
      } else {
        await expect(settings).toBeVisible();
      }
    });
  }

  function limitInput(page: PageLike, label: string) {
    return settingsModal(page).getByText(label, { exact: true }).locator("xpath=..").locator("input");
  }

  test("limits beyond the bounds keep the modal open and cannot be saved", async ({ mount, page }) => {
    await installRpcResponder(page, new MockChain({ walletPrivateKey: MOCK_ACCOUNT_PRIVATE_KEY }));
    await mount(<OneClickTradingModeStory expressEnabled />);

    await page.getByRole("button", { name: "One-Click settings" }).click();
    // 22 digits made parseInt return "1.1e+21", which BigInt threw on while rendering; the fields now stop
    // at 15 digits, the longest value they take, which is still beyond both bounds
    await limitInput(page, "Action(s)").fill("1".repeat(15));
    await limitInput(page, "Day(s)").fill("4".repeat(15));

    await expect(limitInput(page, "Action(s)")).toHaveValue("1".repeat(15));
    await expect(page.getByRole("button", { name: "Save settings" })).toBeDisabled();
    await expect(settingsModal(page)).toBeVisible();
  });

  test("a fractional limit keeps its whole part and saved limits show again after saving", async ({ mount, page }) => {
    await installRpcResponder(page, new MockChain({ walletPrivateKey: MOCK_ACCOUNT_PRIVATE_KEY }));
    await mount(<OneClickTradingModeStory expressEnabled />);

    await page.getByRole("button", { name: "One-Click settings" }).click();
    await limitInput(page, "Day(s)").fill("3650.5");
    await expect(limitInput(page, "Day(s)")).toHaveValue("3650");
    await limitInput(page, "Action(s)").fill("1000000");
    await page.getByRole("button", { name: "Save settings" }).click();

    await expect(limitInput(page, "Action(s)")).toHaveValue("1000000");
    await expect(limitInput(page, "Day(s)")).toHaveValue("3650");
    await expect(page.getByRole("button", { name: "Save settings" })).toBeDisabled();
  });

  test("limits saved before activation are signed into the first approval", async ({ mount, page }) => {
    const chain = new MockChain({ walletPrivateKey: MOCK_ACCOUNT_PRIVATE_KEY, onchain: { active: false } });
    await installRpcResponder(page, chain);
    await mount(<OneClickTradingModeStory expressEnabled />);

    await page.getByRole("button", { name: "One-Click settings" }).click();
    await limitInput(page, "Action(s)").fill("2");
    await limitInput(page, "Day(s)").fill("1");
    await page.getByRole("button", { name: "Save settings" }).click();
    const signedAfter = Math.floor(Date.now() / 1000);
    await modeButton(page, "Express + One-Click").click();

    await expect(page.getByText("Approval signed")).toBeVisible({ timeout: 15_000 });
    expect(chain.signedTypedData).toHaveLength(1);
    // the wallet signs a minified digest, so the limits are read from the approval the app stored
    const { maxAllowedCount, expiresAt } = JSON.parse((await readLocalStorage(page, SETTLEMENT_APPROVAL_KEY))!);
    expect(BigInt(maxAllowedCount)).toBe(2n);
    expect(Number(expiresAt) - signedAfter).toBeGreaterThanOrEqual(86_400 - 5);
    expect(Number(expiresAt) - signedAfter).toBeLessThanOrEqual(86_400 + 60);
  });

  test("an active session's limits open unchanged, so Save stays disabled until they are edited", async ({
    mount,
    page,
  }) => {
    const chain = new MockChain({
      walletPrivateKey: MOCK_ACCOUNT_PRIVATE_KEY,
      subaccountAddress: SEEDED_SUBACCOUNT_ADDRESS,
      // an expiry that is not a whole number of days away
      onchain: {
        active: true,
        maxAllowedCount: 50n,
        currentActionsCount: 10n,
        expiresAt: BigInt(Math.floor(Date.now() / 1000) + 30 * 86_400 - 3_600),
      },
    });
    await installRpcResponder(page, chain);
    await mount(
      <OneClickTradingModeStory
        expressEnabled
        seedSubaccountAddress={SEEDED_SUBACCOUNT_ADDRESS}
        seedSubaccountPrivateKey={SEEDED_SUBACCOUNT_PRIVATE_KEY}
      />
    );

    await page.getByRole("button", { name: "One-Click settings" }).click();
    await expect(limitInput(page, "Action(s)")).toHaveValue("40");
    await expect(limitInput(page, "Day(s)")).toHaveValue("30");
    await expect(page.getByRole("button", { name: "Save settings" })).toBeDisabled();
    await limitInput(page, "Action(s)").fill("5");
    await expect(page.getByRole("button", { name: "Save settings" })).toBeEnabled();

    // one save asks for one signature, however many times it is clicked
    await page.getByRole("button", { name: "Save settings" }).dblclick();
    await expect(page.getByText("Settings updated")).toBeVisible({ timeout: 15_000 });
    await expect(limitInput(page, "Action(s)")).toHaveValue("5");
    expect(chain.signedTypedData).toHaveLength(1);
  });
});
