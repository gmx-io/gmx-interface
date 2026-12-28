import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import type { GlvInfoData } from "domain/synthetics/markets/types";
import { ETH_TOKEN, USDC_TOKEN } from "domain/testUtils/mockTokens";

import useUserClaimableAmounts from "../useUserClaimableAmounts";

const GLV = "0x528A5bac7E746C9A509A1f4F6dF58A03d44279F9";
const ACCOUNT = "0x1111111111111111111111111111111111111111";

const state = {
  globals: {
    glvInfo: { glvData: {} as GlvInfoData },
    marketsInfo: { marketsInfoData: {} },
    tokensDataResult: { tokensData: { [USDC_TOKEN.address]: USDC_TOKEN } },
  },
};

vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSelector: (selector: (s: typeof state) => unknown) => selector(state),
}));
vi.mock("domain/synthetics/markets", () => ({ useMarketTokensData: () => ({ marketTokensData: {} }) }));
vi.mock("lib/indexers", () => ({
  getEvmEnvioGraphClient: () => ({
    query: async () => ({
      data: {
        claimableAmounts: [
          { token: GLV, amount: "1000000000000000000", distributionId: "1" },
          { token: USDC_TOKEN.address, amount: "1000000", distributionId: "2" },
        ],
      },
    }),
  }),
}));
vi.mock("lib/multicall", () => ({
  useMulticall: () => ({
    data: { "1": { claimsDisabled: false }, "2": { claimsDisabled: false } },
    isLoading: false,
  }),
}));

let claimable: ReturnType<typeof useUserClaimableAmounts>;
function ClaimableHook() {
  claimable = useUserClaimableAmounts(ARBITRUM, ACCOUNT);

  return null;
}

describe("useUserClaimableAmounts", () => {
  afterEach(cleanup);

  const unpricedGlvData = {
    [GLV]: { longToken: ETH_TOKEN, shortToken: USDC_TOKEN, glvToken: { prices: undefined } },
  } as unknown as GlvInfoData;

  it.each([
    ["isn't loaded", {}],
    ["has no price", unpricedGlvData],
  ])("leaves out a distribution while the GLV it pays out %s TRD-301", async (_, glvData) => {
    state.globals.glvInfo.glvData = glvData;
    render(<ClaimableHook />);

    await waitFor(() => expect(claimable.isLoading).toBe(false));

    expect(Object.keys(claimable.claimableAmountsDataByDistributionId!)).toEqual(["2"]);
    expect(claimable.claimableAmountsDataByDistributionId!["2"].totalUsd).toBe(10n ** 30n);
  });
});
