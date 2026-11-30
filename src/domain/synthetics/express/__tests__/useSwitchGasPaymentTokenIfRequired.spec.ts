// @vitest-shared-worker
import { zeroAddress } from "viem";
import { describe, expect, it } from "vitest";

import type { ExpressTxnParams } from "domain/synthetics/express/types";
import type { TokenData, TokensData } from "domain/tokens";
import { ARBITRUM } from "sdk/configs/chainIds";
import { getTokenBySymbol } from "sdk/configs/tokens";

import {
  findNextGasPaymentToken,
  getFeeBalancePayabilityWithAnyGasToken,
  getGasPaymentTokenToSwitchTo,
} from "../useSwitchGasPaymentTokenIfRequired";

const USDC = getTokenBySymbol(ARBITRUM, "USDC");
const USDT = getTokenBySymbol(ARBITRUM, "USDT");
const WETH = getTokenBySymbol(ARBITRUM, "WETH");

// Token price in 30-decimal USD precision: convertToUsd does (amount * price) / 10^decimals.
const STABLE_PRICE = 10n ** 30n;
const ETH_PRICE = 3000n * 10n ** 30n;
const ONE_USDC = 1_000_000n;
const ONE_USDT = 1_000_000n;

function makeTokenData(
  base: { address: string; symbol: string; decimals: number },
  overrides: { walletBalance?: bigint; gmxAccountBalance?: bigint; price: bigint }
): TokenData {
  return {
    address: base.address,
    symbol: base.symbol,
    name: base.symbol,
    decimals: base.decimals,
    isStable: base.decimals === 6,
    prices: { minPrice: overrides.price, maxPrice: overrides.price },
    walletBalance: overrides.walletBalance,
    gmxAccountBalance: overrides.gmxAccountBalance,
  } as TokenData;
}

function buildTokensData({
  usdcBalance,
  usdtBalance,
  wethBalance,
}: {
  usdcBalance?: bigint;
  usdtBalance?: bigint;
  wethBalance?: bigint;
}): TokensData {
  return {
    [USDC.address]: makeTokenData(USDC, { walletBalance: usdcBalance, price: STABLE_PRICE }),
    [USDT.address]: makeTokenData(USDT, { walletBalance: usdtBalance, price: STABLE_PRICE }),
    [WETH.address]: makeTokenData(WETH, { walletBalance: wethBalance, price: ETH_PRICE }),
  };
}

describe("findNextGasPaymentToken", () => {
  it("rejects an overlap candidate when balance can't cover pay + buffered gas", () => {
    // Pay 3 USDC, gas≈$1, balances USDT=1.0/USDC=3.45.
    // Without the pay-overlap term in the predicate, USDC would be a false-positive switch
    // (balance 3.45 > 1.3·1) even though validation marks it out (3 + 1.3·1 = 4.3 > 3.45).
    const tokensData = buildTokensData({ usdcBalance: 3_450_000n, usdtBalance: ONE_USDT, wethBalance: 0n });
    const next = findNextGasPaymentToken({
      chainId: ARBITRUM,
      tokensData,
      gasPaymentToken: tokensData[USDT.address]!,
      gasPaymentTokenAmount: ONE_USDT,
      payAmounts: { [USDC.address]: 3_000_000n },
      isGmxAccount: false,
    });
    expect(next).toBeUndefined();
  });

  it("accepts an overlap candidate when balance comfortably covers pay + buffered gas", () => {
    const tokensData = buildTokensData({ usdcBalance: 100_000_000n, usdtBalance: 100_000n, wethBalance: 0n });
    const next = findNextGasPaymentToken({
      chainId: ARBITRUM,
      tokensData,
      gasPaymentToken: tokensData[USDT.address]!,
      gasPaymentTokenAmount: ONE_USDT,
      payAmounts: { [USDC.address]: 3_000_000n },
      isGmxAccount: false,
    });
    expect(next).toBe(USDC.address);
  });

  it("falls back to gas-only check when there is no pay overlap on the candidate", () => {
    const tokensData = buildTokensData({ usdcBalance: 2_000_000n, usdtBalance: 100_000n, wethBalance: 0n });
    const next = findNextGasPaymentToken({
      chainId: ARBITRUM,
      tokensData,
      gasPaymentToken: tokensData[USDT.address]!,
      gasPaymentTokenAmount: ONE_USDT,
      payAmounts: {},
      isGmxAccount: false,
    });
    expect(next).toBe(USDC.address);
  });

  it("skips the current gas-payment token", () => {
    const tokensData = buildTokensData({
      usdcBalance: 100_000_000n,
      usdtBalance: 100_000_000n,
      wethBalance: 0n,
    });
    const next = findNextGasPaymentToken({
      chainId: ARBITRUM,
      tokensData,
      gasPaymentToken: tokensData[USDC.address]!,
      gasPaymentTokenAmount: ONE_USDC,
      payAmounts: {},
      isGmxAccount: false,
    });
    expect(next).toBe(USDT.address);
  });

  it("uses gmxAccountBalance when isGmxAccount is true", () => {
    const tokensData: TokensData = {
      [USDC.address]: makeTokenData(USDC, { walletBalance: 0n, gmxAccountBalance: 100_000_000n, price: STABLE_PRICE }),
      [USDT.address]: makeTokenData(USDT, { walletBalance: 100_000_000n, price: STABLE_PRICE }),
      [WETH.address]: makeTokenData(WETH, { walletBalance: 0n, price: ETH_PRICE }),
    };
    const next = findNextGasPaymentToken({
      chainId: ARBITRUM,
      tokensData,
      gasPaymentToken: tokensData[USDT.address]!,
      gasPaymentTokenAmount: ONE_USDT,
      payAmounts: {},
      isGmxAccount: true,
    });
    expect(next).toBe(USDC.address);
  });
});

