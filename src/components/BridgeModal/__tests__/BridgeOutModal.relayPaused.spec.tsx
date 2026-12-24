import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { zeroAddress } from "viem";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ARBITRUM, SOURCE_BASE_MAINNET } from "config/chains";
import { selectMultichainMarketTokenBalances } from "context/PoolsDetailsContext/selectors/selectMultichainMarketTokenBalances";
import {
  selectGmxAccountExpressFeeTokenAddress,
  selectIsGmxAccountTradingPaused,
} from "context/SyntheticsStateContext/selectors/expressSelectors";
import {
  selectDepositMarketTokensData,
  selectGasPrice,
  selectTokensData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { createMockMarketInfo, MOCK_MARKET_ADDRESS } from "domain/testUtils/mockMarketInfo";
import { getWrappedToken } from "sdk/configs/tokens";
import { applyGasLimitBuffer } from "sdk/utils/gas/applyBuffer";

import { BridgeOutModal } from "../BridgeOutModal";

const GM_AMOUNT = 5n * 10n ** 17n;
// buffered gas limit of the mocked estimate times the mocked gas price
const NETWORK_FEE = applyGasLimitBuffer(100n) * 10n;

const { ACCOUNT } = vi.hoisted(() => ({ ACCOUNT: "0x1111111111111111111111111111111111111111" }));

const state = vi.hoisted(() => ({
  isPaused: true,
  srcChainId: undefined as number | undefined,
  walletEth: 0n,
  values: new Map<unknown, unknown>(),
  switchedTo: [] as number[],
  walletWithdrawals: [] as { token: string; amount: bigint; provider: string }[],
  relayWithdrawals: [] as { srcChainId: number }[],
}));

vi.mock("wagmi", () => ({ useAccount: () => ({ address: ACCOUNT }) }));
vi.mock("@wagmi/core", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getAccount: () => ({ address: ACCOUNT }),
}));
vi.mock("lib/rpc", () => ({ useJsonRpcProvider: () => ({ provider: {} }) }));
vi.mock("lib/chains", () => ({ useChainId: () => ({ chainId: 42161, srcChainId: state.srcChainId }) }));
vi.mock("context/GmxAccountContext/hooks", () => ({ useGmxAccountSettlementChainId: () => [42161, () => undefined] }));
vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSelector: (selector: unknown) => state.values.get(selector),
}));
vi.mock("components/GmxAccountModal/hooks", () => ({
  useGmxAccountWithdrawNetworks: () => [
    { id: 8453, name: "Base" },
    { id: 56, name: "BNB" },
    { id: 42161, name: "Arbitrum" },
  ],
}));
vi.mock("domain/multichain/arbitraryRelayParams", () => ({
  useArbitraryRelayParamsAndPayload: () => {
    const data = {
      gasPaymentParams: { gasPaymentTokenAmount: 1n, relayerFeeAmount: 1n, relayerFeeTokenAddress: zeroAddress },
    };
    return { data, promise: Promise.resolve(data), isLoading: false };
  },
  useArbitraryError: () => undefined,
}));
vi.mock("domain/multichain/useQuoteSend", () => ({ useQuoteSendNativeFee: () => ({ data: 0n }) }));
vi.mock("domain/tokens/useMaxAvailableAmount", () => ({
  useMaxAvailableAmount: () => ({ maxAvailableAmount: 0n, maxActions: {} }),
}));
vi.mock("lib/wallets/walletConfig", () => ({
  getPublicClientWithRpc: () => ({ estimateGas: async () => 100n }),
  getWagmiConfig: () => ({}),
}));
vi.mock("lib/useThrottledAsync", async () => {
  const { useEffect, useState } = await import("react");
  return {
    useThrottledAsync: (estimator: (p: { params: object }) => Promise<unknown>, { params }: { params?: object }) => {
      const [data, setData] = useState<unknown>();
      useEffect(() => {
        if (params) void estimator({ params }).then(setData);
        else setData(undefined);
      }, [params === undefined]); // eslint-disable-line react-hooks/exhaustive-deps
      return { data, isLoading: false, error: undefined };
    },
  };
});
vi.mock("lib/chains/getMultipleWalletExtensionsChainError", () => ({
  useMultipleWalletExtensionsChainError: () => ({}),
}));
vi.mock("lib/useHasOutdatedUi", () => ({ useHasOutdatedUi: () => false, getPageOutdatedError: () => "outdated" }));
vi.mock("lib/helperToast", () => ({ helperToast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("components/GmxAccountModal/wrapChainAction", () => ({
  wrapChainAction: async (chainId: number, _set: unknown, action: (signer: unknown) => Promise<void>) => {
    state.switchedTo.push(chainId);
    await action({});
  },
}));
vi.mock("domain/multichain/sendSameChainWithdrawalTxn", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendSameChainWithdrawalTxn: async ({
    bridgeOutParams,
  }: {
    bridgeOutParams: { token: string; amount: bigint; provider: string };
  }) => {
    state.walletWithdrawals.push({
      token: bridgeOutParams.token,
      amount: bridgeOutParams.amount,
      provider: bridgeOutParams.provider,
    });
  },
}));
vi.mock("domain/synthetics/markets/createBridgeOutTxn", () => ({
  createBridgeOutTxn: async ({ srcChainId }: { srcChainId: number }) => {
    state.relayWithdrawals.push({ srcChainId });
  },
}));
vi.mock("components/Modal/SlideModal", () => ({
  SlideModal: ({ isVisible, children }: { isVisible: boolean; children: ReactNode }) =>
    isVisible ? <div>{children}</div> : null,
}));
vi.mock("components/BuyInputSection/BuyInputSection", () => ({
  default: ({
    inputValue,
    onInputValueChange,
  }: {
    inputValue: string;
    onInputValueChange: (e: { target: { value: string } }) => void;
  }) => (
    <input
      aria-label="amount"
      value={inputValue}
      onChange={(e) => onInputValueChange({ target: { value: e.target.value } })}
    />
  ),
}));
vi.mock("components/DropdownSelector/DropdownSelector", () => ({
  DropdownSelector: ({
    options,
    itemDisabled,
  }: {
    options: { id: number; name: string }[];
    itemDisabled?: (o: unknown) => boolean;
  }) => (
    <ul>
      {options.map((o) => (
        <li key={o.id} data-disabled={String(Boolean(itemDisabled?.(o)))}>
          {o.name}
        </li>
      ))}
    </ul>
  ),
}));
vi.mock("components/GmSwap/GmSwapBox/SelectedPool", () => ({ SelectedPoolLabel: () => null }));
vi.mock("components/TokenIcon/TokenIcon", () => ({ default: () => null }));
vi.mock("components/NetworkFeeRow/SimpleNetworkFeeRow", () => ({ SimpleNetworkFeeRow: () => null }));
vi.mock("components/SyntheticsInfoRow", () => ({ SyntheticsInfoRow: () => null }));
vi.mock("components/Errors/gasErrors", () => ({ ValidationBannerErrorContent: () => null }));

const marketInfo = createMockMarketInfo();

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

afterEach(() => {
  cleanup();
  state.switchedTo = [];
  state.walletWithdrawals = [];
  state.relayWithdrawals = [];
});

async function mountAndWithdraw({
  isPaused,
  srcChainId,
  walletEth,
  isResumedWhileOpen = false,
}: {
  isPaused: boolean;
  srcChainId?: number;
  walletEth: bigint;
  isResumedWhileOpen?: boolean;
}) {
  state.values = new Map<unknown, unknown>([
    [selectIsGmxAccountTradingPaused, isPaused],
    [selectGmxAccountExpressFeeTokenAddress, zeroAddress],
    [selectGasPrice, 10n],
    [
      selectTokensData,
      {
        [zeroAddress]: {
          address: zeroAddress,
          decimals: 18,
          symbol: "ETH",
          walletBalance: walletEth,
          prices: { minPrice: 1n, maxPrice: 1n },
        },
        [getWrappedToken(ARBITRUM).address]: {
          address: getWrappedToken(ARBITRUM).address,
          decimals: 18,
          symbol: "WETH",
          gmxAccountBalance: 10n ** 18n,
          prices: { minPrice: 1n, maxPrice: 1n },
        },
      },
    ],
    [
      selectDepositMarketTokensData,
      { [MOCK_MARKET_ADDRESS]: { address: MOCK_MARKET_ADDRESS, decimals: 18, prices: { minPrice: 1n, maxPrice: 1n } } },
    ],
    [selectMultichainMarketTokenBalances, { [MOCK_MARKET_ADDRESS]: { balances: { 0: { balance: 10n ** 18n } } } }],
  ]);
  state.srcChainId = srcChainId;
  const modal = (
    <I18nProvider i18n={i18n}>
      <BridgeOutModal isVisible setIsVisible={() => undefined} glvOrMarketInfo={marketInfo} />
    </I18nProvider>
  );
  const view = render(modal);
  if (isResumedWhileOpen) {
    state.values.set(selectIsGmxAccountTradingPaused, false);
    view.rerender(modal);
  }
  await act(async () => {
    fireEvent.change(view.getByLabelText("amount"), { target: { value: "0.5" } });
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  const submit = view.container.querySelector('button[type="submit"]') as HTMLButtonElement;
  const disabledNetworks = [...view.container.querySelectorAll('li[data-disabled="true"]')].map((li) => li.textContent);
  await act(async () => {
    fireEvent.click(submit);
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return { submit, disabledNetworks };
}

describe("BridgeOutModal while GMX Account trading is paused TRD-256", () => {
  it.each([
    {
      name: "paused: a wallet transferOut to Arbitrum, other networks paused",
      isPaused: true,
      srcChainId: SOURCE_BASE_MAINNET,
      expected: {
        disabledNetworks: ["Base", "BNB"],
        switchedTo: [ARBITRUM],
        walletWithdrawals: [{ token: MOCK_MARKET_ADDRESS, amount: GM_AMOUNT, provider: zeroAddress }],
        relayWithdrawals: [],
      },
    },
    {
      name: "not paused: relayed to the connected network",
      isPaused: false,
      srcChainId: SOURCE_BASE_MAINNET,
      expected: {
        disabledNetworks: [],
        switchedTo: [SOURCE_BASE_MAINNET],
        walletWithdrawals: [],
        relayWithdrawals: [{ srcChainId: SOURCE_BASE_MAINNET }],
      },
    },
    {
      name: "relay resumes while open: relayed to the connected network again",
      isPaused: true,
      isResumedWhileOpen: true,
      srcChainId: SOURCE_BASE_MAINNET,
      expected: {
        disabledNetworks: [],
        switchedTo: [SOURCE_BASE_MAINNET],
        walletWithdrawals: [],
        relayWithdrawals: [{ srcChainId: SOURCE_BASE_MAINNET }],
      },
    },
  ])("$name", async ({ isPaused, isResumedWhileOpen, srcChainId, expected }) => {
    const { disabledNetworks } = await mountAndWithdraw({
      isPaused,
      isResumedWhileOpen,
      srcChainId,
      walletEth: NETWORK_FEE,
    });

    expect({
      disabledNetworks,
      switchedTo: state.switchedTo,
      walletWithdrawals: state.walletWithdrawals,
      relayWithdrawals: state.relayWithdrawals,
    }).toEqual(expected);
  });

  it("sends nothing when the wallet ETH can't pay the gas of the paused withdrawal", async () => {
    const { submit } = await mountAndWithdraw({ isPaused: true, walletEth: NETWORK_FEE - 1n });

    expect(submit.disabled).toBe(true);
    expect(state.walletWithdrawals).toEqual([]);
    expect(state.relayWithdrawals).toEqual([]);
  });
});
