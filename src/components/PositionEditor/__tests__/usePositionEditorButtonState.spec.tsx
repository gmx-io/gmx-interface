import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { zeroAddress, zeroHash } from "viem";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM, SOLANA_NETWORK_ID, type NetworkId } from "config/chains";
import { StateCtx } from "context/SyntheticsStateContext/utils";
import type { ExpressTxnParams } from "domain/synthetics/express";
import type { OrderBatch } from "domain/synthetics/orders/orderBatch";
import type { OrderTxnSender } from "domain/synthetics/orders/orderTxnSender";
import { Operation } from "domain/synthetics/trade/usePositionEditorState";
import { MOCK_GAS_LIMITS, MOCK_GAS_PRICE } from "domain/testUtils/mockChainData";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { createMockPositionInfo } from "domain/testUtils/mockPositionInfo";
import { createMockSubaccount } from "domain/testUtils/mockSubaccount";
import { createMockSyntheticsState, MOCK_ACCOUNT } from "domain/testUtils/mockSyntheticsState";
import { ETH_TOKEN, NATIVE_ETH_TOKEN, USDC_TOKEN } from "domain/testUtils/mockTokens";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";
import { buildTpSlPositionInfo } from "domain/tpsl/sidecar";
import type { WalletCallsBatch } from "lib/transactions/sendWalletCalls";
import { getTokenBySymbol } from "sdk/configs/tokens";
import { getRawRelayerParams } from "sdk/utils/express";
import type { MarketInfo } from "sdk/utils/markets/types";
import { OrderType } from "sdk/utils/orders/types";
import { getBatchExternalCalls } from "sdk/utils/orderTransactions";
import { getPositionKey } from "sdk/utils/positions";
import type { SignedTokenPermit, TokenData, TokensData } from "sdk/utils/tokens/types";

import { PositionEditor } from "../PositionEditor";
import { usePositionEditorButtonState } from "../usePositionEditorButtonState";

vi.mock("domain/synthetics/paxosTransit/useIsSwapTabPaxosOffered", () => ({
  useIsSwapTabPaxosOffered: () => ({ isOffered: false }),
}));
vi.mock("components/TradeBox/ExpressTradingWarningCard", () => ({ ExpressTradingWarningCard: () => null }));
vi.mock("../PositionEditorAdvancedRows", () => ({ PositionEditorAdvancedRows: () => null }));

