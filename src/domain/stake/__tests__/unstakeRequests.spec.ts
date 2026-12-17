import { describe, expect, it } from "vitest";

import { getReservedForVestingAmount } from "../unstakeRequests";

const UNIT = 10n ** 18n;

describe("getReservedForVestingAmount", () => {
  it.each([
    { name: "vaults hold their sbfGMX", staked: 100n, wallet: 70n, vaultPair: 30n, reserved: 30n },
    // 0x49Fd…0f76 on Arbitrum, 2026-12-02: all 35.9 sbfGMX in the wallet, 22.4 reserved by the GMX vault
    { name: "the GMX vault reserve sits in the wallet", staked: 359n, wallet: 359n, vaultPair: 224n, reserved: 224n },
    { name: "a reserve above the stake", staked: 0n, wallet: 0n, vaultPair: 50n, reserved: 0n },
  ])("$name ECO-1", ({ staked, wallet, vaultPair, reserved }) => {
    expect(
      getReservedForVestingAmount({
        stakedAmount: (staked * UNIT) / 10n,
        sbfGmxBalance: (wallet * UNIT) / 10n,
        vaultPairAmount: (vaultPair * UNIT) / 10n,
      })
    ).toBe((reserved * UNIT) / 10n);
  });
});