describe("findNextGasPaymentToken — tokensAllowanceData", () => {
  const MAX_ALLOWANCE = 2n ** 256n - 1n;

  it("rejects a funded candidate that is not approved", () => {
    const tokensData = buildTokensData({ usdcBalance: 100_000_000n, usdtBalance: ONE_USDT, wethBalance: 0n });
    const next = findNextGasPaymentToken({
      chainId: ARBITRUM,
      tokensData,
      gasPaymentToken: tokensData[USDT.address]!,
      gasPaymentTokenAmount: ONE_USDT,
      payAmounts: {},
      isGmxAccount: false,
      tokensAllowanceData: { [USDC.address]: 0n, [WETH.address]: 0n },
    });
    expect(next).toBeUndefined();
  });

  it("rejects a candidate whose allowance is not loaded yet", () => {
    const tokensData = buildTokensData({ usdcBalance: 100_000_000n, usdtBalance: ONE_USDT, wethBalance: 0n });
    const next = findNextGasPaymentToken({
      chainId: ARBITRUM,
      tokensData,
      gasPaymentToken: tokensData[USDT.address]!,
      gasPaymentTokenAmount: ONE_USDT,
      payAmounts: {},
      isGmxAccount: false,
      tokensAllowanceData: {},
    });
    expect(next).toBeUndefined();
  });

  it("rejects an approved candidate that is not funded", () => {
    const tokensData = buildTokensData({ usdcBalance: 1_000_000n, usdtBalance: ONE_USDT, wethBalance: 0n });
    const next = findNextGasPaymentToken({
      chainId: ARBITRUM,
      tokensData,
      gasPaymentToken: tokensData[USDT.address]!,
      gasPaymentTokenAmount: ONE_USDT,
      payAmounts: { [USDC.address]: 3_000_000n },
      isGmxAccount: false,
      tokensAllowanceData: { [USDC.address]: MAX_ALLOWANCE, [WETH.address]: MAX_ALLOWANCE },
    });
    expect(next).toBeUndefined();
  });

  it("accepts a candidate that is both approved and funded", () => {
    const tokensData = buildTokensData({ usdcBalance: 100_000_000n, usdtBalance: ONE_USDT, wethBalance: 0n });
    const next = findNextGasPaymentToken({
      chainId: ARBITRUM,
      tokensData,
      gasPaymentToken: tokensData[USDT.address]!,
      gasPaymentTokenAmount: ONE_USDT,
      payAmounts: {},
      isGmxAccount: false,
      tokensAllowanceData: { [USDC.address]: MAX_ALLOWANCE, [WETH.address]: 0n },
    });
    expect(next).toBe(USDC.address);
  });

  it("requires the candidate to be approved for the pay overlap too", () => {
    const tokensData = buildTokensData({ usdcBalance: 100_000_000n, usdtBalance: ONE_USDT, wethBalance: 0n });
    const params = {
      chainId: ARBITRUM,
      tokensData,
      gasPaymentToken: tokensData[USDT.address]!,
      gasPaymentTokenAmount: ONE_USDT,
      payAmounts: { [USDC.address]: 3_000_000n },
      isGmxAccount: false,
    };

    // 1.3 USDC covers the buffered gas amount but not pay + gas = 4.3 USDC.
    expect(findNextGasPaymentToken({ ...params, tokensAllowanceData: { [USDC.address]: 1_300_000n } })).toBeUndefined();
    expect(findNextGasPaymentToken({ ...params, tokensAllowanceData: { [USDC.address]: 4_300_000n } })).toBe(
      USDC.address
    );
  });
});

