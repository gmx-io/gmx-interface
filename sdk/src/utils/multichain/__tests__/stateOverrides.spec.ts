import { describe, expect, it } from "vitest";

import { ARBITRUM, SOURCE_ETHEREUM_MAINNET } from "configs/chainIds";

import { getUnlimitedTokenStateOverride, OVERRIDE_ERC20_BYTECODE } from "../stateOverrides";

const ARBITRUM_USDT0 = "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9";
const MULTICHAIN_VAULT = "0xCeaadFAf6A8C489B250e407987877c5fDfcDBE6E";

describe("getUnlimitedTokenStateOverride", () => {
  it("keeps the Arbitrum USDT0 code, which the USDT0 OFT burns through, and sets the holder's balance TRD-192", () => {
    const override = getUnlimitedTokenStateOverride(ARBITRUM, ARBITRUM_USDT0, [MULTICHAIN_VAULT]);

    expect(override.code).toBeUndefined();
    // `cast index address <vault> 51`; on Arbitrum that slot holds the vault's balanceOf
    expect(override.stateDiff?.map((entry) => entry.slot)).toEqual([
      "0x3b3caaf97caf91ed57e1da5f111135e8b9bc90c51bef8008ee60e3d1f7163ed1",
    ]);
  });

  it("replaces any other token's code with the mock", () => {
    expect(getUnlimitedTokenStateOverride(SOURCE_ETHEREUM_MAINNET, ARBITRUM_USDT0, []).code).toBe(
      OVERRIDE_ERC20_BYTECODE
    );
    expect(
      getUnlimitedTokenStateOverride(ARBITRUM, "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", [MULTICHAIN_VAULT]).code
    ).toBe(OVERRIDE_ERC20_BYTECODE);
  });
});
