import keyBy from "lodash/keyBy";
import { describe, expect, it } from "vitest";

import type { SyntheticsState } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import type { FeaturesSettings } from "domain/synthetics/features/useDisabledFeatures";
import { Mode, Operation } from "domain/synthetics/markets/types";
import { createMockMarketInfo, MOCK_MARKET_ADDRESS } from "domain/testUtils/mockMarketInfo";
import { createMockSyntheticsState } from "domain/testUtils/mockSyntheticsState";
import { ETH_ADDRESS, ETH_TOKEN, USDC_ADDRESS, USDC_TOKEN } from "domain/testUtils/mockTokens";
import { expandDecimals } from "lib/numbers";
import type { DeepPartial } from "lib/types";
import { ARBITRUM } from "sdk/configs/chains";
import { getTokenBySymbol } from "sdk/configs/tokens";
import type { MarketInfo } from "sdk/utils/markets/types";
import { applyFactor } from "sdk/utils/numbers";
import type { WithdrawalAmounts } from "sdk/utils/trade/types";

import {
  selectPoolsDetailsAvailableCollateralSwapToken,
  selectPoolsDetailsAvailableModes,
  selectPoolsDetailsIsWithdrawalSwapBlocked,
} from "../poolsDetailsDerivedSelectors";
import {
  selectDepositWithdrawalAmounts,
  selectPoolsDetailsCollateralSwapTotalFeesDeltaUsd,
} from "../selectDepositWithdrawalAmounts";

const SWAP_FEE_FACTOR = expandDecimals(5, 26);
const WITHDRAWAL_FEE_FACTOR = expandDecimals(3, 27);
const USDG = getTokenBySymbol(ARBITRUM, "USDG");
// BTC/USD [USDG-USDG]
const USDG_POOL_ADDRESS = "0xe57B97F2f83F39E74Ec83f3e039FD370884784fF";
// SWAP-ONLY [USDC-USDG]
const USDC_USDG_SWAP_MARKET_ADDRESS = "0x408E8e83d4b8Ac4BDefFDF896B49268A5FE5Ef44";
const GLV_ADDRESS = "0x4Cd5A94a30876320ac65F2e192493EE476f13866";
const RECEIVE_TOKEN_ADDRESSES = [ETH_ADDRESS, USDC_ADDRESS];

function getWithdrawalSwapPathStats(
  marketInfo: MarketInfo,
  receiveTokenAddress: string,
  otherMarkets: MarketInfo[] = []
) {
  const marketToken = {
    ...USDC_TOKEN,
    address: marketInfo.marketTokenAddress,
    symbol: "GM",
    decimals: 18,
    prices: { minPrice: expandDecimals(1, 30), maxPrice: expandDecimals(1, 30) },
    totalSupply: expandDecimals(4_000_000, 18),
  };
  const state = createMockSyntheticsState({
    marketInfo,
    marketsInfoData: keyBy([marketInfo, ...otherMarkets], "marketTokenAddress"),
    poolsDetails: {
      glvOrMarketAddress: marketInfo.marketTokenAddress,
      operation: Operation.Withdrawal,
      mode: Mode.Single,
      firstTokenAddress: receiveTokenAddress,
      focusedInput: "market",
      marketOrGlvTokenInputValue: "1000",
      withdrawalMarketTokensData: { [marketInfo.marketTokenAddress]: marketToken },
    },
  });
  const amounts = selectDepositWithdrawalAmounts(state) as WithdrawalAmounts;

  return receiveTokenAddress === ETH_ADDRESS ? amounts.shortTokenSwapPathStats : amounts.longTokenSwapPathStats;
}

