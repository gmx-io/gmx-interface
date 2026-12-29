// rewards-tester: LOCAL ONLY preview of the DES-76 token lists, never merged.
// Shows the windows with a made-up wallet (the public burn address, nobody's wallet) and sample balances.
// The wallet has no key: every signature and transaction is refused.
import { useWallets } from "@privy-io/react-auth";
import { connect, mock, type CreateConnectorFn } from "@wagmi/core";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { parseUnits } from "viem";
import { useAccount, useConfig } from "wagmi";

import { hashedPositionKey } from "config/dataStore";
import { MULTI_CHAIN_TOKEN_MAPPING } from "config/multichain";
import type { ContractsChainId, SettlementChainId } from "sdk/configs/chains";
import { getV2Tokens } from "sdk/configs/tokens";
import type { MarketsData } from "sdk/utils/markets/types";
import { getPositionKey } from "sdk/utils/positions";
import type { PositionsData } from "sdk/utils/positions/types";
import { convertToTokenAmount, getMidPrice } from "sdk/utils/tokens";
import type { TokenBalancesData, TokensData } from "sdk/utils/tokens/types";

const KEY = "gmx-token-list-tester-v1";
export const SAMPLE_ACCOUNT = "0x000000000000000000000000000000000000dEaD";

export const TESTER_WINDOWS = ["send", "withdraw", "deposit", "margin", "margin-usdg"] as const;
export type TesterWindow = (typeof TESTER_WINDOWS)[number];
export const TESTER_BALANCES = ["typical", "zero", "big"] as const;
export type TesterBalances = (typeof TESTER_BALANCES)[number];

export type TokenListTesterState = {
  isOn: boolean;
  /** The window to open as soon as the sample wallet is there */
  openWindow: TesterWindow | undefined;
  balances: TesterBalances;
  isPanelOpen: boolean;
  pillPos: { x: number; y: number } | null;
};

const isWideScreen = typeof window !== "undefined" && window.innerWidth >= 1024;

const DEFAULT: TokenListTesterState = {
  isOn: true,
  openWindow: undefined,
  balances: "typical",
  isPanelOpen: isWideScreen,
  pillPos: null,
};

export const isTokenListTesterAllowed =
  typeof window !== "undefined" && !/(^|\.)gmx\.io$/.test(window.location.hostname);

function read(): TokenListTesterState {
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? { ...DEFAULT, ...JSON.parse(raw), openWindow: undefined } : DEFAULT;
  } catch {
    return DEFAULT;
  }
}

/** Link preset: ?tokensTester=send|withdraw|deposit|margin|margin-usdg and, if needed, &balances=typical|zero|big */
function readLinkPreset(base: TokenListTesterState): TokenListTesterState {
  const params = new URLSearchParams(window.location.search);
  const preset = params.get("tokensTester");
  if (preset === null) return base;
  if (preset === "off") return { ...base, isOn: false };

  const balances = params.get("balances");
  return {
    ...base,
    isOn: true,
    openWindow: TESTER_WINDOWS.find((item) => item === preset),
    balances: TESTER_BALANCES.find((item) => item === balances) ?? "typical",
  };
}

let state: TokenListTesterState = typeof window === "undefined" ? DEFAULT : readLinkPreset(read());
const listeners = new Set<() => void>();

export function setTokenListTester(patch: Partial<TokenListTesterState>) {
  state = { ...state, ...patch };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTokenListTester() {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => state
  );
}

const REFUSED_METHODS = /^(eth_sendTransaction|eth_sendRawTransaction|wallet_sendCalls|eth_sign|personal_sign)$/;

const sampleWallet: CreateConnectorFn = (config) => {
  const base = mock({ accounts: [SAMPLE_ACCOUNT], features: { signMessageError: true, signTypedDataError: true } })(
    config
  );
  const getBaseProvider = base.getProvider;
  return {
    ...base,
    id: "sample-wallet",
    name: "Sample wallet",
    async getProvider(params) {
      const provider: any = await getBaseProvider.call(this, params);
      return {
        ...provider,
        request: (args: { method: string }) =>
          REFUSED_METHODS.test(args.method)
            ? Promise.reject(new Error("Sample wallet: signing and sending are off"))
            : provider.request(args),
      };
    },
  };
};

/** Connects the sample wallet, unless a real one is connected already. */
export function useSampleWallet() {
  const { isOn } = useTokenListTester();
  const { address, status } = useAccount();
  const config = useConfig();
  // Privy drops wallets it doesn't know while it starts, so wait until it is ready
  const { ready } = useWallets();

  useEffect(() => {
    if (!isTokenListTesterAllowed || !isOn || !ready || address || status !== "disconnected") return;
    const timer = window.setTimeout(() => {
      connect(config, { connector: sampleWallet, chainId: 42161 as any }).catch(() => undefined);
    }, 700);
    return () => window.clearTimeout(timer);
  }, [address, config, isOn, ready, status]);

  return address === SAMPLE_ACCOUNT;
}

