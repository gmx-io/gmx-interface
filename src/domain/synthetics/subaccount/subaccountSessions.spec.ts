import { describe, expect, it } from "vitest";

import { createMockSubaccount } from "domain/testUtils/mockSubaccount";
import { ARBITRUM } from "sdk/configs/chainIds";
import { getContract } from "sdk/configs/contracts";

import { getCurrentSubaccountSession } from "./subaccountSessions";

describe("getCurrentSubaccountSession", () => {
  it.each([
    { nonce: 0n, isResignNeeded: true },
    { nonce: 1n, isResignNeeded: false },
  ])("asks to re-sign saved limits of an active session once their nonce is taken ($nonce) TRD-354", (testCase) => {
    const subaccount = createMockSubaccount();

    const session = getCurrentSubaccountSession({
      ...subaccount,
      onchainData: { ...subaccount.onchainData, approvalNonce: 1n },
      signedApproval: {
        ...subaccount.signedApproval,
        subaccountRouterAddress: getContract(ARBITRUM, "SubaccountGelatoRelayRouter"),
        signature: "0x01",
        nonce: testCase.nonce,
        maxAllowedCount: 55n,
        expiresAt: subaccount.onchainData.expiresAt,
        isLimitsUpdate: true,
      },
    });

    expect(session?.isResignNeeded).toBe(testCase.isResignNeeded);
    expect(session?.maxAllowedCount).toBe(55n);
  });
});
