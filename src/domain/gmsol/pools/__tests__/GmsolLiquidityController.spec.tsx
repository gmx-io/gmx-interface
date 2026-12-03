import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { setAbFlagEnabled } from "config/ab";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import { setIsSolanaNetworkSelected } from "config/solanaNetwork";
import type { PoolLiquidityFormState } from "domain/gmsol/pools/poolLiquidityForm";
import { Mode, Operation } from "domain/synthetics/markets/types";
import { solanaActiveSession } from "lib/solana/activeSession";

import { GmsolInsufficientSolError } from "../../transactions/errors";
import GmsolLiquidityController from "../GmsolLiquidityController";
import type { LiquidityOperation } from "../liquidityOperations";

const mocks = vi.hoisted(() => ({
  selectors: {} as Record<string, unknown>,
  wallet: {} as {
    address: string | undefined;
    walletId?: string;
    signTransaction: (() => Promise<Uint8Array>) | undefined;
  },
  balances: {} as { data?: Record<string, bigint>; error?: Error },
  quote: { quote: undefined as unknown, error: undefined as Error | undefined },
  prepare: vi.fn(),
  submit: vi.fn(),
  pools: { sdk: {}, glvs: { refetch: vi.fn() }, refetch: vi.fn() },
  mutate: vi.fn(),
  trading: true,
  settings: { savedAllowedSlippage: 30, setSavedAllowedSlippage: vi.fn() },
}));
vi.mock("context/PoolsDetailsContext/selectors", () =>
  Object.fromEntries(
    [
      "selectPoolsDetailsWithdrawalMarketTokensData",
      "selectPoolsDetailsFirstTokenAddress",
      "selectPoolsDetailsFirstTokenInputValue",
      "selectPoolsDetailsSecondTokenInputValue",
      "selectPoolsDetailsMarketOrGlvTokenInputValue",
      "selectPoolsDetailsGlvOrMarketAddress",
      "selectPoolsDetailsOperation",
      "selectPoolsDetailsMode",
      "selectPoolsDetailsSetFirstTokenAddress",
      "selectPoolsDetailsSetFirstTokenInputValue",
      "selectPoolsDetailsSetSecondTokenInputValue",
      "selectPoolsDetailsSetMarketOrGlvTokenInputValue",
      "selectPoolsDetailsSetMode",
      "selectPoolsDetailsSelectedMarketAddressForGlv",
      "selectPoolsDetailsSetSelectedMarketAddressForGlv",
    ].map((key) => [key, key])
  )
);
vi.mock("context/SyntheticsStateContext/selectors/globalSelectors", () =>
  Object.fromEntries(
    ["selectTokensData", "selectGlvAndMarketsInfoData", "selectDepositMarketTokensData"].map((key) => [key, key])
  )
);
vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSelector: (key: string) => mocks.selectors[key],
}));
vi.mock("context/SettingsContext/SettingsContextProvider", () => ({
  useSettings: () => mocks.settings,
}));
vi.mock("lib/chains", () => ({ useChainId: () => ({ networkId: -501 }) }));
vi.mock("lib/wallets/solanaWalletSession", () => ({ useSolanaWalletSession: () => mocks.wallet }));
vi.mock("domain/synthetics/markets/glv", () => ({
  isGlvInfo: (value: { isGlv?: boolean } | undefined) => value?.isGlv === true,
}));
vi.mock("swr", () => ({ useSWRConfig: () => ({ mutate: mocks.mutate }) }));
vi.mock("../../useGmsolWalletBalances", async (original) => ({
  ...(await original<object>()),
  useGmsolWalletBalances: () => mocks.balances,
}));
vi.mock("../../useSolanaTradingEnabled", () => ({
  useSolanaTradingEnabled: () => ({ isSolanaTradingEnabled: mocks.trading }),
}));
vi.mock("../GmsolPoolsContext", () => ({ useGmsolPools: () => mocks.pools }));
vi.mock("../useGmsolLiquidityQuote", () => ({ useGmsolLiquidityQuote: () => mocks.quote }));
vi.mock("../prepareLiquidityTransactions", () => ({
  prepareGmsolLiquidityTransactions: (...args: unknown[]) => mocks.prepare(...args),
}));
const EMPTY_OPERATION: LiquidityOperation = {
  stage: "idle",
  busy: false,
  submission: undefined,
  error: undefined,
  completedIntent: undefined,
};
let currentOperation = EMPTY_OPERATION;
vi.mock("../liquidityOperations", () => ({
  liquidityOperations: {
    subscribe: () => () => undefined,
    get: () => currentOperation,
    update: (_owner: string, next: Partial<LiquidityOperation>) => {
      currentOperation = { ...currentOperation, ...next };
    },
    restore: () => undefined,
    submit: (...args: unknown[]) => mocks.submit(...args),
  },
}));
let state: PoolLiquidityFormState;
function Consumer() {
  return (
    <GmsolLiquidityController>
      {(value) => {
        state = value;
        return null;
      }}
    </GmsolLiquidityController>
  );
}
const market = GMSOL_MARKETS[0];
beforeEach(() => {
  vi.resetAllMocks();
  currentOperation = EMPTY_OPERATION;
  mocks.trading = true;
  Object.assign(mocks.pools, { isStale: false, glvAccounts: undefined });
  const token = (address: string, symbol: string) => ({
    address,
    symbol,
    decimals: 9,
    prices: { minPrice: 10n ** 30n, maxPrice: 10n ** 30n },
    walletBalance: 100n * 10n ** 9n,
  });
  mocks.wallet = { address: "owner", walletId: "Phantom", signTransaction: vi.fn() };
  setAbFlagEnabled("solanaNetwork", true);
  setIsSolanaNetworkSelected(true);
  solanaActiveSession.publishWallet(mocks.wallet);
  mocks.balances = {
    data: { [market.longTokenAddress]: 100n * 10n ** 9n, [market.shortTokenAddress]: 100n * 10n ** 9n },
  };
  mocks.quote = {
    quote: {
      kind: "deposit",
      params: { min_receive_amount: 1n },
      outputAmount: 1n,
      longTokenFee: 0n,
      shortTokenFee: 0n,
    },
    error: undefined,
  };
  mocks.selectors = {
    selectTokensData: {
      [market.longTokenAddress]: token(market.longTokenAddress, "LONG"),
      [market.shortTokenAddress]: token(market.shortTokenAddress, "SHORT"),
    },
    selectGlvAndMarketsInfoData: { [market.marketTokenAddress]: { marketTokenAddress: market.marketTokenAddress } },
    selectDepositMarketTokensData: { [market.marketTokenAddress]: token(market.marketTokenAddress, "GM") },
    selectPoolsDetailsWithdrawalMarketTokensData: {
      [market.marketTokenAddress]: token(market.marketTokenAddress, "GM"),
    },
    selectPoolsDetailsGlvOrMarketAddress: market.marketTokenAddress,
    selectPoolsDetailsFirstTokenAddress: market.shortTokenAddress,
    selectPoolsDetailsFirstTokenInputValue: "1",
    selectPoolsDetailsSecondTokenInputValue: "",
    selectPoolsDetailsMarketOrGlvTokenInputValue: "",
    selectPoolsDetailsOperation: Operation.Deposit,
    selectPoolsDetailsMode: Mode.Single,
  };
  for (const key of [
    "selectPoolsDetailsSetFirstTokenAddress",
    "selectPoolsDetailsSetFirstTokenInputValue",
    "selectPoolsDetailsSetSecondTokenInputValue",
    "selectPoolsDetailsSetMarketOrGlvTokenInputValue",
    "selectPoolsDetailsSetMode",
    "selectPoolsDetailsSetSelectedMarketAddressForGlv",
  ])
    if (mocks.selectors[key] === undefined) mocks.selectors[key] = vi.fn();
});
afterEach(() => {
  cleanup();
  solanaActiveSession.publishWallet(undefined);
});

