import { addressToBytes32 } from "@layerzerolabs/lz-v2-utilities";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { createWalletClient, custom, decodeFunctionData, getAddress, toHex, zeroAddress, type Hex } from "viem";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM, AVALANCHE, SOURCE_BASE_MAINNET } from "config/chains";
import { getMultichainTokenId } from "config/multichain";
import type { SendParam } from "domain/multichain/types";
import type { TokensData } from "domain/tokens";
import { abis } from "sdk/abis";
import { getViemChain } from "sdk/configs/chains";
import { getToken } from "sdk/configs/tokens";

import { WalletSendView } from "../WalletSendView";

const USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";
const RECIPIENT_A = "0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa";
const RECIPIENT_B = "0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB";

const state = vi.hoisted(() => ({
  account: "0x1111111111111111111111111111111111111111" as string | undefined,
  chainId: 42161,
  walletChainId: 42161,
  view: "walletSend" as string | false,
  notify: (): void => undefined,
  tokens: {} as TokensData,
  gasEstimate: undefined as Promise<bigint> | undefined,
  chainCheck: undefined as Promise<void> | undefined,
  requests: [] as { to: string; value: bigint; data: Hex }[],
  walletError: undefined as unknown,
  errorToast: vi.fn(),
  successToast: vi.fn(),
}));

vi.mock("@wagmi/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@wagmi/core")>()),
  getAccount: () => ({ address: state.account }),
  getChainId: () => state.walletChainId,
  getWalletClient: async () =>
    createWalletClient({
      account: state.account as Hex,
      chain: getViemChain(ARBITRUM),
      transport: custom({
        request: async ({ method, params }) => {
          if (method === "wallet_switchEthereumChain") return null;
          if (method === "eth_chainId") {
            const walletChainId = state.walletChainId;
            await state.chainCheck;
            return toHex(walletChainId);
          }
          if (method === "eth_sendTransaction") {
            const { to, value, data } = params[0];
            state.requests.push({ to, value: BigInt(value ?? 0), data: data ?? "0x" });
            if (state.walletError) throw state.walletError;
            return "0x" + "22".repeat(32);
          }
          throw new Error(`Unexpected wallet request: ${method}`);
        },
      }),
    }),
}));
vi.mock("lib/chains", () => ({ useChainId: () => ({ chainId: state.chainId }) }));
vi.mock("lib/wallets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("lib/wallets")>()),
  switchNetwork: async (chainId: number) => {
    if (chainId !== ARBITRUM) throw Object.assign(new Error("User rejected the request."), { code: 4001 });
    state.walletChainId = chainId;
  },
}));
vi.mock("lib/metrics/reportHandledRejection", () => ({ reportHandledRejection: () => () => undefined }));
vi.mock("lib/wallets/useWallet", () => ({ default: () => ({ account: state.account }) }));
vi.mock("context/GmxAccountContext/hooks", () => ({
  useGmxAccountModalOpen: () => [
    state.view,
    (value: string | false) => {
      state.view = value;
      state.notify();
    },
  ],
  useGmxAccountSettlementChainId: () => [ARBITRUM, () => undefined],
}));
vi.mock("context/SettingsContext/SettingsContextProvider", () => ({
  useSettings: () => ({ expressOrdersEnabled: false, gasPaymentTokenAddress: undefined }),
}));
vi.mock("domain/synthetics/tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("domain/synthetics/tokens")>()),
  useTokensDataRequest: () => ({ tokensData: state.tokens }),
}));
vi.mock("components/GmxAccountModal/hooks", () => ({
  useGmxAccountWithdrawNetworks: () => [
    { id: ARBITRUM, name: "Arbitrum" },
    { id: SOURCE_BASE_MAINNET, name: "Base" },
  ],
}));
vi.mock("domain/multichain/useQuoteOft", () => ({
  useQuoteOft: ({ sendParams }: { sendParams: SendParam | undefined }) => ({
    data: sendParams
      ? { receipt: { amountSentLD: sendParams.amountLD, amountReceivedLD: sendParams.amountLD } }
      : undefined,
    isLoading: false,
    error: undefined,
  }),
}));
vi.mock("domain/multichain/useQuoteOftLimits", () => ({ useQuoteOftLimits: () => ({}) }));
vi.mock("domain/multichain/useQuoteSend", () => ({
  useQuoteSendNativeFeeWithGasLimit: () => ({ data: { nativeFee: 5n, gasLimit: 100n }, isLoading: false }),
}));
vi.mock("domain/multichain/useIsStargatePoolPaused", () => ({
  useIsStargatePoolPaused: () => ({ isPaused: false, isLoading: false }),
}));
vi.mock("domain/multichain/useMultichainQuoteFeeUsd", () => ({
  useMultichainQuoteFeeUsd: () => ({ networkFee: 5n, networkFeeUsd: 1n, protocolFeeAmount: 0n, protocolFeeUsd: 0n }),
}));
vi.mock("domain/multichain/progress/walletCrossChainSendToast", () => ({
  showWalletCrossChainSendStatusToast: () => undefined,
}));
vi.mock("domain/tokens/useTokenApproval", () => ({
  useTokenApproval: () => ({ needsApproval: false, isApproving: false, isAllowanceLoaded: true }),
}));
vi.mock("domain/synthetics/fees/useGasPrice", () => ({ useGasPrice: () => 1n }));
vi.mock("domain/tokens/useMaxAvailableAmount", () => ({
  useMaxAvailableAmount: () => ({ maxAvailableAmount: 0n, maxActions: {} }),
}));
vi.mock("lib/useThrottledAsync", () => ({ useThrottledAsync: () => ({ data: 100n }) }));
vi.mock("lib/helperToast", () => ({
  helperToast: { error: state.errorToast, success: state.successToast, info: () => undefined },
}));
vi.mock("lib/errors/additionalValidation", () => ({ additionalTxnErrorValidation: () => undefined }));
vi.mock("lib/rpc", () => ({ getProvider: () => ({}) }));
vi.mock("lib/gas/gasPrice", () => ({ getGasPrice: async () => ({ gasPrice: 1n }) }));
vi.mock("lib/tenderly", () => ({ getTenderlyConfig: () => undefined }));
vi.mock("lib/wallets/walletConfig", () => ({
  getWagmiConfig: () => ({}),
  getPublicClientWithRpc: () => ({ estimateGas: async () => state.gasEstimate ?? 100n }),
}));
vi.mock("components/DropdownSelector/DropdownSelector", () => ({
  DropdownSelector: ({
    value,
    onChange,
    options,
    itemKey,
    placeholder,
    disabled,
  }: {
    value: string | number | undefined;
    onChange: (value: string) => void;
    options: unknown[];
    itemKey: (option: unknown) => string | number;
    placeholder: string;
    disabled?: boolean;
  }) => (
    <select
      aria-label={placeholder}
      value={value ?? ""}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="" />
      {options.map((option) => (
        <option key={itemKey(option)} value={itemKey(option)}>
          {itemKey(option)}
        </option>
      ))}
    </select>
  ),
}));
vi.mock("components/MaxActions/MaxActions", () => ({ MaxActions: () => null }));

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  state.notify = () => undefined;
  vi.useRealTimers();
});