const io = vi.hoisted(() => ({
  network: undefined as NetworkId | undefined,
  express: undefined as ExpressTxnParams | undefined,
  ready: true,
  walletOwner: undefined as string | undefined,
  quote: undefined as Promise<ExpressTxnParams | undefined> | undefined,
  disableValidation: false,
  sendable: true,
  pending: undefined as OrderTxnSender["pendingSubmission"],
  approve: vi.fn(),
  approvals: [] as string[],
  batch: undefined as WalletCallsBatch | undefined,
  connect: vi.fn(),
  init: vi.fn(() => ({ metricId: "position:1", requestId: "1" })),
  submitted: vi.fn(),
  invalid: vi.fn(),
  error: vi.fn(),
  report: vi.fn(),
  callback: vi.fn(),
  send: vi.fn<OrderTxnSender["sendOrderTxn"]>(),
  isGmxAccountPaused: false,
  isPnlInLeverage: false,
}));
vi.mock("lib/chains", async (original) => ({
  ...(await original<object>()),
  useChainId: () => ({ chainId: ARBITRUM, networkId: io.network ?? ARBITRUM }),
}));
vi.mock("domain/synthetics/orders/useOrderTxnSender", async (original) => ({
  ...(await original<object>()),
  useOrderTxnSender: () => ({
    isWalletReady: io.ready,
    blockingError: {},
    pendingSubmission: io.pending,
    isWalletOwner: (account: string | undefined) => {
      if (!io.ready || !account) return false;
      const activeOwner = io.walletOwner ?? (io.network === SOLANA_NETWORK_ID ? owner : MOCK_ACCOUNT);
      return io.network === SOLANA_NETWORK_ID
        ? activeOwner === account
        : activeOwner.toLowerCase() === account.toLowerCase();
    },
    getOrderBatchError: () => ({}),
    getNativeFeeReserve: () => ({ amount: 30_892_280n, isUnavailable: false }),
    getIsOrderBatchSendable: (batch: OrderBatch | undefined) => Boolean(batch && io.sendable),
    makeOrderTxnCallback: io.callback,
    sendOrderTxn: io.send,
  }),
}));
vi.mock("context/ConnectModalContext/ConnectModalContext", () => ({
  useConnectModal: () => ({ openConnectModal: io.connect }),
}));
vi.mock("context/SettingsContext/SettingsContextProvider", () => ({
  useSettings: () => ({ isPnlInLeverage: io.isPnlInLeverage, shouldDisableValidationForTesting: io.disableValidation }),
}));
vi.mock("context/TokenPermitsContext/TokenPermitsContextProvider", () => ({
  useTokenPermitsContext: () => ({ isClassicEnabled: true, classicTokenPermits: permits }),
}));
vi.mock("domain/synthetics/express/useRelayerFeeHandler", () => ({
  useExpressOrdersParams: () => ({
    expressParams: io.express,
    expressParamsPromise: io.quote ?? Promise.resolve(io.express),
  }),
}));
vi.mock("domain/tokens/useTokenApproval", () => ({
  useTokenApproval: ({ skip }: { skip: boolean }) => ({
    tokensToApprove: skip ? [] : io.approvals,
    isAllowanceLoaded: true,
    isApproving: false,
    handleApprove: io.approve,
    approvalBatch: skip ? undefined : io.batch,
  }),
}));
vi.mock("lib/chains/getMultipleWalletExtensionsChainError", () => ({
  useMultipleWalletExtensionsChainError: () => ({}),
}));
vi.mock("lib/useHasOutdatedUi", () => ({ useHasOutdatedUi: () => false }));
vi.mock("lib/helperToast", () => ({ helperToast: { error: io.error } }));
vi.mock("lib/metrics/utils", async (original) => ({
  ...(await original<object>()),
  initEditCollateralMetricData: io.init,
  sendOrderSubmittedMetric: io.submitted,
  sendTxnValidationErrorMetric: io.invalid,
}));
vi.mock("lib/metrics/reportHandledRejection", () => ({ reportHandledRejection: () => io.report }));
vi.mock("lib/userAnalytics", () => ({ userAnalytics: { pushEvent: vi.fn() } }));

const permits: SignedTokenPermit[] = [
  {
    owner: MOCK_ACCOUNT,
    spender: zeroAddress,
    token: USDC_TOKEN.address,
    deadline: 0n,
    value: 1n,
    v: 27,
    r: zeroHash,
    s: zeroHash,
    onchainParams: { name: "USD Coin", version: "2", nonce: 0n },
  },
];
const evmPosition = createMockPositionInfo({ account: MOCK_ACCOUNT });
const evmTokens = {
  [USDC_TOKEN.address]: USDC_TOKEN,
  [ETH_TOKEN.address]: ETH_TOKEN,
  [NATIVE_ETH_TOKEN.address]: NATIVE_ETH_TOKEN,
};
const owner = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

// This shared-form spec cannot statically import the Solana token registry.
async function loadSolanaFixture() {
  const [{ GMSOL_MARKETS }, { getGmsolNativeToken, getGmsolTokenBySymbol, getGmsolWrappedToken }] = await Promise.all([
    import("config/gmsol/markets"),
    import("config/gmsol/tokenLookup"),
  ]);
  const usd = 10n ** 30n;
  const solPrice = { minPrice: 200n * usd, maxPrice: 200n * usd };
  const index = { ...getGmsolTokenBySymbol("SOL")!, prices: solPrice };
  const wrapped = { ...getGmsolWrappedToken(), prices: solPrice, walletBalance: 10n ** 9n };
  const native = { ...getGmsolNativeToken(), prices: solPrice, walletBalance: 10n ** 9n };
  const short = { ...getGmsolTokenBySymbol("USDC")!, prices: { minPrice: usd, maxPrice: usd } };
  const market = GMSOL_MARKETS.find(
    (item) =>
      item.indexTokenAddress === index.address &&
      item.longTokenAddress === wrapped.address &&
      item.shortTokenAddress === short.address
  )!;
  const solMarket = createMockMarketInfo(index, {
    ...market,
    tradeMath: "gmsol",
    longToken: wrapped,
    shortToken: short,
  });
  const position = buildTpSlPositionInfo({
    positionKey: getPositionKey(owner, market.marketTokenAddress, wrapped.address, true),
    marketInfo: solMarket,
    collateralToken: wrapped,
    isIncrease: true,
    sizeDeltaUsd: 200n * usd,
    sizeDeltaInTokens: 10n ** 9n,
    collateralDeltaAmount: 500_000_000n,
    collateralUsd: 100n * usd,
    remainingCollateralUsd: 100n * usd,
    remainingCollateralAmount: 500_000_000n,
    netValue: 100n * usd,
    markPrice: solPrice.minPrice,
    entryPrice: solPrice.minPrice,
    liquidationPrice: 105n * usd,
    leverage: 20_000n,
  })!;
  const tokens = {
    [wrapped.address]: wrapped,
    [native.address]: native,
    [short.address]: short,
    [index.address]: index,
  };
  return { position, tokens, wrapped, native, otherOwner: GMSOL_MARKETS[0].marketTokenAddress };
}
let solana: Awaited<ReturnType<typeof loadSolanaFixture>>;
beforeAll(async () => {
  solana = await loadSolanaFixture();
});

