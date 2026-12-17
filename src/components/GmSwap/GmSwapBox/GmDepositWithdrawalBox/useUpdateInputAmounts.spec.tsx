import { act, cleanup, render } from "@testing-library/react";
import { useMemo, useState } from "react";
import { afterEach, expect, it } from "vitest";

import { selectDepositWithdrawalAmounts } from "context/PoolsDetailsContext/selectors/selectDepositWithdrawalAmounts";
import type { SyntheticsState } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import { StateCtx } from "context/SyntheticsStateContext/utils";
import { Mode, Operation, type GmPaySource } from "domain/synthetics/markets/types";
import { createMockMarketInfo, MOCK_MARKET_ADDRESS } from "domain/testUtils/mockMarketInfo";
import { createMockSyntheticsState } from "domain/testUtils/mockSyntheticsState";
import { ETH_ADDRESS, ETH_TOKEN, USDC_ADDRESS } from "domain/testUtils/mockTokens";
import { expandDecimals } from "lib/numbers";
import type { MarketInfo } from "sdk/utils/markets/types";

import { useUpdateInputAmounts } from "./useUpdateInputAmounts";

const GLV_ADDRESS = "0x528A5bac7E746C9A509A1f4F6dF58A03d44279F9";
const THREE_USD = { minPrice: expandDecimals(3, 30), maxPrice: expandDecimals(3, 30) };
const GM_TOKEN = { address: MOCK_MARKET_ADDRESS, symbol: "GM", decimals: 18, prices: THREE_USD };
const GLV_INFO = {
  isGlv: true,
  glvTokenAddress: GLV_ADDRESS,
  longTokenAddress: ETH_ADDRESS,
  shortTokenAddress: USDC_ADDRESS,
  glvToken: { ...GM_TOKEN, address: GLV_ADDRESS, symbol: "GLV" },
};
const NO_FEES = { swapFeeFactorForBalanceWasImproved: 0n, swapFeeFactorForBalanceWasNotImproved: 0n };
const USDC_POOL = createMockMarketInfo(ETH_TOKEN, { ...NO_FEES, longPoolAmount: 0n });
const EVEN_POOL = createMockMarketInfo(ETH_TOKEN, NO_FEES);

type Sale = {
  paySource: GmPaySource;
  isGlv?: boolean;
  tokens?: [string, string];
  focusedInput: "first" | "second";
  receive: [string, string];
  pool?: MarketInfo;
  gmPrice?: bigint;
};

let state: SyntheticsState;
let recompute: () => void;

function UpdateInputAmounts() {
  useUpdateInputAmounts();
  return null;
}

function SaleForm({ paySource, isGlv, tokens, focusedInput, receive, pool, gmPrice = expandDecimals(3, 30) }: Sale) {
  const [firstTokenInputValue, setFirstTokenInputValue] = useState(receive[0]);
  const [secondTokenInputValue, setSecondTokenInputValue] = useState(receive[1]);
  const [marketOrGlvTokenInputValue, setMarketOrGlvTokenInputValue] = useState("");
  const [priceUpdate, setPriceUpdate] = useState(0);
  recompute = () => setPriceUpdate((prev) => prev + 1);

  state = useMemo(() => {
    const marketInfo = { ...(pool ?? (tokens ? EVEN_POOL : USDC_POOL)) };
    const gmToken = { ...GM_TOKEN, prices: { minPrice: gmPrice, maxPrice: gmPrice } };
    const mockState = createMockSyntheticsState({ marketInfo });

    return {
      ...mockState,
      globals: { ...mockState.globals, glvInfo: { glvData: { [GLV_ADDRESS]: GLV_INFO } } },
      poolsDetails: {
        operation: Operation.Withdrawal,
        mode: tokens ? Mode.Pair : Mode.Single,
        paySource,
        focusedInput,
        glvOrMarketAddress: isGlv ? GLV_ADDRESS : MOCK_MARKET_ADDRESS,
        selectedMarketAddressForGlv: isGlv ? MOCK_MARKET_ADDRESS : undefined,
        withdrawalMarketTokensData: { [MOCK_MARKET_ADDRESS]: gmToken },
        firstTokenAddress: tokens?.[0] ?? USDC_ADDRESS,
        secondTokenAddress: tokens?.[1],
        firstTokenInputValue,
        secondTokenInputValue,
        marketOrGlvTokenInputValue,
        setFirstTokenInputValue,
        setSecondTokenInputValue,
        setMarketOrGlvTokenInputValue,
      },
      priceUpdate,
    } as unknown as SyntheticsState;
  }, [
    paySource,
    isGlv,
    tokens,
    focusedInput,
    pool,
    gmPrice,
    firstTokenInputValue,
    secondTokenInputValue,
    marketOrGlvTokenInputValue,
    priceUpdate,
  ]);

  return (
    <StateCtx.Provider value={state}>
      <UpdateInputAmounts />
    </StateCtx.Provider>
  );
}