describe("getGasPaymentTokenToSwitchTo", () => {
  const MAX_ALLOWANCE = 2n ** 256n - 1n;
  const tokensData = buildTokensData({ usdcBalance: 0n, usdtBalance: 100_000_000n, wethBalance: 10n ** 18n });
  const params = {
    chainId: ARBITRUM,
    tokensData,
    gasPaymentToken: tokensData[USDC.address]!,
    gasPaymentTokenAmount: ONE_USDC,
    payAmounts: {},
    isGmxAccount: false,
    savedGasPaymentTokenAddress: USDC.address,
  };

  it("moves to an approved token with enough balance over an unapproved one", () => {
    expect(
      getGasPaymentTokenToSwitchTo({
        ...params,
        tokensAllowanceData: { [WETH.address]: 0n, [USDT.address]: MAX_ALLOWANCE },
      })
    ).toBe(USDT.address);
  });

  it("falls back to a token with enough balance when none is approved", () => {
    expect(
      getGasPaymentTokenToSwitchTo({ ...params, tokensAllowanceData: { [WETH.address]: 0n, [USDT.address]: 0n } })
    ).toBe(WETH.address);
  });

  it("only moves to an approved token when the fee is already paid with another token than the saved one", () => {
    const fallbackParams = {
      ...params,
      gasPaymentToken: tokensData[WETH.address]!,
      gasPaymentTokenAmount: 10n ** 15n,
    };

    expect(
      getGasPaymentTokenToSwitchTo({ ...fallbackParams, tokensAllowanceData: { [USDT.address]: 0n } })
    ).toBeUndefined();
  });

  it("ignores allowances on GMX Account", () => {
    const gmxTokensData: TokensData = {
      [USDC.address]: makeTokenData(USDC, { gmxAccountBalance: 0n, price: STABLE_PRICE }),
      [USDT.address]: makeTokenData(USDT, { gmxAccountBalance: 100_000_000n, price: STABLE_PRICE }),
      [WETH.address]: makeTokenData(WETH, { gmxAccountBalance: 0n, price: ETH_PRICE }),
    };

    expect(
      getGasPaymentTokenToSwitchTo({
        ...params,
        tokensData: gmxTokensData,
        gasPaymentToken: gmxTokensData[USDC.address]!,
        isGmxAccount: true,
        tokensAllowanceData: {},
      })
    ).toBe(USDT.address);
  });
});

const USD = 10n ** 30n;
const ONE_ETH = 10n ** 18n;
const RELAYER_FEE = ONE_ETH / 10_000n;
const EXECUTION_FEE = ONE_ETH / 10_000n;
const SUBMISSION_GAS_COST = 2_000_000n * 10_000_000n;
const FEE_TOKENS = { USDC: 1n, USDT: 1n, USDG: 1n, WETH: 3_000n };
type FeeTokenSymbol = keyof typeof FEE_TOKENS;
type FeeBalances = Partial<Record<FeeTokenSymbol, bigint>>;

function makeFeeTokensData({
  wallet = {},
  gmxAccount = {},
  walletEth = 0n,
}: {
  wallet?: FeeBalances;
  gmxAccount?: FeeBalances;
  walletEth?: bigint;
}): TokensData {
  const tokens = Object.entries(FEE_TOKENS).map(([symbol, price]) => {
    const token = getTokenBySymbol(ARBITRUM, symbol);
    return {
      ...token,
      prices: { minPrice: price * USD, maxPrice: price * USD },
      walletBalance: wallet[symbol as FeeTokenSymbol] ?? 0n,
      gmxAccountBalance: gmxAccount[symbol as FeeTokenSymbol] ?? 0n,
    };
  });

  return Object.fromEntries([
    ...tokens.map((token) => [token.address, token]),
    [zeroAddress, { address: zeroAddress, walletBalance: walletEth }],
  ]) as unknown as TokensData;
}