it("requires explicit confirmation after preview preparation and never signs during review TRD-116", async () => {
  mocks.prepare.mockResolvedValue({ owner: "owner", quote: mocks.quote.quote, funding: { networkFee: 1n } });
  render(<Consumer />);
  expect(state.canReview).toBe(true);
  act(() => state.onConfirm());
  expect(mocks.submit).not.toHaveBeenCalled();
  act(() => state.onReview());
  await waitFor(() => expect(state.stage).toBe("review"));
  expect(state.funding).toBeDefined();
  expect(mocks.wallet.signTransaction).not.toHaveBeenCalled();
  expect(mocks.submit).not.toHaveBeenCalled();
  act(() => state.onConfirm());
  expect(mocks.submit).toHaveBeenCalledTimes(1);
  expect(mocks.submit.mock.calls[0][0]).toMatchObject({ quote: mocks.quote.quote });
});

it("does not submit when a funding failure is corrected and preview is retried TRD-116", async () => {
  mocks.prepare.mockRejectedValueOnce(new GmsolInsufficientSolError());
  mocks.prepare.mockResolvedValueOnce({ owner: "owner", quote: mocks.quote.quote, funding: { networkFee: 1n } });
  const view = render(<Consumer />);
  act(() => state.onReview());
  await waitFor(() => expect(state.busy).toBe(false));
  expect(state.error).toBe("Insufficient SOL for liquidity execution fees and account rent");
  expect(state.funding).toBeUndefined();
  act(() => state.onConfirm());
  expect(mocks.submit).not.toHaveBeenCalled();
  mocks.selectors.selectPoolsDetailsFirstTokenInputValue = "0.001";
  view.rerender(<Consumer />);
  act(() => state.onReview());
  await waitFor(() => expect(state.stage).toBe("review"));
  expect(mocks.wallet.signTransaction).not.toHaveBeenCalled();
  expect(mocks.submit).not.toHaveBeenCalled();
});