function mount(
  operation: Operation,
  useNative = false,
  viewedAccount?: string,
  showEditor = false,
  {
    evm = evmPosition,
    amount = "1",
    isAtPrice = false,
    tokensData = evmTokens as TokensData,
    swapMarket = undefined as MarketInfo | undefined,
    solanaPosition = solana.position,
    proDiscountFactor = 0n,
    isGasPriceLoaded = true,
    isGmxAccount = io.isGmxAccountPaused,
  } = {}
) {
  const isGmsol = io.network === SOLANA_NETWORK_ID;
  const position = isGmsol ? solanaPosition : evm;
  const state = createMockSyntheticsState({
    marketInfo: position.marketInfo,
    positionsInfoData: { [position.key]: position },
    account: viewedAccount ?? position.account,
    tokensData: isGmsol ? solana.tokens : tokensData,
    proDiscountFactor,
  });
  state.tokenPermitsState = { ...state.tokenPermitsState, tokenPermits: [] };
  if (swapMarket) state.globals.marketsInfo.marketsInfoData![swapMarket.marketTokenAddress] = swapMarket;
  if (io.isGmxAccountPaused) state.uiFlags = { isExpressAvailable: { enabled: false, createdAt: "", updatedAt: "" } };
  if (!isGmsol) {
    state.globals.gasLimits = MOCK_GAS_LIMITS;
    state.globals.gasPrice = isGasPriceLoaded ? MOCK_GAS_PRICE : undefined;
  }
  const close = vi.fn();
  const setAmount = vi.fn();
  state.positionEditor = {
    ...state.positionEditor,
    operation,
    depositMode: isAtPrice ? "atPrice" : "now",
    editingPositionKey: position.key,
    selectedCollateralAddressMap: useNative ? { [position.collateralTokenAddress]: zeroAddress } : {},
    isCollateralTokenFromGmxAccount: isGmxAccount,
    collateralInputValue: isGmsol ? "0.01" : amount,
    setEditingPositionKey: close,
    setCollateralInputValue: setAmount,
  };
  const view = renderHookProbe(
    () => usePositionEditorButtonState(operation, false),
    undefined,
    ({ children }: { children?: ReactNode }) => (
      <MemoryRouter>
        <I18nProvider i18n={i18n}>
          <StateCtx.Provider value={state}>
            {children}
            {showEditor && <PositionEditor />}
          </StateCtx.Provider>
        </I18nProvider>
      </MemoryRouter>
    )
  );
  return {
    ...view,
    close,
    setAmount,
    position,
    submit: () =>
      act(async () => {
        await view.result.current.onSubmit();
      }),
  };
}

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  vi.clearAllMocks();
  io.network = ARBITRUM;
  io.ready = true;
  io.sendable = true;
  io.pending = undefined;
  io.approvals = [];
  io.batch = undefined;
  io.express = undefined;
  io.walletOwner = undefined;
  io.quote = undefined;
  io.disableValidation = false;
  io.isGmxAccountPaused = false;
  io.isPnlInLeverage = false;
  io.callback.mockImplementation(() => ({
    network: io.network === SOLANA_NETWORK_ID ? "solana" : "evm",
    callback: vi.fn(),
  }));
  io.send.mockRejectedValue(new Error("Rejected by user"));
});
afterEach(cleanup);

