import { describe, expect, it } from "vitest";

import { ARBITRUM_SEPOLIA } from "config/chains";
import type { SyntheticsState } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import { MOCK_GAS_LIMITS, MOCK_GAS_PRICE } from "domain/testUtils/mockChainData";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { createMockPositionInfo } from "domain/testUtils/mockPositionInfo";
import { createMockSyntheticsState, MOCK_ACCOUNT } from "domain/testUtils/mockSyntheticsState";
import {
  ETH_ADDRESS,
  ETH_TOKEN,
  NATIVE_ETH_ADDRESS,
  NATIVE_ETH_TOKEN,
  USDC_ADDRESS,
  USDC_TOKEN,
} from "domain/testUtils/mockTokens";
import { expandDecimals } from "lib/numbers";
import type { MarketInfo } from "sdk/utils/markets/types";
import { DecreasePositionSwapType, OrderType, type PositionOrderInfo } from "sdk/utils/orders/types";

import {
  selectOrderEditorDecreaseAmounts,
  selectOrderEditorReceiveOutputs,
  selectOrderEditorStoredWithdrawalWarning,
} from "../orderEditorSelectors";

const usd = (value: number) => expandDecimals(Math.round(value * 100), 28);
const usdc = (value: number) => BigInt(Math.round(value * 1e6));
const leverage = (sizeUsd: number, collateralUsd: number) => (usd(sizeUsd) * 10000n) / usd(collateralUsd);

// a TP of a 10 ETH long at $2,000 ($20,000 on 1,992 USDC) whose size is edited in the order editor; the TP triggers
// at the entry price, so the decrease has no PnL
function makeState(p: {
  tpSizeUsd: number;
  storedWithdrawal: bigint;
  editedSizeUsd: number;
  market?: Partial<MarketInfo>;
}): SyntheticsState {
  const marketInfo = createMockMarketInfo(ETH_TOKEN, {
    longInterestUsd: usd(20_000),
    longInterestInTokens: expandDecimals(10, 18),
    ...p.market,
  });
  const order = {
    key: "0xorder",
    account: MOCK_ACCOUNT,
    marketAddress: marketInfo.marketTokenAddress,
    marketInfo,
    indexToken: marketInfo.indexToken,
    initialCollateralTokenAddress: USDC_ADDRESS,
    initialCollateralToken: USDC_TOKEN,
    targetCollateralToken: USDC_TOKEN,
    swapPath: [],
    isLong: true,
    isTwap: false,
    shouldUnwrapNativeToken: false,
    srcChainId: 0n,
    orderType: OrderType.LimitDecrease,
    decreasePositionSwapType: DecreasePositionSwapType.NoSwap,
    sizeDeltaUsd: usd(p.tpSizeUsd),
    initialCollateralDeltaAmount: p.storedWithdrawal,
    triggerPrice: usd(2000),
    acceptablePrice: 0n,
    minOutputAmount: 0n,
    executionFee: expandDecimals(1, 15),
    uiFeeFactor: 0n,
  } as unknown as PositionOrderInfo;
  const position = createMockPositionInfo({
    account: MOCK_ACCOUNT,
    marketInfo,
    collateralToken: USDC_TOKEN,
    sizeInUsd: usd(20_000),
    sizeInTokens: expandDecimals(10, 18),
    collateralAmount: usdc(1992),
    collateralUsd: usd(1992),
  });

  const state = createMockSyntheticsState({
    account: MOCK_ACCOUNT,
    marketInfo,
    tokensData: { [USDC_ADDRESS]: USDC_TOKEN, [ETH_ADDRESS]: ETH_TOKEN, [NATIVE_ETH_ADDRESS]: NATIVE_ETH_TOKEN },
    positionsInfoData: { [position.key]: position },
    ordersInfoData: { [order.key]: order },
    orderEditor: {
      editingOrderState: { orderKey: order.key, source: "PositionsList" },
      sizeInputValue: String(p.editedSizeUsd),
      triggerPriceInputValue: "2000",
      acceptablePrice: 0n,
      acceptablePriceImpactBps: 0n,
    } as never,
  });

  Object.assign(state.globals, { chainId: ARBITRUM_SEPOLIA, gasLimits: MOCK_GAS_LIMITS, gasPrice: MOCK_GAS_PRICE });
  // production does not publish the receive-mode flag
  state.uiFlags = undefined;

  return state;
}