it.each(["amount", "connector"])("refuses confirmation after the reviewed %s changes TRD-116", async (change) => {
  mocks.prepare.mockResolvedValue({ owner: "owner", quote: mocks.quote.quote, funding: { networkFee: 1n } });
  const view = render(<Consumer />);
  act(() => state.onReview());
  await waitFor(() => expect(state.stage).toBe("review"));
  act(() => {
    if (change === "amount") mocks.selectors.selectPoolsDetailsFirstTokenInputValue = "2";
    else {
      mocks.wallet = { ...mocks.wallet, walletId: "Solflare" };
      solanaActiveSession.publishWallet(mocks.wallet);
    }
    view.rerender(<Consumer />);
  });
  expect(state.funding).toBeUndefined();
  expect(state.stage).toBe("idle");
  act(() => state.onConfirm());
  expect(mocks.submit).not.toHaveBeenCalled();
});

it("does not carry a previous wallet rejection into a successfully prepared review TRD-116", async () => {
  currentOperation = { ...EMPTY_OPERATION, stage: "failed", error: "Transaction cancelled in wallet." };
  mocks.prepare.mockResolvedValue({ owner: "owner", quote: mocks.quote.quote, funding: { networkFee: 1n } });
  render(<Consumer />);
  expect(state.error).toBe("Transaction cancelled in wallet.");
  act(() => state.onReview());
  await waitFor(() => expect(state.stage).toBe("review"));
  expect(state.error).toBeUndefined();
  expect(state.funding).toBeDefined();
  expect(mocks.submit).not.toHaveBeenCalled();
  expect(mocks.wallet.signTransaction).not.toHaveBeenCalled();
});

it("clears a completed input once and allows the same amount for a new review TRD-116", async () => {
  mocks.prepare.mockResolvedValue({ owner: "owner", quote: mocks.quote.quote, funding: { networkFee: 1n } });
  const setFirstValue = vi.fn((value: string) => {
    mocks.selectors.selectPoolsDetailsFirstTokenInputValue = value;
  });
  mocks.selectors.selectPoolsDetailsSetFirstTokenInputValue = setFirstValue;
  const view = render(<Consumer />);
  mocks.selectors.selectPoolsDetailsFirstTokenInputValue = "1";
  view.rerender(<Consumer />);
  act(() => state.onReview());
  await waitFor(() => expect(state.stage).toBe("review"));
  act(() => state.onConfirm());
  const completedIntent = mocks.submit.mock.calls[0][1] as string;
  setFirstValue.mockClear();
  currentOperation = { ...EMPTY_OPERATION, stage: "completed", completedIntent };
  view.rerender(<Consumer />);
  expect(mocks.selectors.selectPoolsDetailsFirstTokenInputValue).toBe("");
  expect(setFirstValue).toHaveBeenCalledTimes(1);
  view.rerender(<Consumer />);
  expect(state.fields[0].value).toBe("");

  mocks.selectors.selectPoolsDetailsFirstTokenInputValue = "1";
  view.rerender(<Consumer />);
  expect(mocks.selectors.selectPoolsDetailsFirstTokenInputValue).toBe("1");
  expect(state.fields[0].value).toBe("1");
  expect(setFirstValue).toHaveBeenCalledTimes(1);
  act(() => state.onReview());
  await waitFor(() => expect(state.stage).toBe("review"));
  expect(state.fields[0].value).toBe("1");
  expect(mocks.submit).toHaveBeenCalledTimes(1);
});