const usd = 10n ** 30n;
const cent = usd / 100n;

// ANT/USD on Arbitrum: 20x opening max, 100x at liquidation, capped at 10x by the app; a $13,829 short losing $1,086
function createAntShort(collateralUsd: bigint, minCollateralFactor = usd / 20n, collateralToken = USDC_TOKEN) {
  const price = 14_915n * cent;
  const marketInfo = createMockMarketInfo(
    { ...ETH_TOKEN, symbol: "ANT", prices: { minPrice: price, maxPrice: price } },
    {
      marketTokenAddress: "0x22A6abF42686b8AD6813A509164Cf17969285Bb1",
      minCollateralFactor,
      minCollateralFactorForLiquidation: usd / 100n,
      maxPositionImpactFactorForLiquidations: 0n,
      positionFeeFactorForBalanceWasImproved: 6n * 10n ** 26n,
      positionFeeFactorForBalanceWasNotImproved: 6n * 10n ** 26n,
    }
  );
  const position = createMockPositionInfo({
    account: MOCK_ACCOUNT,
    marketInfo,
    isLong: false,
    sizeInUsd: 13_829n * usd,
    sizeInTokens: 100n * 10n ** 18n,
    collateralToken,
    collateralUsd,
  });
  return { ...position, pnl: -1_086n * usd };
}

