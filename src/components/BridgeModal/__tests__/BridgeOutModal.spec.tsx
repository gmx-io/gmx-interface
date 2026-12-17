import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { zeroAddress, zeroHash } from "viem";
import { beforeEach, expect, it, vi } from "vitest";

import { ARBITRUM, GMX_ACCOUNT_PSEUDO_CHAIN_ID, SOURCE_BASE_MAINNET, SOURCE_BSC_MAINNET } from "config/chains";
import type { ExpressTxnParams } from "domain/synthetics/express/types";
import type { GlvOrMarketInfo } from "domain/synthetics/markets";
import type { TokensData } from "domain/tokens";
import { getToken, getTokenBySymbol, getWrappedToken } from "sdk/configs/tokens";

import { BridgeOutModal } from "../BridgeOutModal";

const ACCOUNT = "0xD2A54e7AFC36f6D09627c7c9ABdd033Ac3800613";
const MARKET = "0x70d95587d40A2caf56bd97485aB3Eec10Bee6336";
const WETH = getWrappedToken(ARBITRUM).address;
const USDC = getTokenBySymbol(ARBITRUM, "USDC").address;

const state = vi.hoisted(() => ({
  selected: {} as Record<string, unknown>,
  estimate: undefined as { data: ExpressTxnParams; promise: Promise<ExpressTxnParams> } | undefined,
  simulate: vi.fn(),
  sign: vi.fn(),
  errorToast: vi.fn(),
}));

vi.mock("wagmi", () => ({ useAccount: () => ({ address: ACCOUNT }) }));
vi.mock("lib/chains", () => ({ useChainId: () => ({ chainId: ARBITRUM, srcChainId: SOURCE_BASE_MAINNET }) }));
vi.mock("lib/rpc", () => ({ useJsonRpcProvider: () => ({ provider: { call: state.simulate } }) }));
vi.mock("lib/helperToast", () => ({ helperToast: { error: state.errorToast } }));
vi.mock("lib/useHasOutdatedUi", () => ({ useHasOutdatedUi: () => false }));
vi.mock("lib/chains/getMultipleWalletExtensionsChainError", () => ({
  useMultipleWalletExtensionsChainError: () => ({}),
}));
vi.mock("lib/transactions", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendExpressTransaction: async () => ({ wait: async () => ({ status: "success" }) }),
}));
vi.mock("context/GmxAccountContext/hooks", () => ({
  useGmxAccountSettlementChainId: () => [ARBITRUM, () => undefined],
}));
vi.mock("context/PoolsDetailsContext/selectors/selectMultichainMarketTokenBalances", () => ({
  selectMultichainMarketTokenBalances: "marketBalances",
}));
vi.mock("context/SyntheticsStateContext/selectors/expressSelectors", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  selectGmxAccountExpressFeeTokenAddress: "gasToken",
}));
vi.mock("context/SyntheticsStateContext/selectors/globalSelectors", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  selectDepositMarketTokensData: "marketTokens",
  selectTokensData: "tokens",
}));
vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSelector: (key: string) => state.selected[key],
}));
vi.mock("domain/multichain/arbitraryRelayParams", () => ({
  useArbitraryRelayParamsAndPayload: () => state.estimate,
  useArbitraryError: () => ({}),
}));
vi.mock("domain/multichain/useQuoteSend", () => ({ useQuoteSendNativeFee: () => ({ data: 1n }) }));
vi.mock("components/GmxAccountModal/hooks", () => ({ useGmxAccountWithdrawNetworks: () => [] }));
vi.mock("components/GmxAccountModal/wrapChainAction", () => ({
  wrapChainAction: async (_chainId: number, _setChain: unknown, action: (signer: object) => Promise<void>) =>
    action({ address: ACCOUNT, signTypedData: state.sign }),
}));
vi.mock("components/Modal/SlideModal", () => ({ SlideModal: ({ children }: PropsWithChildren) => children }));
vi.mock("components/GmSwap/GmSwapBox/SelectedPool", () => ({ SelectedPoolLabel: () => null }));
vi.mock("components/DropdownSelector/DropdownSelector", () => ({
  DropdownSelector: ({ onChange }: { onChange: (chainId: number) => void }) => (
    <button type="button" onClick={() => onChange(SOURCE_BSC_MAINNET)}>
      BNB
    </button>
  ),
}));