describe("pool withdrawal to one token", () => {
  it("charges the swap fee, not the withdrawal fee, on the swap after the withdrawal, as the contract does", () => {
    const marketInfo = createMockMarketInfo(ETH_TOKEN, {
      swapFeeFactorForBalanceWasImproved: SWAP_FEE_FACTOR,
      swapFeeFactorForBalanceWasNotImproved: SWAP_FEE_FACTOR,
      withdrawalFeeFactorBalanceWasImproved: WITHDRAWAL_FEE_FACTOR,
      withdrawalFeeFactorBalanceWasNotImproved: WITHDRAWAL_FEE_FACTOR,
    });

    for (const receiveTokenAddress of RECEIVE_TOKEN_ADDRESSES) {
      const [swap] = getWithdrawalSwapPathStats(marketInfo, receiveTokenAddress)!.swapSteps;
      const expectedSwapFeeUsd = applyFactor(swap.usdIn, SWAP_FEE_FACTOR);

      expect(swap.swapFeeUsd, receiveTokenAddress).toBe(expectedSwapFeeUsd);
    }
  });

  // DOGE/USD [WETH-USDC], a second route between the same tokens that charges 0.05% more
  const otherMarketInfo = createMockMarketInfo(ETH_TOKEN, {
    marketTokenAddress: "0x6853EA96FF216fAb11D2d930CE3C508556A4bdc4",
    swapFeeFactorForBalanceWasImproved: SWAP_FEE_FACTOR,
    swapFeeFactorForBalanceWasNotImproved: SWAP_FEE_FACTOR,
  });

  it("swaps through the pool even when its pool is full, as the withdrawal took those tokens out first", () => {
    const marketInfo = createMockMarketInfo(ETH_TOKEN);
    const fullMarketInfo = {
      ...marketInfo,
      maxLongPoolAmount: marketInfo.longPoolAmount / 2n,
      maxShortPoolAmount: marketInfo.shortPoolAmount / 2n,
    };

    for (const receiveTokenAddress of RECEIVE_TOKEN_ADDRESSES) {
      const swapPathStats = getWithdrawalSwapPathStats(fullMarketInfo, receiveTokenAddress, [otherMarketInfo]);

      expect(swapPathStats?.swapPath, receiveTokenAddress).toEqual([marketInfo.marketTokenAddress]);
    }
  });

  describe("a full pool that would end above its amount before the withdrawal", () => {
    // USDC in is favored, and with no ETH in the impact pool the contract pays the impact into the USDC pool
    const shortPoolAmount = expandDecimals(1_000_000, 6);
    const marketInfo = createMockMarketInfo(ETH_TOKEN, {
      shortPoolAmount,
      maxShortPoolAmount: shortPoolAmount,
      swapImpactFactorPositive: expandDecimals(1, 22),
      swapImpactFactorNegative: expandDecimals(1, 22),
      swapImpactExponentFactor: expandDecimals(2, 30),
      swapImpactPoolAmountLong: 0n,
      swapImpactPoolAmountShort: expandDecimals(10_000, 6),
    });

    it("is out of capacity, as the contract rejects the swap", () => {
      const [swap] = getWithdrawalSwapPathStats(marketInfo, ETH_ADDRESS)!.swapSteps;

      expect(swap.priceImpactDeltaUsd).toBeGreaterThan(0n);
      expect(swap.isOutCapacity).toBe(true);
    });

    it("has capacity while the pool is below its maximum", () => {
      const maxShortPoolAmount = shortPoolAmount * 2n;
      const [swap] = getWithdrawalSwapPathStats({ ...marketInfo, maxShortPoolAmount }, ETH_ADDRESS)!.swapSteps;

      expect(swap.isOutCapacity).toBe(false);
    });

    it("sends the swap through another market", () => {
      const swapPathStats = getWithdrawalSwapPathStats(marketInfo, ETH_ADDRESS, [otherMarketInfo]);

      expect(swapPathStats?.swapPath).toEqual([otherMarketInfo.marketTokenAddress]);
    });
  });
});

