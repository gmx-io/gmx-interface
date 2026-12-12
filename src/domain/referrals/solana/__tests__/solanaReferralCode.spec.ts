import { afterEach, describe, expect, it, vi } from "vitest";

import * as abConfig from "config/ab";
import { SOLANA_REFERRAL_CODE_KEY } from "config/localStorage";

import {
  decodeSolanaReferralCodeBytes,
  encodeSolanaReferralCodeBytes,
  getSolanaReferralCodeValidationError,
  isValidSolanaReferralCode,
} from "../solanaReferralCode";
import {
  clearStoredSolanaReferralCode,
  getStoredSolanaReferralCode,
  setStoredSolanaReferralCode,
} from "../solanaReferralStorage";

describe("solanaReferralCode", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it.each([
    {
      code: "2",
      expectedHex: "0000000000000001",
    },
    {
      // 15 * 58^2 + 20 * 58 + 30 = 51650 = 0xc9c2
      code: "GMX",
      expectedHex: "000000000000c9c2",
    },
    {
      // u64::MAX = 0xffffffffffffffff -> "jpXCZedGfVQ" in Base58
      code: "jpXCZedGfVQ",
      expectedHex: "ffffffffffffffff",
    },
  ])("encodes and round-trips canonical 8-byte Base58 referral code $code", ({ code, expectedHex }) => {
    const encoded = encodeSolanaReferralCodeBytes(code);
    expect(encoded).toBeDefined();
    expect(Buffer.from(encoded!).toString("hex")).toBe(expectedHex);
    expect(decodeSolanaReferralCodeBytes(encoded!)).toBe(code);
    expect(getSolanaReferralCodeValidationError(code)).toBe("");
    expect(isValidSolanaReferralCode(code)).toBe(true);
  });

  it.each([
    { input: "", valid: false, hasError: false },
    { input: "   ", valid: false, hasError: false },
    { input: "GMX0", valid: false, hasError: true },
    { input: "GMXO", valid: false, hasError: true },
    { input: "GMXI", valid: false, hasError: true },
    { input: "GMXl", valid: false, hasError: true },
    { input: "GMX_SOL", valid: false, hasError: true },
    { input: "1", valid: false, hasError: true },
    { input: "1111", valid: false, hasError: true },
    { input: "1GMX", valid: false, hasError: true },
    // 2^64 (1 above u64::MAX) overflows `[u8; 8]`
    { input: "jpXCZedGfVR", valid: false, hasError: true },
    // 12 non-'1' chars always overflow `[u8; 8]`
    { input: "222222222222", valid: false, hasError: true },
    // > 12 chars
    { input: "abcdefghijkmn", valid: false, hasError: true },
  ])("validates invalid or empty referral code input '$input'", ({ input, valid, hasError }) => {
    expect(isValidSolanaReferralCode(input)).toBe(valid);
    expect(encodeSolanaReferralCodeBytes(input)).toBeUndefined();
    expect(Boolean(getSolanaReferralCodeValidationError(input))).toBe(hasError);
  });

  it("returns undefined when decoding all-zero or wrong-length byte arrays", () => {
    expect(decodeSolanaReferralCodeBytes(new Uint8Array(8))).toBeUndefined();
    expect(decodeSolanaReferralCodeBytes(new Uint8Array(7))).toBeUndefined();
  });

  it("gates Solana referral localStorage persistence by solanaNetwork and conditional code match", () => {
    const flagSpy = vi.spyOn(abConfig, "getIsSolanaNetworkEnabled").mockReturnValue(false);

    expect(setStoredSolanaReferralCode("GMX")).toBe(false);
    expect(window.localStorage.getItem(SOLANA_REFERRAL_CODE_KEY)).toBeNull();

    window.localStorage.setItem(SOLANA_REFERRAL_CODE_KEY, "GMX");
    expect(getStoredSolanaReferralCode()).toBeUndefined();

    flagSpy.mockReturnValue(true);
    expect(getStoredSolanaReferralCode()).toBe("GMX");

    // Stale/invalid stored text parses safely to undefined
    window.localStorage.setItem(SOLANA_REFERRAL_CODE_KEY, "bad_code_0");
    expect(getStoredSolanaReferralCode()).toBeUndefined();

    expect(setStoredSolanaReferralCode("  GMX  ")).toBe(true);
    expect(getStoredSolanaReferralCode()).toBe("GMX");

    // Conditional clear leaves a newer replacement code untouched
    clearStoredSolanaReferralCode("OTHER");
    expect(getStoredSolanaReferralCode()).toBe("GMX");

    clearStoredSolanaReferralCode("GMX");
    expect(getStoredSolanaReferralCode()).toBeUndefined();
  });
});
