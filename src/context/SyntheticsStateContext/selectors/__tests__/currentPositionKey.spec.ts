// @vitest-shared-worker
import { expect, it } from "vitest";

import { createMockMarketInfo, SECOND_ETH_MARKET_ADDRESS } from "domain/testUtils/mockMarketInfo";
import { createMockPositionInfo } from "domain/testUtils/mockPositionInfo";
import { createMockSyntheticsState, MOCK_ACCOUNT } from "domain/testUtils/mockSyntheticsState";
import { BTC_ADDRESS, ETH_TOKEN } from "domain/testUtils/mockTokens";
import { expandDecimals } from "lib/numbers";
import { TradeType } from "sdk/utils/trade/types";

import type { SyntheticsPageType } from "../../SyntheticsStateContextProvider";
import { selectCurrentPositionKey } from "../positionsSelectors";

// the trade box shows an ETH long in this pool with USDC collateral
const shownPool = createMockMarketInfo();
const otherPool = createMockMarketInfo(ETH_TOKEN, { marketTokenAddress: SECOND_ETH_MARKET_ADDRESS });
const otherToken = createMockMarketInfo(ETH_TOKEN, { marketTokenAddress: BTC_ADDRESS, indexTokenAddress: BTC_ADDRESS });

const account = MOCK_ACCOUNT;
const POSITIONS = {
  shown: createMockPositionInfo({ account, marketInfo: shownPool }),
  otherCollateral: createMockPositionInfo({
    account,
    marketInfo: shownPool,
    collateralToken: ETH_TOKEN,
    sizeInUsd: expandDecimals(9000, 30),
  }),
  otherSide: createMockPositionInfo({ account, marketInfo: shownPool, isLong: false }),
  otherPool: createMockPositionInfo({ account, marketInfo: otherPool }),
  otherToken: createMockPositionInfo({ account, marketInfo: otherToken }),
};
type PositionName = keyof typeof POSITIONS;

type Case = {
  name: string;
  open: PositionName[];
  isOtherPoolClosed?: boolean;
  tradeType?: TradeType;
  pageType?: SyntheticsPageType;
  current?: PositionName;
};

it.each<Case>([
  { name: "same collateral first", open: ["otherCollateral", "shown"], current: "shown" },
  { name: "other collateral", open: ["otherCollateral"], current: "otherCollateral" },
  { name: "other side", open: ["otherSide"] },
  { name: "swap", open: ["otherSide"], tradeType: TradeType.Swap },
  { name: "other pool", open: ["otherPool"] },
  { name: "closed pool", open: ["otherPool"], isOtherPoolClosed: true, current: "otherPool" },
  { name: "closed and shown pools", open: ["otherPool", "shown"], isOtherPoolClosed: true, current: "shown" },
  { name: "page without a trade box", open: ["otherPool"], isOtherPoolClosed: true, pageType: "accounts" },
  { name: "other token", open: ["otherToken"] },
])("$name → current position: $current TRD-368", ({ pageType = "trade", ...row }) => {
  const state = createMockSyntheticsState({
    account,
    marketInfo: shownPool,
    tradeType: row.tradeType,
    positionsInfoData: Object.fromEntries(row.open.map((name) => [POSITIONS[name].key, POSITIONS[name]])),
  });
  Object.assign(state.tradebox.availableTokensOptions, {
    sortedAllMarkets: row.isOtherPoolClosed ? [shownPool] : [shownPool, otherPool],
    sortedMarketConfigs: [shownPool],
  });

  expect(selectCurrentPositionKey({ ...state, pageType })).toBe(row.current && POSITIONS[row.current].key);
});