it("keeps terminal results on their GM or GLV pool while preserving wallet-wide pending recovery TRD-116", () => {
  const view = render(<Consumer />);
  const identity = {
    owner: "owner",
    request: "request",
    market: market.marketTokenAddress,
    kind: "withdrawal" as const,
  };
  for (const stage of ["completed", "cancelled"] as const) {
    currentOperation = {
      ...EMPTY_OPERATION,
      stage,
      terminalIdentity: identity,
      terminalSignature: "signature",
      creationSignature: "creation",
      error: stage === "cancelled" ? "Request cancelled" : undefined,
    };
    view.rerender(<Consumer />);
    expect(state.stage).toBe(stage);
    expect(state.signature).toBe("signature");
    expect(state.creationSignature).toBe("creation");

    currentOperation = {
      ...currentOperation,
      terminalIdentity: { ...identity, kind: "glvWithdrawal", glv: "other-glv" },
    };
    view.rerender(<Consumer />);
    expect(state.stage).toBe("idle");
    expect(state.signature).toBeUndefined();
    expect(state.creationSignature).toBeUndefined();
    expect(state.error).toBeUndefined();
    mocks.selectors.selectPoolsDetailsGlvOrMarketAddress = "other-glv";
    view.rerender(<Consumer />);
    expect(state.stage).toBe(stage);
    expect(state.signature).toBe("signature");
    expect(state.creationSignature).toBe("creation");
    mocks.selectors.selectPoolsDetailsGlvOrMarketAddress = market.marketTokenAddress;
  }
  currentOperation = {
    ...currentOperation,
    stage: "executionPending",
    busy: false,
    error: undefined,
    submission: {
      identity: currentOperation.terminalIdentity,
      owner: "owner",
      request: "request",
      kind: "request",
      signature: "pending-signature",
      confirmedSignatures: [],
      wrappedLamports: "0",
    },
  };
  view.rerender(<Consumer />);
  expect(state.stage).toBe("executionPending");
  expect(state.signature).toBe("pending-signature");
  expect(state.creationSignature).toBeUndefined();
  expect(state.onCheckStatus).toBeDefined();
  expect(state.canReview).toBe(false);
});

it("invalidates a reviewed shift when its target changes and keeps only compatible enabled GM targets", async () => {
  const targets = GMSOL_MARKETS.filter(
    (entry) =>
      entry.marketTokenAddress !== market.marketTokenAddress &&
      entry.longTokenAddress === market.longTokenAddress &&
      entry.shortTokenAddress === market.shortTokenAddress
  );
  expect(targets.length).toBeGreaterThan(1);
  const sourceToken = (mocks.selectors.selectPoolsDetailsWithdrawalMarketTokensData as Record<string, unknown>)[
    market.marketTokenAddress
  ];
  mocks.selectors.selectGlvAndMarketsInfoData = Object.fromEntries(
    GMSOL_MARKETS.map((entry) => [
      entry.marketTokenAddress,
      { name: entry.marketTokenAddress, isDisabled: entry === targets[1] },
    ])
  );
  mocks.selectors.selectDepositMarketTokensData = Object.fromEntries(
    GMSOL_MARKETS.map((entry) => [
      entry.marketTokenAddress,
      { ...(sourceToken as object), address: entry.marketTokenAddress },
    ])
  );
  mocks.selectors.selectPoolsDetailsOperation = Operation.Shift;
  mocks.selectors.selectPoolsDetailsMarketOrGlvTokenInputValue = "1";
  mocks.quote.quote = {
    kind: "shift",
    params: {
      from_market_token: market.marketTokenAddress,
      to_market_token: targets[0].marketTokenAddress,
      min_to_market_token_amount: 990n,
    },
    outputAmount: 1000n,
    longTokenFee: 0n,
    shortTokenFee: 0n,
  };
  mocks.prepare.mockResolvedValue({ owner: "owner", quote: mocks.quote.quote, funding: { networkFee: 1n } });
  const view = render(<Consumer />);
  expect(state.markets.map((entry) => entry.address)).toEqual(
    targets.filter((entry) => entry !== targets[1]).map((entry) => entry.marketTokenAddress)
  );
  expect(state.fields[0].token.walletBalance).toBe(100n * 10n ** 9n);
  expect(state.outputs[0].token.address).toBe(targets[0].marketTokenAddress);
  act(() => state.onReview());
  await waitFor(() => expect(state.stage).toBe("review"));
  act(() => state.onMarketChange(targets[2].marketTokenAddress));
  expect(state.stage).toBe("idle");
  act(() => state.onConfirm());
  expect(mocks.submit).not.toHaveBeenCalled();
  mocks.selectors.selectPoolsDetailsMarketOrGlvTokenInputValue = "100.000000001";
  view.rerender(<Consumer />);
  expect(state.canReview).toBe(false);
  expect(state.error).toBe("Insufficient token balance");
});

