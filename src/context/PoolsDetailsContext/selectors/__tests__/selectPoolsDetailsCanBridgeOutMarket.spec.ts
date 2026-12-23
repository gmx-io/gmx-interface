import { describe, expect, it } from "vitest";

import { ARBITRUM } from "config/chains";
import type { SyntheticsState } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import { Mode, Operation } from "domain/synthetics/markets/types";
import { IS_EXPRESS_AVAILABLE_UI_FLAG } from "domain/synthetics/uiFlags/uiFlags";

import { selectPoolsDetailsCanBridgeOutMarket } from "../poolsDetailsDerivedSelectors";

const GM_ETH_USD = "0x70d95587d40A2caf56bd97485aB3Eec10Bee6336";
// no Stargate pool, so it can't leave the GMX Account for another network
const GM_DOGE_USD = "0x6853EA96FF216fAb11D2d930CE3C508556A4bdc4";

function makeState({
  market,
  isPaused,
  gmxAccountBalance,
}: {
  market: string;
  isPaused: boolean;
  gmxAccountBalance: bigint;
}) {
  return {
    uiFlags: { [IS_EXPRESS_AVAILABLE_UI_FLAG]: { enabled: !isPaused } },
    globals: {
      chainId: ARBITRUM,
      depositMarketTokensData: { [market]: { address: market, gmxAccountBalance } },
    },
    poolsDetails: { glvOrMarketAddress: market, operation: Operation.Deposit, mode: Mode.Single },
  } as unknown as SyntheticsState;
}

describe("selectPoolsDetailsCanBridgeOutMarket TRD-256", () => {
  it.each([
    { name: "a bridgeable GM", market: GM_ETH_USD, isPaused: false, gmxAccountBalance: 1n, expected: true },
    {
      name: "a GM without a Stargate pool",
      market: GM_DOGE_USD,
      isPaused: false,
      gmxAccountBalance: 1n,
      expected: false,
    },
    {
      name: "a GM without a Stargate pool while paused",
      market: GM_DOGE_USD,
      isPaused: true,
      gmxAccountBalance: 1n,
      expected: true,
    },
    {
      name: "an empty GMX Account while paused",
      market: GM_DOGE_USD,
      isPaused: true,
      gmxAccountBalance: 0n,
      expected: false,
    },
  ])("offers the GMX Account withdrawal for $name: $expected", ({ market, isPaused, gmxAccountBalance, expected }) => {
    expect(selectPoolsDetailsCanBridgeOutMarket(makeState({ market, isPaused, gmxAccountBalance }))).toBe(expected);
  });
});