function mountSend({
  token,
  destination,
  amount,
  walletChainId = ARBITRUM,
}: {
  token: string;
  destination: number;
  amount: string;
  walletChainId?: number;
}) {
  state.account = "0x1111111111111111111111111111111111111111";
  state.chainId = ARBITRUM;
  state.walletChainId = walletChainId;
  state.view = "walletSend";
  state.gasEstimate = undefined;
  state.chainCheck = undefined;
  state.requests = [];
  state.walletError = undefined;
  state.errorToast.mockClear();
  state.successToast.mockClear();
  state.tokens = Object.fromEntries(
    [getToken(ARBITRUM, USDC), getToken(ARBITRUM, zeroAddress)].map((config) => [
      config.address,
      {
        ...config,
        prices: { minPrice: 10n ** 30n, maxPrice: 10n ** 30n },
        walletBalance: 10n ** 24n,
      },
    ])
  );

  const element = () => (
    <I18nProvider i18n={i18n}>
      <WalletSendView />
    </I18nProvider>
  );
  const view = render(element());
  state.notify = () => view.rerender(element());

  fireEvent.change(view.getByLabelText("Select token"), { target: { value: token } });
  fireEvent.change(view.getByLabelText("Select network"), { target: { value: String(destination) } });
  fireEvent.change(view.getByPlaceholderText("0x..."), { target: { value: RECIPIENT_A } });
  fireEvent.change(view.getByPlaceholderText("0.00"), { target: { value: amount } });

  return view;
}

// ethers batches wallet requests on a timer
async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20);
  });
}

function decodeRequest(request: { to: string; value: bigint; data: Hex }) {
  if (request.data === "0x") {
    return { kind: "native", to: getAddress(request.to), value: request.value };
  }
  const erc20 = (() => {
    try {
      return decodeFunctionData({ abi: abis.ERC20, data: request.data });
    } catch {
      return undefined;
    }
  })();
  if (erc20?.functionName === "transfer") {
    return { kind: "erc20", token: getAddress(request.to), to: erc20.args[0], amount: erc20.args[1] };
  }
  const stargate = decodeFunctionData({ abi: abis.IStargate, data: request.data });
  if (stargate.functionName !== "sendToken") throw new Error("Unexpected request");
  const sendParam = stargate.args[0] as SendParam;
  return {
    kind: "stargate",
    stargate: getAddress(request.to),
    dstEid: sendParam.dstEid,
    to: sendParam.to,
    amount: sendParam.amountLD,
    value: request.value,
  };
}