it("requires collateral balances only for deposits while retaining LP withdrawal and shift guards TRD-116", () => {
  const view = render(<Consumer />);
  expect(state.canReview).toBe(true);
  mocks.balances = { error: new Error("RPC offline") };
  view.rerender(<Consumer />);
  expect(state.canReview).toBe(false);
  expect(state.error).toBe("Wallet balance is unavailable");
  mocks.selectors.selectPoolsDetailsOperation = Operation.Withdrawal;
  mocks.selectors.selectPoolsDetailsMarketOrGlvTokenInputValue = "1";
  mocks.quote.quote = {
    kind: "withdrawal",
    params: { min_long_receive_amount: 1n },
    longOutputAmount: 1n,
    shortOutputAmount: 0n,
    longTokenFee: 0n,
    shortTokenFee: 0n,
  };
  view.rerender(<Consumer />);
  expect(state.canReview).toBe(true);
  expect(state.error).toBeUndefined();
  mocks.selectors.selectPoolsDetailsMarketOrGlvTokenInputValue = "101";
  view.rerender(<Consumer />);
  expect(state.canReview).toBe(false);
  expect(state.error).toBe("Insufficient token balance");
});

it("revokes existing review and deposit eligibility when the pool becomes disabled TRD-116", async () => {
  mocks.prepare.mockResolvedValue({ owner: "owner", quote: mocks.quote.quote, funding: { networkFee: 1n } });
  const view = render(<Consumer />);
  act(() => state.onReview());
  await waitFor(() => expect(state.stage).toBe("review"));
  mocks.selectors.selectGlvAndMarketsInfoData = {
    [market.marketTokenAddress]: { marketTokenAddress: market.marketTokenAddress, isDisabled: true },
  };
  view.rerender(<Consumer />);
  expect(state.canReview).toBe(false);
  expect(state.error).toBe("Deposits are disabled for this pool.");
  act(() => state.onConfirm());
  expect(mocks.submit).not.toHaveBeenCalled();
});
it("keeps a GM-funded GLV deposit available when only unrelated collateral balances fail", async () => {
  const glvAddress = "7r3XADNMW12k8QiLPaFjW1giYMJNZzUjmDA5HiK7hAPu";
  const gm = (
    mocks.selectors.selectDepositMarketTokensData as Record<
      string,
      { address: string; symbol: string; walletBalance: bigint | undefined }
    >
  )[market.marketTokenAddress];
  mocks.selectors.selectGlvAndMarketsInfoData = {
    [glvAddress]: { isGlv: true, glvTokenAddress: glvAddress },
    [market.marketTokenAddress]: { marketTokenAddress: market.marketTokenAddress },
  };
  mocks.selectors.selectPoolsDetailsGlvOrMarketAddress = glvAddress;
  mocks.selectors.selectPoolsDetailsFirstTokenAddress = market.marketTokenAddress;
  mocks.selectors.selectPoolsDetailsSelectedMarketAddressForGlv = market.marketTokenAddress;
  mocks.selectors.selectDepositMarketTokensData = {
    [market.marketTokenAddress]: gm,
    [glvAddress]: { ...gm, address: glvAddress, symbol: "GLV" },
  };
  Object.assign(mocks.pools, {
    glvAccounts: [{ address: glvAddress, markets: [{ address: market.marketTokenAddress, isDepositAllowed: true }] }],
    isStale: false,
  });
  mocks.quote.quote = {
    kind: "glvDeposit",
    params: {
      market_token: market.marketTokenAddress,
      glv_token: glvAddress,
      market_token_amount: 1000000000n,
      long_pay_amount: 0n,
      short_pay_amount: 0n,
      min_receive_amount: 990000000n,
    },
    outputAmount: 1000000000n,
    longTokenFee: 0n,
    shortTokenFee: 0n,
  };
  mocks.prepare.mockResolvedValue({ owner: "owner", quote: mocks.quote.quote, funding: { networkFee: 1n } });
  const view = render(<Consumer />);
  expect(state.fields[0].token.address).toBe(market.marketTokenAddress);
  expect(state.fields[0].token.walletBalance).toBe(100000000000n);
  expect(state.canReview).toBe(true);
  mocks.balances = { error: new Error("Unrelated collateral balance source offline") };
  view.rerender(<Consumer />);
  expect(state.fields[0].token.address).toBe(market.marketTokenAddress);
  expect(state.fields[0].token.walletBalance).toBe(100000000000n);
  expect.soft(state.error).toBeUndefined();
  expect.soft(state.canReview).toBe(true);
  await act(async () => state.onReview());
  expect(state.stage).toBe("review");
  expect(mocks.prepare).toHaveBeenCalledOnce();
  act(() => state.onCloseReview());
  mocks.prepare.mockClear();
  mocks.selectors.selectPoolsDetailsFirstTokenInputValue = "101";
  view.rerender(<Consumer />);
  expect(state.canReview).toBe(false);
  expect(state.error).toBe("Insufficient token balance");
  mocks.selectors.selectPoolsDetailsFirstTokenInputValue = "1";
  mocks.balances = {};
  view.rerender(<Consumer />);
  expect(state.error).toBeUndefined();
  expect(state.canReview).toBe(true);
  act(() => state.onReview());
  await waitFor(() => expect(state.stage).toBe("review"));
  expect(mocks.prepare).toHaveBeenCalledOnce();
  gm.walletBalance = undefined;
  view.rerender(<Consumer />);
  expect(state.error).toBe("Wallet balance is unavailable");
  expect(state.canReview).toBe(false);
  act(() => state.onConfirm());
  expect(mocks.submit).not.toHaveBeenCalled();
  gm.walletBalance = 0n;
  view.rerender(<Consumer />);
  expect(state.error).toBe("Insufficient token balance");
  expect(state.canReview).toBe(false);
});

