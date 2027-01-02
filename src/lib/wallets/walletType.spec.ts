import { beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM, AVALANCHE } from "sdk/configs/chains";

import { canUseExternalOrderSwapSigner } from "./walletType";

const request = vi.hoisted(() => vi.fn());
vi.mock("./walletConfig", () => ({
  getPublicClientWithRpc: (chainId: number) => ({ request: (query: unknown) => request(chainId, query) }),
}));

const account = "0x1234567890123456789012345678901234567890";

describe("external order signer eligibility", () => {
  beforeEach(() => {
    request.mockReset();
  });

  it.each([
    { code: "0x", eligible: true },
    { code: "0xef01000000000000000000000000000000000000000001", eligible: true },
    { code: "0x6080604052", eligible: false },
    { code: undefined, eligible: false },
  ])("checks code $code without requiring a transaction history", async ({ code, eligible }) => {
    request.mockResolvedValue(code);
    await expect(canUseExternalOrderSwapSigner(account, ARBITRUM)).resolves.toBe(eligible);
    expect(request).toHaveBeenCalledExactlyOnceWith(ARBITRUM, {
      method: "eth_getCode",
      params: [account, "latest"],
    });
  });

  it("requires readable, supported code on both relevant chains", async () => {
    request.mockImplementation((chainId) => {
      if (chainId === ARBITRUM) return "0x";
      throw new Error("account code unavailable");
    });
    await expect(canUseExternalOrderSwapSigner(account, ARBITRUM, AVALANCHE)).resolves.toBe(false);
    expect(request).toHaveBeenCalledTimes(2);
  });
});
