import { test, expect } from "@playwright/experimental-ct-react";
import { ethers } from "ethers";

import { getSubaccountApprovalKey } from "config/localStorage";
import {
  MOCK_ACCOUNT_PRIVATE_KEY,
  MockChain,
  SEEDED_SUBACCOUNT_ADDRESS,
  SEEDED_SUBACCOUNT_PRIVATE_KEY,
} from "domain/testUtils/rpc/mockChain";
import { assertNoRpcHoles, installRpcResponder } from "domain/testUtils/rpc/playwrightAdapter";
import { ARBITRUM, SOURCE_BASE_MAINNET } from "sdk/configs/chainIds";

import { OneClickNetworkSwitchStory } from "./OneClickNetworkSwitch.ct.stories";

const MOCK_ACCOUNT = new ethers.Wallet(MOCK_ACCOUNT_PRIVATE_KEY).address;

const SLOT_A_KEY = getSubaccountApprovalKey(ARBITRUM, MOCK_ACCOUNT, undefined);
const SLOT_B_KEY = getSubaccountApprovalKey(ARBITRUM, MOCK_ACCOUNT, SOURCE_BASE_MAINNET);

const ANOTHER_NETWORK_WARNING = /One-Click Trading needs a one-time signature for the current network/;

const INVALID_APPROVAL_WARNING = /One-Click Trading approval is invalid/;

test.setTimeout(60_000);

test.afterEach(assertNoRpcHoles);

type PageLike = {
  evaluate: <R, Arg>(fn: (arg: Arg) => R, arg: Arg) => Promise<R>;
};

function readLocalStorage(page: PageLike, key: unknown): Promise<string | null> {
  return page.evaluate((k: string) => localStorage.getItem(k), JSON.stringify(key));
}

test.describe("One-Click approval slots on source-network switch (FEDEV-2334)", () => {
  test("switching the source network shows the re-sign warning; re-signing writes its own slot and keeps the other one", async ({
    mount,
    page,
  }) => {
    const chain = new MockChain({
      walletPrivateKey: MOCK_ACCOUNT_PRIVATE_KEY,
      subaccountAddress: SEEDED_SUBACCOUNT_ADDRESS,
      onchain: { active: false },
    });
    await installRpcResponder(page, chain);

    await mount(
      <OneClickNetworkSwitchStory
        seedSubaccountAddress={SEEDED_SUBACCOUNT_ADDRESS}
        seedSubaccountPrivateKey={SEEDED_SUBACCOUNT_PRIVATE_KEY}
      />
    );

    await expect(page.locator('[data-qa="margin-input"]')).toBeVisible();
    await expect(page.getByText(ANOTHER_NETWORK_WARNING)).not.toBeVisible();

    const slotABefore = await readLocalStorage(page, SLOT_A_KEY);
    expect(slotABefore).toContain(SEEDED_SUBACCOUNT_ADDRESS);
    expect(await readLocalStorage(page, SLOT_B_KEY)).toBeNull();

    await page.locator('[data-qa="switch-to-base"]').click();

    await expect(page.getByText(ANOTHER_NETWORK_WARNING)).toBeVisible({ timeout: 15_000 });

    await page.getByText("Re-sign", { exact: true }).click();

    await expect(page.getByText("Settings updated")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(ANOTHER_NETWORK_WARNING)).not.toBeVisible();

    const slotBRaw = await readLocalStorage(page, SLOT_B_KEY);
    expect(slotBRaw).toBeTruthy();
    const slotB = JSON.parse(slotBRaw!);
    expect(slotB.subaccount).toBe(SEEDED_SUBACCOUNT_ADDRESS);
    expect(slotB.signatureChainId).toBe(SOURCE_BASE_MAINNET);

    expect(chain.signedTypedData).toHaveLength(1);
    const typedDataRecord = chain.signedTypedData[0];
    expect((typedDataRecord.payload.domain as { chainId?: number | string }).chainId?.toString()).toBe(
      String(SOURCE_BASE_MAINNET)
    );
    const typesWithoutDomain = { ...typedDataRecord.payload.types };
    delete (typesWithoutDomain as Record<string, unknown>).EIP712Domain;
    const recoveredSigner = ethers.verifyTypedData(
      typedDataRecord.payload.domain as ethers.TypedDataDomain,
      typesWithoutDomain,
      typedDataRecord.payload.message,
      slotB.signature
    );
    expect(recoveredSigner).toBe(MOCK_ACCOUNT);

    expect(await readLocalStorage(page, SLOT_A_KEY)).toBe(slotABefore);
  });
});

test.describe("One-Click limits whose nonce another approval has taken (TRD-354)", () => {
  for (const isLimitsUpdate of [true, false]) {
    test(
      isLimitsUpdate ? "asks to re-sign saved limits" : "asks nothing when no limits were saved",
      async ({ mount, page }) => {
        const chain = new MockChain({
          walletPrivateKey: MOCK_ACCOUNT_PRIVATE_KEY,
          subaccountAddress: SEEDED_SUBACCOUNT_ADDRESS,
          onchain: {
            active: true,
            maxAllowedCount: 400n,
            currentActionsCount: 1n,
            expiresAt: 9999999999n,
            approvalNonce: 1n,
          },
        });
        await installRpcResponder(page, chain);

        await mount(
          <OneClickNetworkSwitchStory
            seedSubaccountAddress={SEEDED_SUBACCOUNT_ADDRESS}
            seedSubaccountPrivateKey={SEEDED_SUBACCOUNT_PRIVATE_KEY}
            isLimitsUpdate={isLimitsUpdate}
          />
        );

        await expect(page.locator('[data-qa="margin-input"]')).toBeVisible();

        if (!isLimitsUpdate) {
          await page.waitForTimeout(3_000);
          await expect(page.getByText("Re-sign", { exact: true })).not.toBeVisible();
          return;
        }

        await expect(page.getByText(INVALID_APPROVAL_WARNING)).toBeVisible({ timeout: 15_000 });
        await page.getByText("Re-sign", { exact: true }).dblclick();
        await expect(page.getByText("Settings updated")).toBeVisible({ timeout: 15_000 });
        await expect(page.getByText(INVALID_APPROVAL_WARNING)).not.toBeVisible();

        const stored = JSON.parse((await readLocalStorage(page, SLOT_A_KEY))!);
        expect(stored).toMatchObject({ nonce: "1", maxAllowedCount: "10", isLimitsUpdate: true });
        expect(chain.signedTypedData).toHaveLength(1);
      }
    );
  }
});