// 2.2.1 updateOrder can't change the stored collateral withdrawal: the keeper withdraws it from the position, or
// nothing when the rest of the position would break the leverage or collateral limits (DecreasePositionUtils)
describe("order editor stored withdrawal", () => {
  const halfTpCutToTenth = { tpSizeUsd: 10_000, storedWithdrawal: usdc(996), editedSizeUsd: 2_000 };

  it("quotes a TP size edit with the withdrawal the TP stored", () => {
    const state = makeState(halfTpCutToTenth);
    const receivedUsdc = selectOrderEditorReceiveOutputs(state).find(({ token }) => token.address === USDC_ADDRESS);

    expect(selectOrderEditorDecreaseAmounts(state)?.collateralDeltaAmount).toBe(usdc(996));
    // the withdrawal less the close fee, no PnL at the entry price
    expect(receivedUsdc?.amount).toBeGreaterThan(usdc(990));
  });

  it.each([
    {
      name: "a $10,000 TP cut to $2,000 leaves $18,000 on 1,992 - 996 USDC less fees",
      ...halfTpCutToTenth,
      withdrawalAmount: usdc(996),
      leverageRange: [leverage(18_000, 996), leverage(18_000, 990)],
    },
    {
      name: "an $18,000 TP cut to $1,000 leaves $19,000 on 1,992 - 1,792.8 USDC less fees",
      tpSizeUsd: 18_000,
      storedWithdrawal: usdc(1792.8),
      editedSizeUsd: 1_000,
      withdrawalAmount: usdc(1792.8),
      leverageRange: [leverage(19_000, 199.2), leverage(19_000, 198)],
    },
    {
      // shorts at 30 ETH: the close widens the gap from $40,000 to $42,000, an $82 impact on a $20 cap (1 %); the
      // contract takes $20 and the $62 excess from the collateral and trims the withdrawal by the excess
      name: "a TP cut to $2,000 with its impact past the cap leaves $18,000 on 1,992 - 996 - 20 USDC less fees",
      ...halfTpCutToTenth,
      market: {
        shortInterestUsd: usd(60_000),
        shortInterestInTokens: expandDecimals(30, 18),
        positionImpactFactorNegative: expandDecimals(5, 23),
      },
      withdrawalAmount: usdc(996 - 62),
      leverageRange: [leverage(18_000, 976), leverage(18_000, 970)],
    },
  ])(
    "warns about the withdrawal and the leverage after execution: $name",
    ({ withdrawalAmount, leverageRange, ...edit }) => {
      const warning = selectOrderEditorStoredWithdrawalWarning(makeState(edit));

      // the contract floors the impact excess in collateral units, and its fixed-point power can leave the excess a
      // hair under the exact value: one unit more withdrawn at most
      expect(warning?.withdrawalAmount).toBeGreaterThanOrEqual(withdrawalAmount);
      expect(warning?.withdrawalAmount).toBeLessThanOrEqual(withdrawalAmount + 1n);
      expect(warning?.nextLeverage).toBeGreaterThanOrEqual(leverageRange[0]);
      expect(warning?.nextLeverage).toBeLessThan(leverageRange[1]);
    }
  );

  it.each([
    { name: "the size is untouched", ...halfTpCutToTenth, editedSizeUsd: 10_000, quotedWithdrawal: usdc(996) },
    {
      name: "the rest of the position would be above max leverage",
      tpSizeUsd: 19_000,
      storedWithdrawal: usdc(1892.4),
      editedSizeUsd: 1_000,
      quotedWithdrawal: 0n,
    },
  ])("doesn't warn when $name", ({ quotedWithdrawal, ...edit }) => {
    const state = makeState(edit);

    expect(selectOrderEditorDecreaseAmounts(state)?.collateralDeltaAmount).toBe(quotedWithdrawal);
    expect(selectOrderEditorStoredWithdrawalWarning(state)).toBeUndefined();
  });
});