const prices = { minPrice: 10n ** 30n, maxPrice: 10n ** 30n };
const market = {
  marketTokenAddress: MARKET,
  indexToken: getToken(ARBITRUM, zeroAddress),
  isSpotOnly: false,
} as unknown as GlvOrMarketInfo;
const tokens: TokensData = Object.fromEntries(
  [WETH, USDC].map((address) => [address, { ...getToken(ARBITRUM, address), prices, gmxAccountBalance: 10n ** 18n }])
);
const expressTxnParams = {
  gasPaymentParams: {
    gasPaymentTokenAddress: USDC,
    gasPaymentTokenAmount: 182130n,
    relayerFeeTokenAddress: WETH,
    relayerFeeAmount: 1n,
  },
  relayParamsPayload: {
    oracleParams: { tokens: [], providers: [], data: [] },
    tokenPermits: [],
    externalCalls: {
      sendTokens: [],
      sendAmounts: [],
      externalCallTargets: [],
      externalCallDataList: [],
      refundTokens: [],
      refundReceivers: [],
    },
    fee: { feeToken: WETH, feeAmount: 1n, feeSwapPath: [] },
    desChainId: BigInt(ARBITRUM),
    userNonce: 0n,
    eip6492SignatureWrapperHash: zeroHash,
  },
} as unknown as ExpressTxnParams;

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  cleanup();
  vi.resetAllMocks();
  state.simulate.mockResolvedValue("0x");
  state.sign.mockResolvedValue("0x" + "11".repeat(65));
  state.estimate = { data: expressTxnParams, promise: Promise.resolve(expressTxnParams) };
  state.selected = {
    tokens,
    gasToken: USDC,
    marketTokens: { [MARKET]: { address: MARKET, symbol: "GM", decimals: 18, prices } },
    marketBalances: { [MARKET]: { balances: { [GMX_ACCOUNT_PSEUDO_CHAIN_ID]: { balance: 10n ** 19n } } } },
  };
});

function mountWithdrawal() {
  const modal = (isVisible: boolean) => (
    <I18nProvider i18n={i18n}>
      <BridgeOutModal isVisible={isVisible} setIsVisible={() => undefined} glvOrMarketInfo={market} />
    </I18nProvider>
  );
  const view = render(modal(true));
  const setAmount = (value: string) => fireEvent.change(view.container.querySelector("input")!, { target: { value } });
  setAmount("5");

  return {
    setAmount,
    close: () => view.rerender(modal(false)),
    selectBnb: () => fireEvent.click(view.getByText("BNB")),
    clickWithdraw: () => act(async () => void fireEvent.click(view.container.querySelector("button[type=submit]")!)),
  };
}

it.each([
  ["fails", 0, 1],
  ["succeeds", 1, 0],
] as const)(
  "two clicks during an estimate that then %s: %i signatures and %i error toasts TRD-401",
  async (outcome, signatures, errorToasts) => {
    const estimate = Promise.withResolvers<ExpressTxnParams>();
    state.estimate = { data: expressTxnParams, promise: estimate.promise };
    const { clickWithdraw } = mountWithdrawal();

    await clickWithdraw();
    await clickWithdraw();
    await act(async () => {
      if (outcome === "fails") estimate.reject(new Error("execution reverted"));
      else estimate.resolve(expressTxnParams);
    });

    expect(state.sign).toHaveBeenCalledTimes(signatures);
    expect(state.errorToast).toHaveBeenCalledTimes(errorToasts);
  }
);

it.each([
  ["nothing changes", 1, () => undefined],
  ["the form is closed", 0, ({ close }) => close()],
  ["the amount changes", 0, ({ setAmount }) => setAmount("1")],
  ["the destination changes", 0, ({ selectBnb }) => selectBnb()],
] as [string, number, (form: ReturnType<typeof mountWithdrawal>) => void][])(
  "%s during the simulation: %i signature requests and no error TRD-401",
  async (_, signatures, change) => {
    const simulation = Promise.withResolvers<string>();
    state.simulate.mockReturnValue(simulation.promise);
    const form = mountWithdrawal();

    await form.clickWithdraw();
    expect(state.simulate).toHaveBeenCalledOnce();
    change(form);
    await act(async () => simulation.resolve("0x"));

    expect(state.sign).toHaveBeenCalledTimes(signatures);
    expect(state.errorToast).not.toHaveBeenCalled();
  }
);