const SAMPLES: Record<"wallet" | "gmxAccount", Record<TesterBalances, Record<string, string>>> = {
  wallet: {
    typical: {
      ETH: "1.2843",
      USDC: "2450.18",
      WETH: "0.35",
      ARB: "8120.4",
      LINK: "42.75",
      BTC: "0.0125",
      SOL: "3.4218",
      BNB: "0.4102",
      PEPE: "12500000",
      USDT: "120.5",
      USDG: "640.25",
      UNI: "0.0004",
    },
    zero: {},
    big: {
      ETH: "128430.1234",
      USDC: "987654321.12",
      WETH: "35000.5",
      ARB: "812000000",
      LINK: "4275000.75",
      BTC: "12500.12345678",
      SOL: "3421800.55",
      BNB: "410200.0004",
      PEPE: "12500000000000",
      USDT: "120500000.5",
      USDG: "543210987.65",
      UNI: "0.00000001",
    },
  },
  gmxAccount: {
    typical: { USDC: "1830.55", WETH: "0.42", BTC: "0.0068", USDG: "210.4", USDT: "75", ARB: "310.2" },
    zero: {},
    big: { USDC: "876543210.99", WETH: "42000.4242", BTC: "6800.12345678", USDT: "75000000", ARB: "310200000.2" },
  },
};

function useSampleSet(account: string | undefined) {
  const tester = useTokenListTester();
  return isTokenListTesterAllowed && tester.isOn && account === SAMPLE_ACCOUNT ? tester.balances : undefined;
}

export function useSampleBalances(
  chainId: ContractsChainId,
  account: string | undefined,
  type: "wallet" | "gmxAccount"
): TokenBalancesData | undefined {
  const set = useSampleSet(account);

  return useMemo(() => {
    if (!set) return undefined;
    const sample = SAMPLES[type][set];
    return Object.fromEntries(
      getV2Tokens(chainId)
        .filter((token) => !token.isSynthetic)
        .map((token) => [token.address, parseUnits(sample[token.symbol] ?? "0", token.decimals)])
    );
  }, [chainId, set, type]);
}

/** The Deposit list: the same tokens spread over a few networks */
export function useSampleDepositBalances(
  chainId: ContractsChainId,
  account: string | undefined
): Record<number, Record<string, bigint>> | undefined {
  const set = useSampleSet(account);

  return useMemo(() => {
    if (!set) return undefined;
    const sample = SAMPLES.wallet[set];
    const tokens = getV2Tokens(chainId);
    const mapping = MULTI_CHAIN_TOKEN_MAPPING[chainId as SettlementChainId] ?? {};
    return Object.fromEntries(
      Object.entries(mapping).map(([sourceChainId, tokenMap]) => [
        Number(sourceChainId),
        Object.fromEntries(
          Object.entries(tokenMap as Record<string, any>).map(([address, item]) => {
            const symbol = tokens.find((token) => token.address === item.settlementChainTokenAddress)?.symbol ?? "";
            return [address, parseUnits(sample[symbol] ?? "0", item.sourceChainTokenDecimals)];
          })
        ),
      ])
    );
  }, [chainId, set]);
}

const usd = (value: number) => parseUnits(String(value), 30);

/** Two ETH longs, one with USDC and one with USDG margin, so both kinds of Edit margin can be opened */
export function useSamplePositions({
  account,
  marketsData,
  tokensData,
}: {
  account: string | null | undefined;
  marketsData: MarketsData | undefined;
  tokensData: TokensData | undefined;
}): PositionsData | undefined {
  const isOn = useSampleSet(account ?? undefined) !== undefined;
  const markets = useMemo(() => {
    const all = Object.values(marketsData ?? {});
    const symbol = (address: string) => tokensData?.[address]?.symbol;
    return ["USDC", "USDG"].flatMap(
      (margin) =>
        all.find(
          (item) =>
            item.name.startsWith("ETH/USD") &&
            symbol(item.shortTokenAddress) === margin &&
            symbol(item.longTokenAddress) === (margin === "USDC" ? "WETH" : "USDG")
        ) ?? []
    );
  }, [marketsData, tokensData]);
  const indexToken = markets[0] ? tokensData?.[markets[0].indexTokenAddress] : undefined;

  return useMemo(() => {
    if (!isOn || !account || !indexToken) return undefined;
    const sizeInUsd = usd(10000);
    const entryPrice = (getMidPrice(indexToken.prices) * 97n) / 100n;
    const sizeInTokens = convertToTokenAmount(sizeInUsd, indexToken.decimals, entryPrice)!;
    return Object.fromEntries(
      markets.map((market) => {
        const key = getPositionKey(account, market.marketTokenAddress, market.shortTokenAddress, true);
        return [
          key,
          {
            key,
            contractKey: hashedPositionKey(account, market.marketTokenAddress, market.shortTokenAddress, true),
            account,
            marketAddress: market.marketTokenAddress,
            collateralTokenAddress: market.shortTokenAddress,
            sizeInUsd,
            sizeInTokens,
            collateralAmount: parseUnits("1250", 6),
            increasedAtTime: 1766000000n,
            decreasedAtTime: 0n,
            isLong: true,
            pendingBorrowingFeesUsd: usd(1.2),
            fundingFeeAmount: 0n,
            claimableLongTokenAmount: 0n,
            claimableShortTokenAmount: 0n,
            pendingImpactAmount: 0n,
            pnl: 0n,
            positionFeeAmount: parseUnits("6", 6),
            traderDiscountAmount: 0n,
            uiFeeAmount: 0n,
            positionValueInUsd: sizeInUsd,
            data: "",
          },
        ];
      })
    );
  }, [account, indexToken, isOn, markets]);
}
