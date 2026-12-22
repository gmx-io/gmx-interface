import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { serializeErc6492Signature, zeroAddress, zeroHash, type Hex } from "viem";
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
const SIGNATURE: Hex = `0x${"11".repeat(65)}`;
const NOT_DEPLOYED_WALLET_SIGNATURE = serializeErc6492Signature({
  address: "0xba5ed110efdba3d005bfc882d75358acbbb85842",
  data: "0x3ffba36f",
  signature: SIGNATURE,
});

const state = vi.hoisted(() => ({
  selected: {} as Record<string, unknown>,
  estimate: undefined as { data: ExpressTxnParams; promise: Promise<ExpressTxnParams> } | undefined,
  simulate: vi.fn(),
  sign: vi.fn(),
  send: vi.fn(),
  account: undefined as string | undefined,
  errorToast: vi.fn(),
}));

vi.mock("wagmi", () => ({ useAccount: () => ({ address: state.account }) }));
vi.mock("@wagmi/core", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getAccount: () => ({ address: state.account }),
}));
vi.mock("lib/wallets/walletConfig", () => ({ getWagmiConfig: () => ({}) }));
vi.mock("lib/chains", () => ({ useChainId: () => ({ chainId: ARBITRUM, srcChainId: SOURCE_BASE_MAINNET }) }));
vi.mock("lib/rpc", () => ({ useJsonRpcProvider: () => ({ provider: { call: state.simulate } }) }));
vi.mock("lib/helperToast", () => ({ helperToast: { error: state.errorToast, info: () => undefined } }));
vi.mock("lib/useHasOutdatedUi", () => ({ useHasOutdatedUi: () => false }));
vi.mock("lib/chains/getMultipleWalletExtensionsChainError", () => ({
  useMultipleWalletExtensionsChainError: () => ({}),
}));
vi.mock("lib/transactions", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendExpressTransaction: state.send,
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
  state.sign.mockResolvedValue(SIGNATURE);
  state.send.mockResolvedValue({ wait: async () => ({ status: "success" }) });
  state.account = ACCOUNT;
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
    setAccount: (account: string | undefined) => {
      state.account = account;
      view.rerender(modal(true));
    },
    close: () => view.rerender(modal(false)),
    unmount: () => view.unmount(),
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

type Change = (form: ReturnType<typeof mountWithdrawal>) => void;

const nothing: Change = () => undefined;
const closeForm: Change = ({ close }) => close();
const unmountForm: Change = ({ unmount }) => unmount();
const changeAmount: Change = ({ setAmount }) => setAmount("1");
const changeDestination: Change = ({ selectBnb }) => selectBnb();
const switchAccount: Change = ({ setAccount }) => setAccount("0x1111111111111111111111111111111111111111");
const reconnectWallet: Change = ({ setAccount }) => setAccount(undefined);

it.each([
  ["nothing changes", nothing, { signed: 1, sent: 1, toasts: 0 }],
  ["the wallet reconnects", reconnectWallet, { signed: 1, sent: 1, toasts: 0 }],
  ["the form is closed", closeForm, { signed: 0, sent: 0, toasts: 0 }],
  ["the amount changes", changeAmount, { signed: 0, sent: 0, toasts: 0 }],
  ["the destination changes", changeDestination, { signed: 0, sent: 0, toasts: 0 }],
  ["the account changes", switchAccount, { signed: 0, sent: 0, toasts: 0 }],
  ["the open form is unmounted", unmountForm, { signed: 0, sent: 0, toasts: 1 }],
] as const)("before signing, %s: %o TRD-401", async (_, change, expected) => {
  const simulation = Promise.withResolvers<string>();
  state.simulate.mockReturnValue(simulation.promise);
  const form = mountWithdrawal();

  await form.clickWithdraw();
  expect(state.simulate).toHaveBeenCalledOnce();
  change(form);
  await act(async () => simulation.resolve("0x"));

  expectOutcome(expected);
});

it.each([
  ["the wallet reconnects", reconnectWallet, { signed: 1, sent: 1, toasts: 0 }],
  ["the form is closed", closeForm, { signed: 1, sent: 1, toasts: 0 }],
  ["the open form is unmounted", unmountForm, { signed: 1, sent: 1, toasts: 0 }],
  ["the form is closed, and the wallet has to sign twice", closeForm, { signed: 2, sent: 1, toasts: 0 }],
  ["the amount changes", changeAmount, { signed: 1, sent: 0, toasts: 1 }],
  ["the destination changes", changeDestination, { signed: 1, sent: 0, toasts: 1 }],
  ["the account changes", switchAccount, { signed: 1, sent: 0, toasts: 1 }],
] as const)("while the wallet prompt is open, %s: %o TRD-401", async (_, change, expected) => {
  const signature = Promise.withResolvers<string>();
  state.sign.mockReturnValueOnce(signature.promise);
  const form = mountWithdrawal();

  await form.clickWithdraw();
  expect(state.sign).toHaveBeenCalledOnce();
  change(form);
  await act(async () => signature.resolve(expected.signed === 2 ? NOT_DEPLOYED_WALLET_SIGNATURE : SIGNATURE));

  expectOutcome(expected);
});

function expectOutcome({ signed, sent, toasts }: { signed: number; sent: number; toasts: number }) {
  expect(state.sign).toHaveBeenCalledTimes(signed);
  expect(state.send).toHaveBeenCalledTimes(sent);
  expect(state.errorToast.mock.calls).toEqual(Array(toasts).fill(["Transaction canceled"]));
}