function getInputs() {
  const { firstTokenInputValue, secondTokenInputValue, marketOrGlvTokenInputValue } = state.poolsDetails!;
  return [firstTokenInputValue, secondTokenInputValue, marketOrGlvTokenInputValue];
}

afterEach(cleanup);

const USDC_SALE = { focusedInput: "second", receive: ["10.", ""] } as const;
const USDC_FIRST: [string, string] = [USDC_ADDRESS, ETH_ADDRESS];
const USDC_FIRST_PAIR = { paySource: "sourceChain", tokens: USDC_FIRST } as const;

// GM and GLV cost $3: $10 needs 3.33.. and $40 needs 13.33.., the bridge takes 3.333334 and 13.333334
it.each([
  ["bridged GM sale", { paySource: "sourceChain", ...USDC_SALE }, ["10.", "", "3.333334"], 10_000_002n],
  ["bridged GLV sale", { paySource: "sourceChain", isGlv: true, ...USDC_SALE }, ["10.", "", "3.333334"], 10_000_002n],
  [
    "same-chain GM sale",
    { paySource: "settlementChain", ...USDC_SALE },
    ["10.", "", "3.333333333333333333"],
    10_000_000n,
  ],
  [
    "same-chain GM sale below one USDC",
    { paySource: "settlementChain", focusedInput: "second", receive: ["0.", ""] },
    ["0.", "", ""],
    0n,
  ],
  [
    "Pair GM sale by USDC in the first input",
    { ...USDC_FIRST_PAIR, focusedInput: "second", receive: ["20.", ""] },
    ["20.", "0.0100000005", "13.333334"],
    20_000_001n,
  ],
  [
    "Pair GLV sale by ETH in the second input",
    { ...USDC_FIRST_PAIR, isGlv: true, focusedInput: "first", receive: ["", "0.010"] },
    ["20.000001", "0.010", "13.333334"],
    20_000_001n,
  ],
  // one unit of GM at $1.5 pays 0.00000075 USDC, which rounds to 0
  [
    "bridged GM sale with a quote that rounds to zero",
    {
      paySource: "sourceChain",
      focusedInput: "second",
      receive: ["0.000001", ""],
      pool: EVEN_POOL,
      gmPrice: expandDecimals(15, 29),
    },
    ["0.000001", "", "0.000001"],
    0n,
  ],
] as [string, Sale, string[], bigint][])(
  "keeps the typed receive amount of a %s on every quote TRD-307",
  (_, sale, expectedInputs, quotedUsdc) => {
    render(<SaleForm {...sale} />);

    for (let i = 0; i < 3; i++) {
      expect(getInputs()).toEqual(expectedInputs);
      expect(selectDepositWithdrawalAmounts(state)?.shortTokenAmount).toBe(quotedUsdc);
      act(() => recompute());
    }
  }
);

it("clears the quoted receive amount when a Pair sale by ETH switches to Single with USDC TRD-307", () => {
  const sale: Sale = { paySource: "sourceChain", focusedInput: "first", receive: ["", "0.010"] };
  const { rerender } = render(<SaleForm {...sale} tokens={USDC_FIRST} />);
  expect(getInputs()).toEqual(["20.000001", "0.010", "13.333334"]);

  rerender(<SaleForm {...sale} />);
  const [usdcReceive, , pay] = getInputs();
  expect([usdcReceive, pay]).toEqual(["", ""]);
});