describe("min deposit TRD-428", () => {
  const getWarning = (max: string) =>
    `Leverage stays above ${max}x after this deposit. You can't increase this position until it's lower.`;
  // 1% of the size plus the closing fee is $146.59, so $97.28 left is $49.31 short
  const liquidatable = createAntShort(118_328n * cent);

  it.each([true, false])("ANT/USD short follows the liquidation rule, pnl in leverage: %s", (isPnlInLeverage) => {
    io.isPnlInLeverage = isPnlInLeverage;
    // $297.28 left is 46.5x, $200 more is 27.8x, $394.17 more is exactly 20x
    const healthy = createAntShort(138_328n * cent);
    // 4.6% opens at 21.74x at most, $630.99 left is 21.92x
    const fractionalMax = createAntShort(171_599n * cent, (46n * usd) / 1000n);
    for (const [evm, amount, text, leverageWarning] of [
      [healthy, "200", "Deposit", getWarning("20")],
      [healthy, "394.16", "Deposit", getWarning("20")],
      [healthy, "394.17", "Deposit", undefined],
      [liquidatable, "49.30", "Min deposit: $\u200a49.31", undefined],
      [liquidatable, "49.31", "Deposit", getWarning("20")],
      [fractionalMax, "1", "Deposit", getWarning("21.7")],
    ] as const) {
      const { result, unmount } = mount(Operation.Deposit, false, undefined, false, { evm, amount });
      expect(result.current).toMatchObject({ text, disabled: text !== "Deposit", leverageWarning });
      unmount();
    }
    // half of the $8.30 closing fee off, and USDC at $0.999: the button still names the USDC amount to type
    const prices = { minPrice: (999n * usd) / 1000n, maxPrice: usd };
    const tokensData = { ...evmTokens, [USDC_TOKEN.address]: { ...USDC_TOKEN, prices } };
    const { result } = mount(Operation.Deposit, false, undefined, false, {
      evm: liquidatable,
      tokensData,
      proDiscountFactor: usd / 2n,
    });
    expect(result.current.text).toBe("Min deposit: $\u200a45.16");
  });

  it("warns when the deposit only pays the fees and the profit is the whole margin", () => {
    const position = createAntShort(100n * usd);
    const evm = {
      ...position,
      sizeInTokens: 80n * 10n ** 18n,
      pnl: 1_897n * usd,
      pendingBorrowingFeesUsd: 140n * usd,
      remainingCollateralAmount: -40_000_000n,
      remainingCollateralUsd: -40n * usd,
    };
    const { result } = mount(Operation.Deposit, false, undefined, false, { evm, amount: "40" });
    expect(result.current).toMatchObject({ text: "Deposit", leverageWarning: getWarning("20") });
  });

  const fillMinDeposit = (token: TokenData, balance: bigint, isGasPriceLoaded = true, isGmxAccount = false) => {
    const isNative = token.address === zeroAddress;
    const evm = isNative ? createAntShort(118_328n * cent, undefined, ETH_TOKEN) : liquidatable;
    const tokensData = {
      ...evmTokens,
      [token.address]: {
        ...token,
        ...(isGmxAccount ? { gmxAccountBalance: balance } : { balance, walletBalance: balance }),
      },
    };
    const options = { evm, tokensData, amount: "0.01", isGasPriceLoaded, isGmxAccount };
    const view = mount(Operation.Deposit, isNative, undefined, true, options);
    fireEvent.click(screen.getByText("Set min deposit"));
    view.unmount();
    return view.setAmount.mock.lastCall?.[0];
  };

  it.each([
    // $49.3074 * 1.01 + 0.1% of $13,829
    { name: "room for a price move on the whole size", balance: 10_000_000_000n, filled: "63.629474" },
    { name: "the whole balance when it has less room", balance: 55_000_000n, filled: "55" },
    { name: "a balance within the rounding of the shown minimum", balance: 49_308_000n, filled: "49.308" },
    { name: "the shown minimum when the balance is short", balance: 49_000_000n, filled: "49.31" },
  ])("fills $name", ({ balance, filled }) => {
    expect(fillMinDeposit(USDC_TOKEN, balance)).toBe(filled);
    expect(fillMinDeposit(USDC_TOKEN, balance, true, true)).toBe(filled);
  });

  it("fills the shown minimum in ETH when Max is below it but the wallet has it", () => {
    // $49.31 is 0.024655 ETH, and Max keeps 0.000749 for the fee
    for (const [balance, filled] of [
      [26_000n, "0.025251"],
      [25_403n, "0.024655"],
      [25_000n, "0.024655"],
    ] as const) {
      expect(fillMinDeposit(NATIVE_ETH_TOKEN, balance * 10n ** 12n)).toBe(filled);
    }
    // without a gas price the fee and Max are unknown
    expect(fillMinDeposit(NATIVE_ETH_TOKEN, 26_000n * 10n ** 12n, false)).toBe("0.024655");
    expect(fillMinDeposit(NATIVE_ETH_TOKEN, 10n ** 18n, false)).toBe("0.031814737");
  });

  it("covers the swap fee when USDC pays into a USDG position", () => {
    const usdg = { ...USDC_TOKEN, ...getTokenBySymbol(ARBITRUM, "USDG"), balance: 0n, walletBalance: 0n };
    const pool = { longToken: usdg, longTokenAddress: usdg.address, shortToken: usdg, shortTokenAddress: usdg.address };
    const marketInfo = createMockMarketInfo(ETH_TOKEN, {
      ...pool,
      marketTokenAddress: "0x6f095F58e9Eb2c583A1828202712c03962491d7e",
      maxPositionImpactFactorForLiquidations: 0n,
      positionFeeFactorForBalanceWasImproved: 0n,
      positionFeeFactorForBalanceWasNotImproved: 0n,
    });
    const swapMarket = createMockMarketInfo(ETH_TOKEN, {
      ...pool,
      longToken: USDC_TOKEN,
      longTokenAddress: USDC_TOKEN.address,
      longPoolAmount: 2_000_000_000_000n,
      marketTokenAddress: "0x408E8e83d4b8Ac4BDefFDF896B49268A5FE5Ef44",
      isSpotOnly: true,
      swapFeeFactorForBalanceWasImproved: usd / 100n,
      swapFeeFactorForBalanceWasNotImproved: usd / 100n,
      swapImpactFactorPositive: 0n,
      swapImpactFactorNegative: 0n,
    });
    // 0.5% of $2,000 is $10, so $4 is $6 short, and a 1% swap fee makes it 6 / 0.99
    const evm = createMockPositionInfo({
      account: MOCK_ACCOUNT,
      marketInfo,
      collateralToken: usdg,
      collateralUsd: 4n * usd,
    });
    const options = { evm, swapMarket, tokensData: { ...evmTokens, [usdg.address]: usdg } };
    for (const [amount, text] of [
      ["6.06", "Min deposit: $\u200a6.07"],
      ["6.07", "Deposit"],
    ]) {
      const { result, unmount } = mount(Operation.Deposit, false, undefined, false, { ...options, amount });
      expect(result.current.text).toBe(text);
      unmount();
    }
  });

  it("keeps the opening minimum for At price deposits and GMX (Solana)", () => {
    // $15 for $2,000 is between the 0.5% liquidation and the 1% opening minimum
    const evm = createMockPositionInfo({ account: MOCK_ACCOUNT, collateralUsd: 15n * usd });
    const now = mount(Operation.Deposit, false, undefined, false, { evm });
    expect(now.result.current.text).toBe("Deposit");
    now.unmount();
    const atPrice = mount(Operation.Deposit, false, undefined, false, { evm, isAtPrice: true });
    expect(atPrice.result.current.text).toBe("Min deposit: $\u200a5.00");
    atPrice.unmount();
    io.network = SOLANA_NETWORK_ID;
    const solanaPosition = {
      ...solana.position,
      sizeInUsd: 2_000n * usd,
      sizeInTokens: 10n ** 10n,
      collateralUsd: 15n * usd,
      remainingCollateralUsd: 15n * usd,
      collateralAmount: 75_000_000n,
      remainingCollateralAmount: 75_000_000n,
    };
    const { result } = mount(Operation.Deposit, false, undefined, false, { solanaPosition });
    expect(result.current.text).toBe("Min deposit: $\u200a5.00");
  });
});