describe("sale while withdrawal swaps are switched off", () => {
  const getState = (poolsDetails: DeepPartial<SyntheticsState["poolsDetails"]>, withdrawalSwapEnabled = false) => ({
    ...createMockSyntheticsState({
      tokensData: { [USDC_ADDRESS]: USDC_TOKEN, [USDG.address]: { ...USDC_TOKEN, ...USDG } },
      poolsDetails: { operation: Operation.Withdrawal, mode: Mode.Single, ...poolsDetails },
    }),
    features: { withdrawalSwapEnabled, glvWithdrawalSwapEnabled: true } as FeaturesSettings,
  });
  const ethPool = { glvOrMarketAddress: MOCK_MARKET_ADDRESS, firstTokenAddress: USDC_ADDRESS };

  it("offers only Pair", () => {
    expect(selectPoolsDetailsAvailableModes(getState(ethPool))).toEqual([Mode.Pair]);
    expect(selectPoolsDetailsAvailableModes(getState(ethPool, true))).toEqual([Mode.Single, Mode.Pair]);
  });

  it("is blocked only when it needs a swap", () => {
    expect(selectPoolsDetailsIsWithdrawalSwapBlocked(getState(ethPool))).toBe(true);
    expect(selectPoolsDetailsIsWithdrawalSwapBlocked(getState({ ...ethPool, mode: Mode.Pair }))).toBe(false);
    expect(selectPoolsDetailsIsWithdrawalSwapBlocked(getState(ethPool, true))).toBe(false);
  });

  it.each([
    { pool: "GLV [USDG-USDG]", longTokenAddress: USDG.address, shortTokenAddress: USDG.address, isBlocked: false },
    { pool: "GLV [WETH-USDC]", longTokenAddress: ETH_ADDRESS, shortTokenAddress: USDC_ADDRESS, isBlocked: true },
  ])("is blocked for $pool before its GM pool is picked: $isBlocked", ({ isBlocked, ...tokens }) => {
    const state = getState({ glvOrMarketAddress: GLV_ADDRESS, firstTokenAddress: tokens.shortTokenAddress });
    const glvState = (glvData: object) =>
      ({ ...state, globals: { ...state.globals, glvInfo: { glvData } } }) as SyntheticsState;
    const glvInfo = { isGlv: true, glvTokenAddress: GLV_ADDRESS, ...tokens };

    expect(selectPoolsDetailsIsWithdrawalSwapBlocked(glvState({ [GLV_ADDRESS]: glvInfo }))).toBe(isBlocked);
    expect(selectPoolsDetailsIsWithdrawalSwapBlocked(glvState({}))).toBe(false);
  });

  describe("a USDG pool sold to USDC", () => {
    const usdgPool = {
      glvOrMarketAddress: USDG_POOL_ADDRESS,
      firstTokenAddress: USDC_ADDRESS,
      paySource: "settlementChain" as const,
    };

    it("keeps offering USDC and blocks only the pool route, as a Paxos conversion needs no swap", () => {
      const poolRoute = getState({ ...usdgPool, isTransitRoute: false });
      const paxosRoute = getState({ ...usdgPool, isTransitRoute: true });

      expect(selectPoolsDetailsAvailableCollateralSwapToken(poolRoute)?.address).toBe(USDC_ADDRESS);
      expect(selectPoolsDetailsIsWithdrawalSwapBlocked(poolRoute)).toBe(true);
      expect(selectPoolsDetailsIsWithdrawalSwapBlocked(paxosRoute)).toBe(false);
    });

    it("has no pool route to compare with Paxos, so Paxos takes any amount", () => {
      const usdgToken = { ...USDC_TOKEN, ...USDG };
      const marketInfo = createMockMarketInfo(ETH_TOKEN, {
        marketTokenAddress: USDG_POOL_ADDRESS,
        longTokenAddress: USDG.address,
        shortTokenAddress: USDG.address,
        longToken: usdgToken,
        shortToken: usdgToken,
        longPoolAmount: expandDecimals(2_000_000, 6),
        isSameCollaterals: true,
      });
      const swapMarketInfo = createMockMarketInfo(ETH_TOKEN, {
        marketTokenAddress: USDC_USDG_SWAP_MARKET_ADDRESS,
        isSpotOnly: true,
        longTokenAddress: USDC_ADDRESS,
        shortTokenAddress: USDG.address,
        longToken: USDC_TOKEN,
        shortToken: usdgToken,
        longPoolAmount: expandDecimals(2_000_000, 6),
        maxLongPoolAmount: expandDecimals(20_000_000, 6),
      });
      const marketToken = {
        ...USDC_TOKEN,
        address: USDG_POOL_ADDRESS,
        decimals: 18,
        totalSupply: expandDecimals(4_000_000, 18),
      };
      const getPoolFeesUsd = (withdrawalSwapEnabled: boolean) => {
        const state = createMockSyntheticsState({
          marketInfo,
          marketsInfoData: keyBy([marketInfo, swapMarketInfo], "marketTokenAddress"),
          tokensData: { [USDC_ADDRESS]: USDC_TOKEN, [USDG.address]: usdgToken },
          poolsDetails: {
            ...usdgPool,
            operation: Operation.Withdrawal,
            mode: Mode.Single,
            focusedInput: "market",
            marketOrGlvTokenInputValue: "1000",
            withdrawalMarketTokensData: { [USDG_POOL_ADDRESS]: marketToken },
          },
        });
        const features = { withdrawalSwapEnabled, glvWithdrawalSwapEnabled: true } as FeaturesSettings;

        return selectPoolsDetailsCollateralSwapTotalFeesDeltaUsd({ ...state, features });
      };

      expect(getPoolFeesUsd(true)).toBeTypeOf("bigint");
      expect(getPoolFeesUsd(false)).toBeUndefined();
    });
  });
});