it("revokes review when trading becomes unavailable and recovers without changing intent TRD-116", async () => {
  mocks.prepare.mockResolvedValue({ owner: "owner", quote: mocks.quote.quote, funding: { networkFee: 1n } });
  const view = render(<Consumer />);
  act(() => state.onReview());
  await waitFor(() => expect(state.stage).toBe("review"));
  mocks.trading = false;
  view.rerender(<Consumer />);
  expect.soft(state.canReview).toBe(false);
  expect.soft(state.error).toBe("Solana trading is unavailable");
  act(() => state.onConfirm());
  expect.soft(mocks.submit).not.toHaveBeenCalled();
  act(() => state.onCloseReview());
  mocks.prepare.mockClear();
  act(() => state.onReview());
  await waitFor(() => expect(state.busy).toBe(false));
  expect.soft(mocks.prepare).not.toHaveBeenCalled();
  mocks.trading = true;
  view.rerender(<Consumer />);
  expect(state.canReview).toBe(true);
  expect(state.error).toBeUndefined();
});

it("scopes unsigned failures to their originating intent without clearing pending TRD-116", async () => {
  mocks.prepare.mockResolvedValue({ owner: "owner", quote: mocks.quote.quote, funding: { networkFee: 1n } });
  const view = render(<Consumer />);
  act(() => state.onReview());
  await waitFor(() => expect(state.stage).toBe("review"));
  act(() => state.onConfirm());
  const intent = mocks.submit.mock.calls[0][1];
  act(() => state.onCloseReview());
  currentOperation = {
    ...EMPTY_OPERATION,
    stage: "failed",
    error: "Transaction cancelled in wallet.",
    failedIntent: intent,
  };
  view.rerender(<Consumer />);
  expect(state.error).toBe("Transaction cancelled in wallet.");
  mocks.selectors.selectPoolsDetailsFirstTokenInputValue = "2";
  view.rerender(<Consumer />);
  expect.soft(state.error).toBeUndefined();
  expect.soft(state.stage).toBe("idle");
  mocks.selectors.selectPoolsDetailsFirstTokenInputValue = "1";
  view.rerender(<Consumer />);
  expect(state.error).toBe("Transaction cancelled in wallet.");
  mocks.selectors.selectPoolsDetailsGlvOrMarketAddress = "another-pool";
  view.rerender(<Consumer />);
  expect(state.error).toBeUndefined();
  currentOperation = {
    ...currentOperation,
    failedIntent: undefined,
    terminalIdentity: { kind: "deposit", owner: "owner", market: market.marketTokenAddress, request: "failed-request" },
  };
  view.rerender(<Consumer />);
  expect(state.error).toBeUndefined();
  currentOperation = {
    ...currentOperation,
    terminalIdentity: undefined,
    error: "Storage unavailable",
  };
  view.rerender(<Consumer />);
  expect(state.error).toBe("Storage unavailable");
  currentOperation = { ...currentOperation, stage: "confirming", submission: { signature: "pending" } as never };
  view.rerender(<Consumer />);
  expect(state.error).toBe("Storage unavailable");
  expect(state.stage).toBe("confirming");
  expect(state.canReview).toBe(false);
});