function makeFeeExpressParams({
  tokensData,
  symbol,
  isGmxAccount,
  validations,
}: {
  tokensData: TokensData;
  symbol: FeeTokenSymbol;
  isGmxAccount: boolean;
  validations: "valid" | "outOfBalance" | "needsApproval" | "balanceLoading";
}): ExpressTxnParams {
  const gasPaymentToken = tokensData[getTokenBySymbol(ARBITRUM, symbol).address];

  return {
    isGmxAccount,
    gasPaymentParams: {
      gasPaymentToken,
      gasPaymentTokenAddress: gasPaymentToken.address,
      // $0.05 fee
      gasPaymentTokenAmount: (5n * 10n ** BigInt(gasPaymentToken.decimals)) / (100n * FEE_TOKENS[symbol]),
      totalRelayerFeeTokenAmount: RELAYER_FEE,
    },
    gasPaymentValidations: {
      isValid: validations === "valid",
      isOutGasTokenBalance: validations === "outOfBalance",
      needGasPaymentTokenApproval: validations === "needsApproval",
      isGasPaymentTokenBalanceLoaded: validations !== "balanceLoading",
    },
  } as unknown as ExpressTxnParams;
}

describe("close fee payability with any gas payment token TRD-216", () => {
  it.each([
    // the report: empty wallet, the GMX Account holds its fee token
    { balance: "wallet", symbol: "USDC", validations: "outOfBalance", tokens: {}, expected: "cannot" },
    { balance: "gmxAccount", symbol: "USDC", validations: "outOfBalance", tokens: {}, expected: "cannot" },
    {
      balance: "gmxAccount",
      symbol: "USDC",
      validations: "valid",
      tokens: { gmxAccount: { USDC: 589_000_000n } },
      expected: "can",
    },
    // the saved wallet fee token is empty and the fee form switches to USDC
    {
      balance: "wallet",
      symbol: "USDT",
      validations: "outOfBalance",
      tokens: { wallet: { USDC: 31_650_000n } },
      expected: "can",
    },
    // only WETH in the GMX Account
    {
      balance: "gmxAccount",
      symbol: "USDC",
      validations: "outOfBalance",
      tokens: { gmxAccount: { WETH: 27n * 10n ** 15n } },
      expected: "can",
    },
    { balance: "wallet", symbol: "USDC", validations: "outOfBalance", tokens: { walletEth: ONE_ETH }, expected: "can" },
    {
      balance: "wallet",
      symbol: "USDC",
      validations: "needsApproval",
      tokens: { wallet: { USDC: 31_650_000n } },
      expected: "can",
    },
    { balance: "wallet", symbol: "USDC", validations: "balanceLoading", tokens: {}, expected: "unknown" },
    // no wallet estimate: the saved wallet fee token can't pay fees right now
    { balance: "wallet", symbol: undefined, validations: undefined, tokens: {}, expected: "cannot" },
    {
      balance: "wallet",
      symbol: undefined,
      validations: undefined,
      tokens: { wallet: { WETH: 10n ** 15n } },
      expected: "can",
    },
    {
      balance: "wallet",
      symbol: undefined,
      validations: undefined,
      tokens: { walletEth: EXECUTION_FEE + SUBMISSION_GAS_COST },
      expected: "can",
    },
    // 1 wei can't send the close's execution fee as a Classic transaction
    { balance: "wallet", symbol: undefined, validations: undefined, tokens: { walletEth: 1n }, expected: "cannot" },
    // exactly the execution fee leaves nothing for the gas to submit it
    {
      balance: "wallet",
      symbol: undefined,
      validations: undefined,
      tokens: { walletEth: EXECUTION_FEE },
      expected: "cannot",
    },
    // the node refuses the gas estimate: the balance can't cover value plus gas
    {
      balance: "wallet",
      symbol: undefined,
      validations: undefined,
      tokens: { walletEth: ONE_ETH },
      classicTxnCost: { isInsufficientFunds: true },
      expected: "cannot",
    },
    // the submission gas isn't estimated yet
    {
      balance: "wallet",
      symbol: undefined,
      validations: undefined,
      tokens: { walletEth: ONE_ETH },
      classicTxnCost: undefined,
      expected: "unknown",
    },
  ] as const)("$balance with $symbol fee token ($validations) and $tokens: $expected", (row) => {
    const { balance, symbol, validations, tokens, expected } = row;
    const isGmxAccount = balance === "gmxAccount";
    const tokensData = makeFeeTokensData(tokens);

    expect(
      getFeeBalancePayabilityWithAnyGasToken({
        chainId: ARBITRUM,
        isGmxAccount,
        expressParams:
          symbol && validations ? makeFeeExpressParams({ tokensData, symbol, isGmxAccount, validations }) : undefined,
        tokensData,
        payAmounts: {},
        unavailableTokenAddresses: [],
        classicExecutionFeeAmount: EXECUTION_FEE,
        classicTxnCost: "classicTxnCost" in row ? row.classicTxnCost : { cost: EXECUTION_FEE + SUBMISSION_GAS_COST },
      })
    ).toBe(expected);
  });
});