const CASES = [
  {
    name: "native",
    token: zeroAddress,
    destination: ARBITRUM,
    expected: { kind: "native", to: RECIPIENT_A, value: 10n ** 18n },
  },
  {
    name: "erc20",
    token: USDC,
    destination: ARBITRUM,
    expected: { kind: "erc20", token: USDC, to: RECIPIENT_A, amount: 10n ** 6n },
  },
  {
    name: "cross-chain",
    token: USDC,
    destination: SOURCE_BASE_MAINNET,
    expected: {
      kind: "stargate",
      stargate: getMultichainTokenId(ARBITRUM, USDC)!.stargate,
      dstEid: 30184,
      to: toHex(addressToBytes32(RECIPIENT_A)),
      amount: 10n ** 6n,
      value: 5n,
    },
  },
];

describe("WalletSendView", () => {
  it.each(CASES)("sends the confirmed $name transfer once TRD-196", async ({ token, destination, expected }) => {
    // from Base the wallet is switched to Arbitrum for the send, and the user rejects the switch back
    for (const walletChainId of [ARBITRUM, SOURCE_BASE_MAINNET]) {
      const view = mountSend({ token, destination, amount: "1", walletChainId });

      fireEvent.click(view.getByRole("button", { name: "Send" }));
      await settle();

      expect(state.requests.map(decodeRequest), `wallet on ${walletChainId}`).toEqual([expected]);
      expect(state.errorToast, `wallet on ${walletChainId}`).not.toHaveBeenCalled();
      expect(state.view, `wallet on ${walletChainId}`).toBe("main");
      cleanup();
    }
  });

  it.each(CASES)(
    "stops the pending $name send when the form or its context changes before the wallet request TRD-196",
    async ({ token, destination }) => {
      for (const change of [
        "recipient",
        "amount",
        "account",
        "account and back",
        "network",
        "network and back",
        "hide",
        "unmount",
      ]) {
        for (const boundary of ["estimate", "chainCheck"]) {
          const view = mountSend({ token, destination, amount: "1" });
          let release!: () => void;
          if (boundary === "estimate") {
            state.gasEstimate = new Promise((resolve) => {
              release = () => resolve(100n);
            });
          } else {
            state.chainCheck = new Promise((resolve) => {
              release = resolve;
            });
          }

          fireEvent.click(view.getByRole("button", { name: "Send" }));
          await settle();
          const recipientInput = view.getByPlaceholderText("0x...") as HTMLInputElement;
          const amountInput = view.getByPlaceholderText("0.00") as HTMLInputElement;
          for (const field of [recipientInput, amountInput, ...view.getAllByRole("combobox")]) {
            expect.soft((field as HTMLInputElement).disabled, `${change} at ${boundary}`).toBe(true);
          }

          await act(async () => {
            if (change === "recipient") fireEvent.change(recipientInput, { target: { value: RECIPIENT_B } });
            if (change === "amount") fireEvent.change(amountInput, { target: { value: "2" } });
            if (change.startsWith("account")) state.account = "0x3333333333333333333333333333333333333333";
            if (change.startsWith("network")) {
              state.chainId = AVALANCHE;
              state.walletChainId = AVALANCHE;
            }
            if (change === "hide") state.view = false;
            if (change === "unmount") view.unmount();
            else state.notify();
          });
          if (change.endsWith("and back")) {
            await act(async () => {
              state.account = "0x1111111111111111111111111111111111111111";
              state.chainId = ARBITRUM;
              state.walletChainId = ARBITRUM;
              state.notify();
            });
          }
          release();
          await settle();

          const shown = { recipient: recipientInput.value, amount: amountInput.value };
          const requests = state.requests.map(decodeRequest);
          const isUnchanged = shown.recipient === RECIPIENT_A && shown.amount === "1";
          expect
            .soft(requests, `${change} at ${boundary}`)
            .toHaveLength(isUnchanged && ["recipient", "amount"].includes(change) ? 1 : 0);
          expect.soft(state.errorToast, `${change} at ${boundary}`).not.toHaveBeenCalled();
          if (change !== "unmount") {
            expect.soft(recipientInput.disabled, `${change} at ${boundary}`).toBe(false);
          }
          cleanup();
          state.notify = () => undefined;
        }
      }
    }
  );

  it("leaves the form usable after the wallet rejects the request TRD-196", async () => {
    const view = mountSend({ token: USDC, destination: ARBITRUM, amount: "1" });
    state.walletError = Object.assign(new Error("User rejected the request."), { code: 4001 });

    fireEvent.click(view.getByRole("button", { name: "Send" }));
    await settle();

    expect(state.requests).toHaveLength(1);
    expect(state.errorToast).toHaveBeenCalledTimes(1);
    expect(state.view).toBe("walletSend");
    expect((view.getByPlaceholderText("0x...") as HTMLInputElement).disabled).toBe(false);

    fireEvent.change(view.getByPlaceholderText("0x..."), { target: { value: RECIPIENT_B } });
    state.walletError = undefined;
    fireEvent.click(view.getByRole("button", { name: "Send" }));
    await settle();

    expect(state.requests.map(decodeRequest)[1]).toEqual({
      kind: "erc20",
      token: USDC,
      to: RECIPIENT_B,
      amount: 10n ** 6n,
    });
  });
});