it("isolates LP holdings failures from collateral deposits without weakening payment or valuation guards TRD-116", async () => {
  mocks.prepare.mockResolvedValue({ owner: "owner", quote: mocks.quote.quote, funding: { networkFee: 1n } });
  const view = render(<Consumer />);
  act(() => state.onReview());
  await waitFor(() => expect(state.stage).toBe("review"));
  const output = state.outputs[0].amount;
  const gm = (mocks.selectors.selectDepositMarketTokensData as Record<string, { walletBalance: bigint | undefined }>)[
    market.marketTokenAddress
  ];
  gm.walletBalance = undefined;
  Object.assign(mocks.pools, { isStale: true, balancesError: new Error("Staking discovery unavailable") });
  view.rerender(<Consumer />);
  expect.soft(state.fields[0].token.walletBalance).toBe(100n * 10n ** 9n);
  expect.soft(state.outputs[0].amount).toBe(output);
  expect.soft(state.error).toBeUndefined();
  expect.soft(state.canReview).toBe(true);
  act(() => state.onConfirm());
  expect.soft(mocks.submit).toHaveBeenCalledOnce();
  const isCurrent = mocks.submit.mock.calls[0]?.[2] as (() => boolean) | undefined;
  for (const failure of ["payment", "valuation", "quote"] as const) {
    const payment = mocks.balances;
    if (failure === "payment") mocks.balances = { error: new Error("Payment source unavailable") };
    if (failure === "valuation") Object.assign(mocks.pools, { marketError: new Error("Pool data unavailable") });
    if (failure === "quote") mocks.quote.error = new Error("Virtual inventories unavailable");
    view.rerender(<Consumer />);
    expect(state.canReview).toBe(false);
    expect(state.error).toBeDefined();
    expect.soft(isCurrent?.()).toBe(false);
    act(() => state.onReview());
    await waitFor(() => expect(state.busy).toBe(false));
    expect(mocks.prepare).toHaveBeenCalledOnce();
    mocks.balances = payment;
    Object.assign(mocks.pools, { marketError: undefined });
    mocks.quote.error = undefined;
    view.rerender(<Consumer />);
    expect.soft(state.canReview).toBe(true);
    expect(state.error).toBeUndefined();
  }
  Object.assign(mocks.pools, { isStale: false, balancesError: undefined });
  view.rerender(<Consumer />);
  expect(state.canReview).toBe(true);
  mocks.selectors.selectPoolsDetailsOperation = Operation.Withdrawal;
  mocks.selectors.selectPoolsDetailsMarketOrGlvTokenInputValue = "1";
  mocks.selectors.selectPoolsDetailsWithdrawalMarketTokensData = {
    [market.marketTokenAddress]: { ...gm, address: market.marketTokenAddress, decimals: 9 },
  };
  mocks.quote.quote = {
    kind: "withdrawal",
    params: { min_long_receive_amount: 1n },
    longOutputAmount: 1n,
    shortOutputAmount: 0n,
    longTokenFee: 0n,
    shortTokenFee: 0n,
  };
  view.rerender(<Consumer />);
  expect(state.canReview).toBe(false);
  expect(state.error).toBe("Wallet balance is unavailable");
});