describe("Edit collateral submission", () => {
  it.each([Operation.Deposit, Operation.Withdraw])(
    "uses the position target and keeps the editor on rejection: EVM %s",
    async (operation) => {
      if (operation === Operation.Deposit) {
        io.approvals = [USDC_TOKEN.address];
        io.batch = { calls: [{ to: zeroAddress, data: "0x" }], flow: "editCollateral", atomicStatus: "supported" };
      }
      const view = mount(operation);
      expect(view.result.current.disabled).toBe(false);
      await view.submit();
      expect(io.send).toHaveBeenCalledTimes(1);
      const [submission] = io.send.mock.calls[0];
      expect(submission.orderBatch.origin).toBe("editCollateral");
      expect(submission.orderBatch.target).toEqual({ positionKey: view.position.key, orderKey: undefined });
      expect(submission.orderBatch.evmTxnParams?.createOrderParams).toHaveLength(1);
      expect(submission.batchFlow).toBe(operation === Operation.Deposit ? "editCollateral" : undefined);
      expect(submission.walletCallsBatch).toBe(io.batch);
      expect(submission.tokenPermits).toBe(permits);
      expect(io.init).toHaveBeenCalledWith(
        expect.objectContaining({
          chainId: ARBITRUM,
          orderType: operation === Operation.Deposit ? OrderType.MarketIncrease : OrderType.MarketDecrease,
        })
      );
      expect(io.submitted).toHaveBeenCalledWith("position:1");
      expect(io.callback).toHaveBeenCalledWith(expect.objectContaining({ metricId: "position:1", requestId: "1" }));
      expect(io.approve).not.toHaveBeenCalled();
      expect(io.report).toHaveBeenCalledTimes(1);
      expect(view.close).not.toHaveBeenCalled();
    }
  );

  it("keeps a GMX Account collateral edit off while GMX Account trading is paused TRD-256", () => {
    io.isGmxAccountPaused = true;
    const view = mount(Operation.Deposit);
    expect(view.result.current.text).toBe("GMX Account trading paused");
    expect(view.result.current.disabled).toBe(true);
  });

  it("does not dismiss a one-click submission before the relay accepts it", async () => {
    const { address } = USDC_TOKEN;
    io.express = {
      chainId: ARBITRUM,
      isGmxAccount: false,
      subaccount: createMockSubaccount(),
      subaccountValidations: undefined,
      gasPaymentValidations: {
        isGasPaymentTokenBalanceLoaded: true,
        isOutGasTokenBalance: false,
        isValid: true,
        needGasPaymentTokenApproval: false,
      },
      gasPaymentParams: {
        gasPaymentToken: USDC_TOKEN,
        relayFeeToken: USDC_TOKEN,
        gasPaymentTokenAddress: address,
        relayerFeeTokenAddress: address,
        relayerFeeAmount: 1n,
        gasPaymentTokenAmount: 1n,
        totalRelayerFeeTokenAmount: 1n,
        gasPaymentTokenAsCollateralAmount: 0n,
      },
      gasLimit: 100_000n,
      l1GasLimit: 0n,
      gasPrice: 1n,
      executionFeeAmount: 0n,
      classicExecutionFeeAmount: 0n,
      executionGasLimit: 0n,
      estimationMethod: "estimateGas",
      relayParamsPayload: getRawRelayerParams({
        chainId: ARBITRUM,
        gasPaymentTokenAddress: address,
        relayerFeeTokenAddress: address,
        feeParams: { feeToken: address, feeAmount: 1n, feeSwapPath: [] },
        externalCalls: getBatchExternalCalls({ createOrderParams: [], updateOrderParams: [], cancelOrderParams: [] }),
        tokenPermits: [],
      }),
    };
    const response = Promise.withResolvers<never>();
    io.send.mockReturnValueOnce(response.promise);
    const view = mount(Operation.Deposit);
    await act(async () => {
      void view.result.current.onSubmit();
    });
    expect(io.send).toHaveBeenCalledWith(
      expect.objectContaining({ expressParams: io.express, callback: expect.objectContaining({ network: "evm" }) })
    );
    expect(io.init).toHaveBeenCalledWith(
      expect.objectContaining({ subaccount: io.express.subaccount, isExpress: true })
    );
    expect(view.close).not.toHaveBeenCalled();
    const refusal = new Error("Relay refused");
    await act(async () => {
      response.reject(refusal);
    });
    expect(io.report).toHaveBeenCalledWith(refusal);
    expect(view.close).not.toHaveBeenCalled();
  });

  it("a separate approval runs before a deposit metric or send", async () => {
    io.approvals = [USDC_TOKEN.address];
    const view = mount(Operation.Deposit);
    await view.submit();
    expect(io.approve).toHaveBeenCalledOnce();
    expect(io.init).not.toHaveBeenCalled();
    expect(io.send).not.toHaveBeenCalled();
    expect(view.close).not.toHaveBeenCalled();
  });

  it("reserves SOL for native deposits but leaves WSOL and Arbitrum USDC available", () => {
    for (const [network, useNative, half, max] of [
      [SOLANA_NETWORK_ID, true, "0.48455386", "0.96910772"],
      [SOLANA_NETWORK_ID, false, "0.5", "1"],
      [ARBITRUM, false, "5000", "10000"],
    ] as const) {
      io.network = network;
      const view = mount(Operation.Deposit, useNative, undefined, true);
      fireEvent.mouseDown(screen.getByText("50%"));
      expect(view.setAmount).toHaveBeenLastCalledWith(half);
      fireEvent.click(screen.getByText("Max", { exact: true }));
      expect(view.setAmount).toHaveBeenLastCalledWith(max);
      view.unmount();
    }
  });

  it.each([Operation.Deposit, Operation.Withdraw])(
    "preserves the native vs wrapped choice on %s without EVM approvals or an estimate",
    async (operation) => {
      io.network = SOLANA_NETWORK_ID;
      const { position, wrapped, native } = solana;
      for (const useNative of [false, true]) {
        const view = mount(operation, useNative);
        expect(view.result.current.disabled).toBe(false);
        await view.submit();
        const [submission] = io.send.mock.lastCall!;
        expect(submission.orderBatch).toMatchObject({
          origin: "editCollateral",
          target: { positionKey: position.key, orderKey: undefined },
          evmTxnParams: undefined,
        });
        expect(submission.orderBatch.createOrderParams).toEqual([
          expect.objectContaining({
            receiver: owner,
            collateralTokenAddress: wrapped.address,
            collateralDeltaAmount: 10_000_000n,
            [operation === Operation.Deposit ? "payTokenAddress" : "receiveTokenAddress"]: useNative
              ? native.address
              : wrapped.address,
          }),
        ]);
        expect(submission.walletCallsBatch).toBeUndefined();
        expect(submission.tokenPermits).toBeUndefined();
        expect(io.init).toHaveBeenCalledWith(expect.objectContaining({ chainId: SOLANA_NETWORK_ID }));
        expect(view.close).not.toHaveBeenCalled();
        view.unmount();
      }
      expect(io.send).toHaveBeenCalledTimes(2);
    }
  );

  it.each([ARBITRUM, SOLANA_NETWORK_ID] as const)(
    "a different active wallet cannot approve or submit a viewed account's position (%s)",
    async (network) => {
      io.network = network;
      io.disableValidation = true;
      if (network === ARBITRUM) io.approvals = [USDC_TOKEN.address];
      const view = mount(Operation.Deposit);
      expect(view.result.current.disabled).toBe(false);
      // The address in the dashboard and the rendered button remain A, but the live wallet switched to B.
      io.walletOwner = network === ARBITRUM ? zeroAddress : solana.otherOwner;
      await view.submit();
      expect(io.approve).not.toHaveBeenCalled();
      expect(io.init).not.toHaveBeenCalled();
      expect(io.send).not.toHaveBeenCalled();
      view.rerender();
      expect(view.result.current.disabled).toBe(true);
      expect(view.result.current.text).toBe("Connect the wallet that owns this position");
      io.walletOwner = view.position.account;
      io.approvals = [];
      view.rerender();
      await view.submit();
      expect(io.send).toHaveBeenCalledOnce();
      expect(io.send.mock.calls[0][0].orderBatch.createOrderParams[0].receiver).toBe(view.position.account);
      expect(view.close).not.toHaveBeenCalled();
    }
  );

  it.each([ARBITRUM, SOLANA_NETWORK_ID] as const)(
    "a wallet matching the viewed address does not own another position still in the snapshot (%s)",
    async (network) => {
      io.network = network;
      io.disableValidation = true;
      io.walletOwner = network === ARBITRUM ? zeroAddress : solana.otherOwner;
      const view = mount(Operation.Deposit, false, io.walletOwner);
      expect(view.result.current.disabled).toBe(true);
      await view.submit();
      expect(io.approve).not.toHaveBeenCalled();
      expect(io.init).not.toHaveBeenCalled();
      expect(io.send).not.toHaveBeenCalled();

      // The independently matching signer may submit, but never to the stale viewed account.
      io.walletOwner = view.position.account;
      view.rerender();
      await view.submit();
      expect(io.send).toHaveBeenCalledOnce();
      expect(io.send.mock.calls[0][0].orderBatch.createOrderParams[0].receiver).toBe(view.position.account);
    }
  );

  it.each([ARBITRUM, SOLANA_NETWORK_ID] as const)(
    "rechecks the actual wallet after awaiting the collateral quote (%s)",
    async (network) => {
      io.network = network;
      io.disableValidation = true;
      const quote = Promise.withResolvers<ExpressTxnParams | undefined>();
      io.quote = quote.promise;
      const view = mount(Operation.Withdraw);
      await act(async () => {
        void view.result.current.onSubmit();
      });
      expect(io.submitted).toHaveBeenCalledOnce();
      io.walletOwner = network === ARBITRUM ? zeroAddress : solana.otherOwner;
      await act(async () => {
        quote.resolve(undefined);
      });
      expect(io.send).not.toHaveBeenCalled();
      expect(io.invalid).toHaveBeenCalledWith("position:1");
      expect(view.close).not.toHaveBeenCalled();
    }
  );

  it("checks a disappearing collateral record before approval, metrics or submit", async () => {
    io.approvals = [USDC_TOKEN.address];
    const check = vi.fn().mockResolvedValue(false);
    io.pending = { check, isChecking: false };
    const view = mount(Operation.Deposit);
    expect(view.result.current.text).toBe("Check transaction status");
    io.pending = undefined;
    await view.submit();
    expect(check).toHaveBeenCalledWith({
      origin: "editCollateral",
      target: { positionKey: view.position.key, orderKey: undefined },
    });
    expect(io.init).not.toHaveBeenCalled();
    expect(io.approve).not.toHaveBeenCalled();
    expect(io.send).not.toHaveBeenCalled();
    expect(view.close).not.toHaveBeenCalled();
  });

  it("a missing signer opens Connect; a missing provider keeps the validation error and metric", async () => {
    io.ready = false;
    const view = mount(Operation.Withdraw);
    await view.submit();
    expect(io.connect).toHaveBeenCalledOnce();
    expect(io.init).not.toHaveBeenCalled();
    io.ready = true;
    io.sendable = false;
    view.rerender();
    await view.submit();
    expect(io.error).toHaveBeenCalledWith(
      "Order failed",
      expect.objectContaining({
        tradingErrorInfo: expect.objectContaining({ actionName: "Edit Collateral", requestId: "1" }),
      })
    );
    expect(io.invalid).toHaveBeenCalledWith("position:1");
    expect(io.send).not.toHaveBeenCalled();
    expect(view.close).not.toHaveBeenCalled();
  });
});
