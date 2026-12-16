import { beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import type { SyntheticsState } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import { getDepositAmounts } from "domain/synthetics/trade/utils/deposit";
import { getWithdrawalAmounts } from "domain/synthetics/trade/utils/withdrawal";

import { selectDepositWithdrawalAmounts } from "../selectDepositWithdrawalAmounts";

type TestState = {
  paySource: "sourceChain" | "gmxAccount";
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

const RECEIVE_DRIVEN_AMOUNT = 7n * UNIT + DUST;

type AmountsParams = { strategy: string; marketTokenAmount: bigint; glvTokenAmount?: bigint };

// Echo the pay amount; a quote from a typed receive amount returns a GM or GLV amount with dust
function mockWithdrawalAmounts(p: AmountsParams) {
  const isTypedReceive = p.strategy !== "byMarketToken";

  return {
    marketTokenAmount: isTypedReceive ? RECEIVE_DRIVEN_AMOUNT : p.marketTokenAmount,
    glvTokenAmount: isTypedReceive ? RECEIVE_DRIVEN_AMOUNT : p.glvTokenAmount ?? 0n,
  };
}

function mockDepositAmounts(p: AmountsParams) {
  return { marketTokenAmount: p.strategy === "byMarketToken" ? RECEIVE_DRIVEN_AMOUNT : p.marketTokenAmount };
}

beforeEach(() => {
  vi.mocked(getDepositAmounts)
    .mockReset()
    .mockImplementation(mockDepositAmounts as never);
  vi.mocked(getWithdrawalAmounts)
    .mockReset()
    .mockImplementation(mockWithdrawalAmounts as never);
});

describe("selectDepositWithdrawalAmounts for GM and GLV bridged from a source chain TRD-307", () => {
  it("quotes a typed GM sale with the amount the bridge delivers", () => {
    const amounts = selectDepositWithdrawalAmounts(makeState({ marketOrGlvTokenAmount: 5n * UNIT + DUST }));

    expect(amounts?.marketTokenAmount).toBe(5n * UNIT);
  });

  it("quotes a typed GLV sale with the amount the bridge delivers", () => {
    const amounts = selectDepositWithdrawalAmounts(
      makeState({ isGlv: true, marketOrGlvTokenAmount: 5n * UNIT + DUST })
    );

    expect(amounts?.glvTokenAmount).toBe(5n * UNIT);
  });

  it("keeps an exactly transferable amount whole", () => {
    const amounts = selectDepositWithdrawalAmounts(makeState({ marketOrGlvTokenAmount: 5n * UNIT }));

    expect(amounts?.marketTokenAmount).toBe(5n * UNIT);
    expect(getWithdrawalAmounts).toHaveBeenCalledTimes(1);
  });

  it("quotes a GM sale typed by receive amount again with the next transferable GM amount", () => {
    const amounts = selectDepositWithdrawalAmounts(makeState({ focusedInput: "first", firstTokenAmount: 1n }));

    expect(getWithdrawalAmounts).toHaveBeenCalledTimes(2);
    expect(vi.mocked(getWithdrawalAmounts).mock.calls[1][0]).toMatchObject({
      strategy: "byMarketToken",
      marketTokenAmount: 8n * UNIT,
    });
    expect(amounts?.marketTokenAmount).toBe(8n * UNIT);
  });

  it("quotes a GLV sale typed by receive amount again with the next transferable GLV amount", () => {
    const amounts = selectDepositWithdrawalAmounts(
      makeState({ isGlv: true, focusedInput: "second", firstTokenAmount: 1n })
    );

    expect(vi.mocked(getWithdrawalAmounts).mock.calls[1][0]).toMatchObject({
      strategy: "byMarketToken",
      glvTokenAmount: 8n * UNIT,
    });
    expect(amounts?.glvTokenAmount).toBe(8n * UNIT);
  });

  it("quotes a GLV purchase paid with typed GM with the amount the bridge delivers", () => {
    const amounts = selectDepositWithdrawalAmounts(
      makeState({
        isDeposit: true,
        isGlv: true,
        isMarketTokenDeposit: true,
        focusedInput: "first",
        firstTokenAmount: 5n * UNIT + DUST,
      })
    );

    expect(amounts?.marketTokenAmount).toBe(5n * UNIT);
  });

  it("quotes a GLV purchase typed by GLV amount again with the next transferable GM amount", () => {
    const amounts = selectDepositWithdrawalAmounts(
      makeState({
        isDeposit: true,
        isGlv: true,
        isMarketTokenDeposit: true,
        focusedInput: "market",
        marketOrGlvTokenAmount: 3n * UNIT,
      })
    );

    expect(vi.mocked(getDepositAmounts).mock.calls[1][0]).toMatchObject({
      strategy: "byCollaterals",
      marketTokenAmount: 8n * UNIT,
    });
    expect(amounts?.marketTokenAmount).toBe(8n * UNIT);
  });

  it("drops a typed amount below one transferable unit to zero", () => {
    const amounts = selectDepositWithdrawalAmounts(makeState({ marketOrGlvTokenAmount: UNIT - 1n }));

    expect(amounts?.marketTokenAmount).toBe(0n);
  });

  it("leaves GMX Account sales unchanged", () => {
    const amounts = selectDepositWithdrawalAmounts(
      makeState({ paySource: "gmxAccount", marketOrGlvTokenAmount: 5n * UNIT + DUST })
    );

    expect(amounts?.marketTokenAmount).toBe(5n * UNIT + DUST);
  });
});
