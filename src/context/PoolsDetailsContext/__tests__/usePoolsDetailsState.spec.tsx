import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GlvInfoData, MarketsInfoData } from "domain/synthetics/markets";
import { Mode, Operation } from "domain/synthetics/markets/types";
import { SOURCE_BASE_MAINNET } from "sdk/configs/chains";

import { getGmSwapBoxAvailableModes } from "components/GmSwap/GmSwapBox/getGmSwapBoxAvailableModes";

const ETH_MARKET = "0x70d95587d40A2caf56bd97485aB3Eec10Bee6336";
const GLV_WETH_USDC = "0x528A5bac7E746C9A509A1f4F6dF58A03d44279F9";
const GLV_USDG = "0x4Cd5A94a30876320ac65F2e192493EE476f13866";

const url = vi.hoisted(() => ({ market: "", srcChainId: undefined as number | undefined }));

vi.mock("lib/chains", () => ({ useChainId: () => ({ chainId: 42161, srcChainId: url.srcChainId }) }));
vi.mock("lib/useRouteQuery", () => {
  const query = new URLSearchParams();
  return { default: () => query };
});
vi.mock("lib/useReactRouterSearchParam", () => ({ useReactRouterSearchParam: () => [url.market, vi.fn()] }));
vi.mock("domain/synthetics/markets", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMarketTokensDataRequest: () => ({ marketTokensData: undefined }),
}));
vi.mock("components/GmxAccountModal/hooks", () => ({ useMultichainTradeTokensRequest: () => undefined }));

import { usePoolsDetailsState, type PoolsDetailsState } from "../PoolsDetailsContext";

const marketsInfoData = { [ETH_MARKET]: { isSameCollaterals: false } } as unknown as MarketsInfoData;
const glvData = {
  [GLV_WETH_USDC]: { isGlv: true, isSameCollaterals: false },
  [GLV_USDG]: { isGlv: true, isSameCollaterals: true },
} as unknown as GlvInfoData;

const multichainMarketTokensBalancesResult = { tokenBalances: {}, isLoading: false } as any;

let state: PoolsDetailsState;

function Harness({ isGmSwapOn = true, isGlvSwapOn = true }: { isGmSwapOn?: boolean; isGlvSwapOn?: boolean }) {
  state = usePoolsDetailsState({
    enabled: true,
    marketsInfoData,
    account: undefined,
    glvData,
    withGlv: true,
    multichainMarketTokensBalancesResult,
    isExpressAvailable: true,
    isWithdrawalSwapEnabled: isGmSwapOn,
    isGlvWithdrawalSwapEnabled: isGlvSwapOn,
  })!;

  return null;
}

beforeEach(() => {
  localStorage.clear();
  url.srcChainId = undefined;
});

afterEach(cleanup);

describe("usePoolsDetailsState mode", () => {
  it.each`
    pool                 | market           | isSameCollaterals | isGmSwapOn | isGlvSwapOn | saleMode
    ${"GM"}              | ${ETH_MARKET}    | ${false}          | ${true}    | ${false}    | ${Mode.Single}
    ${"GM"}              | ${ETH_MARKET}    | ${false}          | ${false}   | ${true}     | ${Mode.Pair}
    ${"GLV"}             | ${GLV_WETH_USDC} | ${false}          | ${true}    | ${true}     | ${Mode.Single}
    ${"GLV"}             | ${GLV_WETH_USDC} | ${false}          | ${true}    | ${false}    | ${Mode.Pair}
    ${"GLV"}             | ${GLV_WETH_USDC} | ${false}          | ${false}   | ${true}     | ${Mode.Pair}
    ${"GLV [USDG-USDG]"} | ${GLV_USDG}      | ${true}           | ${true}    | ${true}     | ${Mode.Single}
    ${"GLV [USDG-USDG]"} | ${GLV_USDG}      | ${true}           | ${false}   | ${false}    | ${Mode.Single}
  `(
    "opens a $pool sale in a mode the tabs offer, withdrawal swaps on: GM $isGmSwapOn, GLV $isGlvSwapOn",
    ({ pool, market, isSameCollaterals, isGmSwapOn, isGlvSwapOn, saleMode }) => {
      url.market = market;
      render(<Harness isGmSwapOn={isGmSwapOn} isGlvSwapOn={isGlvSwapOn} />);
      act(() => state.setOperation(Operation.Withdrawal));

      expect(state.mode).toBe(saleMode);
      expect(
        getGmSwapBoxAvailableModes({
          operation: Operation.Withdrawal,
          market: { isSameCollaterals },
          paySource: state.paySource!,
          isWithdrawalSwapEnabled: pool === "GM" ? isGmSwapOn : isGmSwapOn && isGlvSwapOn,
        })
      ).toContain(state.mode);
    }
  );

  it("leaves Pair when a GLV with one collateral is opened", () => {
    url.market = ETH_MARKET;
    const { rerender } = render(<Harness />);
    act(() => state.setMode(Mode.Pair));
    expect(state.mode).toBe(Mode.Pair);

    url.market = GLV_USDG;
    rerender(<Harness />);

    expect(state.mode).toBe(Mode.Single);
  });

  it("returns to the user's mode and pay source after a sale forced into Pair", () => {
    url.market = ETH_MARKET;
    url.srcChainId = SOURCE_BASE_MAINNET;
    render(<Harness isGmSwapOn={false} />);
    expect([state.mode, state.paySource]).toEqual([Mode.Single, "sourceChain"]);

    act(() => state.setOperation(Operation.Withdrawal));
    expect(state.mode).toBe(Mode.Pair);

    act(() => state.setOperation(Operation.Deposit));
    expect([state.mode, state.paySource]).toEqual([Mode.Single, "sourceChain"]);
  });
});
