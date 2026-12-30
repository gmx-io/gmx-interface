import { describe, expect, it } from "vitest";

import { getSolanaTransferValidationError } from "domain/solana/transfers/validation";
import { NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";

const owner = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const recipient = "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1";
const sol = { address: NATIVE_TOKEN_ADDRESS, symbol: "SOL", decimals: 9, isNative: true };
const usdc = {
  address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  symbol: "USDC",
  decimals: 6,
  isNative: false,
};

describe("solana transfer validation", () => {
  it.each([
    ["11111111111111111111111111111111", true],
    [owner, true],
    ["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", true],
    ["0x0000000000000000000000000000000000000000", false],
    ["9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWW0", false],
    ["9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGY", false],
    ["", false],
  ])("checks %s as a 32-byte base58 address through the lazy Kit validator", async (value, valid) => {
    const { isValidSolanaAddress } = await import("lib/solana/address");
    expect(isValidSolanaAddress(value)).toBe(valid);
  });

  it.each([
    ["valid SOL", { token: sol, amount: 1_000_000n, solBalance: 2_000_000n }, undefined],
    [
      "invalid recipient",
      { token: sol, amount: 1_000_000n, solBalance: 2_000_000n, isRecipientValid: false },
      "valid Solana address",
    ],
    [
      "SOL without the fee",
      { token: sol, amount: 2_000_000n, solBalance: 2_000_000n },
      "Insufficient SOL in your wallet for gas.",
    ],
    [
      "token over balance",
      { token: usdc, amount: 2n, tokenBalance: 1n, solBalance: 1_000_000n },
      "Insufficient USDC balance",
    ],
    [
      "token rent",
      { token: usdc, amount: 1n, tokenBalance: 1n, solBalance: 10_000n, rentLamports: 2_039_280n },
      "Insufficient SOL in your wallet for gas.",
    ],
    // The rent is unknown until the quote returns, but a quoted fee alone still has to be covered.
    [
      "token fee before the rent is known",
      { token: usdc, amount: 1n, tokenBalance: 1n, solBalance: 10_000n, rentLamports: undefined, networkFee: 15_000n },
      "Insufficient SOL in your wallet for gas.",
    ],
    // The quote owns the fee: before it returns, no placeholder reserves anything, and Send is gated on the quote.
    [
      "token without a quoted fee",
      {
        token: usdc,
        amount: 1n,
        tokenBalance: 1n,
        solBalance: 10_000n,
        rentLamports: undefined,
        networkFee: undefined,
      },
      undefined,
    ],
    ["self send", { token: sol, amount: 1n, solBalance: 1_000_000n, recipient: owner }, "same as your wallet"],
    ["pending", { token: sol, amount: 1n, solBalance: 1_000_000n, isPending: true }, "not yet confirmed"],
    // Max reserves the fee and the rent-exempt minimum; a hand-typed amount must still leave 0 or a rent-exempt balance.
    ["SOL leaving a rent-paying balance", { token: sol, amount: 1_000_000n, solBalance: 1_015_000n }, "Leave at least"],
    ["SOL sending the whole balance", { token: sol, amount: 1_995_000n, solBalance: 2_000_000n }, undefined],
    [
      "token rent leaving a rent-paying balance",
      { token: usdc, amount: 1n, tokenBalance: 1n, solBalance: 2_100_000n, rentLamports: 2_039_280n },
      "Leave at least",
    ],
  ])("%s", (_name, input, expected) => {
    const error = getSolanaTransferValidationError({
      owner,
      recipient,
      isRecipientValid: true,
      tokenBalance: undefined,
      networkFee: 5_000n,
      rentLamports: 0n,
      isPending: false,
      ...input,
    });
    if (expected === undefined) expect(error).toBeUndefined();
    else expect(error).toContain(expected);
  });
});
