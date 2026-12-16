import { beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import type { SyntheticsState } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import { getDepositAmounts } from "domain/synthetics/trade/utils/deposit";
import { getWithdrawalAmounts } from "domain/synthetics/trade/utils/withdrawal";

import {
  selectDepositWithdrawalAmounts,
  selectPoolsDetailsBridgedAmountMinimum,
} from "../selectDepositWithdrawalAmounts";

type TestState = {
  paySource: "sourceChain" | "gmxAccount" | "settlementChain";
  isDeposit: boolean;
  focusedInput: "market" | "first" | "second";
  isGlv: boolean;
  isMarketTokenDeposit: boolean;
  firstTokenAmount: bigint;
  marketOrGlvTokenAmount: bigint;
};

const GM = "0x70d95587d40A2caf56bd97485aB3Eec10Bee6336";
const GLV = "0x528A5bac7E746C9A509A1f4F6dF58A03d44279F9";
const marketToken = { address: GM, symbol: "GM", decimals: 18 };
const glvToken = { address: GLV, symbol: "GLV", decimals: 18 };

const s = (state: unknown) => state as TestState;

vi.mock("context/PoolsDetailsContext/selectors", () => ({
  selectPoolsDetailsPaySource: (state: unknown) => s(state).paySource,
  selectPoolsDetailsFlags: (state: unknown) => ({
    isDeposit: s(state).isDeposit,
    isWithdrawal: !s(state).isDeposit,
    isPair: false,
  }),
  selectPoolsDetailsGlvInfo: (state: unknown) =>
    s(state).isGlv ? { glvTokenAddress: GLV, glvToken, markets: [] } : undefined,
  selectPoolsDetailsMarketInfo: () => ({
    marketTokenAddress: GM,
    isSameCollaterals: false,
    longToken: { address: "0xLong" },
    shortToken: { address: "0xShort" },
  }),
  selectPoolsDetailsMarketTokensData: () => ({}),
  selectPoolsDetailsMarketTokenData: () => marketToken,
  selectPoolsDetailsFocusedInput: (state: unknown) => s(state).focusedInput,
  selectPoolsDetailsMarketOrGlvTokenAmount: (state: unknown) => s(state).marketOrGlvTokenAmount,
  selectPoolsDetailsLongTokenAmount: () => 0n,
  selectPoolsDetailsShortTokenAmount: () => 0n,
  selectPoolsDetailsLongTokenAddress: () => "0xLong",
  selectPoolsDetailsShortTokenAddress: () => "0xShort",
  selectPoolsDetailsFirstTokenAddress: (state: unknown) => (s(state).isMarketTokenDeposit ? GM : "0xLong"),
  selectPoolsDetailsSecondTokenAddress: () => undefined,
  selectPoolsDetailsFirstTokenAmount: (state: unknown) => s(state).firstTokenAmount,
  selectPoolsDetailsSecondTokenAmount: () => 0n,
  selectPoolsDetailsIsMarketTokenDeposit: (state: unknown) => s(state).isMarketTokenDeposit,
  selectPoolsDetailsCollateralSwapTokens: () => undefined,
  selectPoolsDetailsDepositFindSwapPath: () => undefined,
  selectPoolsDetailsIsTransitRoute: () => false,
  selectPoolsDetailsTransitAmountOut: () => undefined,
  selectPoolsDetailsWithdrawalReceiveTokenAddress: () => undefined,
  selectPoolsDetailsWithdrawalFindSwapPath: () => undefined,
}));

vi.mock("context/SyntheticsStateContext/selectors/globalSelectors", () => ({
  selectChainId: () => ARBITRUM,
  selectUiFeeFactor: () => 0n,
  selectSwapFeeReceiverFactor: () => 0n,
}));

vi.mock("context/SyntheticsStateContext/selectors/tradeSelectors", () => ({
  makeSelectFindSwapPath: () => () => undefined,
}));

vi.mock("domain/synthetics/trade/utils/deposit", () => ({ getDepositAmounts: vi.fn() }));
vi.mock("domain/synthetics/trade/utils/withdrawal", () => ({ getWithdrawalAmounts: vi.fn() }));

const UNIT = 10n ** 12n;
const DUST = 345n;

function makeState(state: Partial<TestState>): SyntheticsState {
  return {
    paySource: "sourceChain",
    isDeposit: false,
    focusedInput: "market",
    isGlv: false,
    isMarketTokenDeposit: false,
    firstTokenAmount: 0n,
    marketOrGlvTokenAmount: 0n,
    ...state,
  } as unknown as SyntheticsState;
}

type AmountsParams = { strategy: string; marketTokenAmount: bigint; glvTokenAmount?: bigint };

// GM and GLV a quote from a typed receive amount returns
let receiveQuote = { marketTokenAmount: 0n, glvTokenAmount: 0n };

function mockWithdrawalAmounts(p: AmountsParams) {
  if (p.strategy !== "byMarketToken") {
    return receiveQuote;
  }

  return { marketTokenAmount: p.marketTokenAmount, glvTokenAmount: p.glvTokenAmount ?? 0n };
}

function mockDepositAmounts(p: AmountsParams) {
  return { marketTokenAmount: p.strategy === "byMarketToken" ? receiveQuote.marketTokenAmount : p.marketTokenAmount };
}

beforeEach(() => {
  vi.mocked(getDepositAmounts)
    .mockReset()
    .mockImplementation(mockDepositAmounts as never);
  vi.mocked(getWithdrawalAmounts)
    .mockReset()
    .mockImplementation(mockWithdrawalAmounts as never);
});

const GLV_SALE = { isGlv: true };
const GLV_PURCHASE = { isDeposit: true, isGlv: true, isMarketTokenDeposit: true };

describe("selectDepositWithdrawalAmounts for GM and GLV bridged from a source chain TRD-307", () => {
  it.each([
    ["GM sale", { marketOrGlvTokenAmount: 5n * UNIT + DUST }, "marketTokenAmount", 5n * UNIT],
    ["GLV sale", { ...GLV_SALE, marketOrGlvTokenAmount: 5n * UNIT + DUST }, "glvTokenAmount", 5n * UNIT],
    ...(["first", "second"] as const).map(
      (focusedInput) =>
        [
          `GLV purchase paid with GM focused on ${focusedInput}`,
          { ...GLV_PURCHASE, focusedInput, firstTokenAmount: 5n * UNIT + DUST },
          "marketTokenAmount",
          5n * UNIT,
        ] as const
    ),
    ["exactly transferable GM sale", { marketOrGlvTokenAmount: 5n * UNIT }, "marketTokenAmount", 5n * UNIT],
    ["GM sale below one unit", { marketOrGlvTokenAmount: UNIT - 1n }, "marketTokenAmount", 0n],
    ...(["gmxAccount", "settlementChain"] as const).map(
      (paySource) =>
        [
          `${paySource} GM sale`,
          { paySource, marketOrGlvTokenAmount: 5n * UNIT + DUST },
          "marketTokenAmount",
          5n * UNIT + DUST,
        ] as const
    ),
  ] as const)("quotes a typed %s with the amount the bridge delivers", (_, state, field, expected) => {
    const amounts = selectDepositWithdrawalAmounts(makeState(state as Partial<TestState>));

    expect(amounts?.[field]).toBe(expected);
  });

  it.each([
    [
      "GM sale",
      getWithdrawalAmounts,
      { focusedInput: "first", firstTokenAmount: 1n },
      { marketTokenAmount: 11n * UNIT + DUST, glvTokenAmount: 0n },
      "byMarketToken",
      "marketTokenAmount",
      12n * UNIT,
    ],
    [
      "GLV sale",
      getWithdrawalAmounts,
      { ...GLV_SALE, focusedInput: "second", firstTokenAmount: 1n },
      { marketTokenAmount: 11n * UNIT + DUST, glvTokenAmount: 7n * UNIT + DUST },
      "byMarketToken",
      "glvTokenAmount",
      8n * UNIT,
    ],
    [
      "GLV purchase paid with GM",
      getDepositAmounts,
      { ...GLV_PURCHASE, focusedInput: "market", marketOrGlvTokenAmount: 3n * UNIT },
      { marketTokenAmount: 7n * UNIT + DUST, glvTokenAmount: 0n },
      "byCollaterals",
      "marketTokenAmount",
      8n * UNIT,
    ],
    [
      "exactly transferable GM sale",
      getWithdrawalAmounts,
      { focusedInput: "first", firstTokenAmount: 1n },
      { marketTokenAmount: 7n * UNIT, glvTokenAmount: 0n },
      undefined,
      "marketTokenAmount",
      7n * UNIT,
    ],
    [
      "exactly transferable GLV purchase paid with GM",
      getDepositAmounts,
      { ...GLV_PURCHASE, focusedInput: "market", marketOrGlvTokenAmount: 3n * UNIT },
      { marketTokenAmount: 7n * UNIT, glvTokenAmount: 0n },
      undefined,
      "marketTokenAmount",
      7n * UNIT,
    ],
  ] as const)(
    "quotes a %s typed by receive amount with the next transferable amount",
    (_, getAmounts, state, quote, requoteStrategy, field, expected) => {
      receiveQuote = quote;

      const amounts = selectDepositWithdrawalAmounts(makeState(state as Partial<TestState>));
      const requotes = vi
        .mocked(getAmounts)
        .mock.calls.slice(1)
        .map(([params]) => params);

      expect(requotes).toEqual(
        requoteStrategy ? [expect.objectContaining({ strategy: requoteStrategy, [field]: expected })] : []
      );
      expect(amounts?.[field as "marketTokenAmount"]).toBe(expected);
    }
  );

  it.each([
    ["GM sale below one unit", { marketOrGlvTokenAmount: UNIT - 1n }, UNIT],
    [
      "GLV purchase paid with GM below one unit",
      { ...GLV_PURCHASE, focusedInput: "second", firstTokenAmount: 1n },
      UNIT,
    ],
    ["GM sale of one unit", { marketOrGlvTokenAmount: UNIT }, undefined],
    ["empty GM sale", { marketOrGlvTokenAmount: 0n }, undefined],
    ["GM sale typed by receive amount", { focusedInput: "first", marketOrGlvTokenAmount: 1n }, undefined],
    ["GMX Account GM sale below one unit", { paySource: "gmxAccount", marketOrGlvTokenAmount: 1n }, undefined],
  ] as const)("asks for the bridge minimum on a %s", (_, state, expected) => {
    expect(selectPoolsDetailsBridgedAmountMinimum(makeState(state as Partial<TestState>))).toBe(expected);
  });
});
