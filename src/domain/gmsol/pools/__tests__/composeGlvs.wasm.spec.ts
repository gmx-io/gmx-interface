import type * as GmsolSdk from "@gmsol-labs/gmsol-sdk";
import * as bindings from "@gmsol-labs/gmsol-sdk/index_bg.js";
import { address, compileTransaction, getAddressEncoder, getTransactionEncoder, type Instruction } from "@solana/kit";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, expect, it, vi } from "vitest";

import { GMSOL_MARKETS } from "config/gmsol/markets";
import { getGlvDisplayName, getIsPoolClosed } from "domain/synthetics/markets/utils";
import type { TokensData } from "sdk/utils/tokens/types";

import { decodeGmsolTransaction } from "../../transactions/validateTransaction";
import { buildGmsolLiquidityTransactions } from "../buildLiquidityTransactions";
import { composeGmsolGlvs } from "../composeGlvs";
import { decodeGmsolGlv } from "../decodeGlv";
import { getGmsolPoolSellable } from "../getPoolSellable";
import { getGmsolPoolPrices } from "../marketTokenPricing";
import { prepareGmsolLiquidityTransactions } from "../prepareLiquidityTransactions";
import { getGmsolShiftTargets } from "../shiftMarkets";
import { simulateGmsolLiquidity } from "../simulateLiquidity";
import { validateGmsolLiquidityPlan, type GmsolLiquidityPlan } from "../validateLiquidityTransactions";
import fixture from "./fixtures/glvValuation.json";

const rpcSources = vi.hoisted(() => ({
  balance: 1000000000n,
  genesis: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
  tokens: {} as Record<string, { owner: string; executable: boolean; lamports: bigint; data: [string, string] }>,
  fee: 5000n as bigint | null,
}));
vi.mock("lib/solana/rpc", () => ({
  getSolanaRpc: () => ({
    getMultipleAccounts: (keys: string[], options: { minContextSlot: bigint }) => ({
      send: async () => {
        if (options.minContextSlot !== 123n) throw new Error("Missing reviewed slot floor");
        return {
          context: { slot: 123n },
          value: keys.map((key, index) =>
            index === 0
              ? {
                  owner: "11111111111111111111111111111111",
                  executable: false,
                  lamports: rpcSources.balance,
                  data: ["", "base64"],
                }
              : rpcSources.tokens[key] ?? null
          ),
        };
      },
    }),
    getGenesisHash: () => ({ send: async () => rpcSources.genesis }),
    getLatestBlockhash: () => ({
      send: async () => ({
        context: { slot: 123n },
        value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 456n },
      }),
    }),
    getMinimumBalanceForRentExemption: (size: bigint) => ({ send: async () => 1234n + size * 100n }),
    getFeeForMessage: (_: unknown, options: { minContextSlot: bigint }) => ({
      send: async () => {
        if (options.minContextSlot !== 123n) throw new Error("Missing reviewed fee slot floor");
        return { value: rpcSources.fee };
      },
    }),
  }),
}));

const sdk = bindings as typeof GmsolSdk & { __wbg_set_wasm: (exports: WebAssembly.Exports) => void };
beforeAll(async () => {
  const { instance } = await WebAssembly.instantiate(readFileSync(resolve("vendor/gmsol-sdk/index_bg.wasm")), {
    "./index_bg.js": bindings,
  });
  sdk.__wbg_set_wasm(instance.exports);
  (instance.exports.__wbindgen_start as () => void)();
});
afterEach(() => vi.useRealTimers());

function input() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(fixture.now);
  const glvs = fixture.glvs.map((glv) => ({
    ...decodeGmsolGlv(glv.data, glv.address),
    name: glv.name,
    supply: BigInt(glv.supply),
    decimals: glv.decimals,
  }));
  const pools = {
    mints: Object.fromEntries(
      fixture.constituents.map((pool) => [pool.address, { supply: BigInt(pool.supply), decimals: pool.decimals }])
    ),
    marketAccounts: Object.fromEntries(fixture.constituents.map((pool) => [pool.address, pool.data])),
  };
  const tokensData: TokensData = Object.fromEntries(
    Object.entries(fixture.tokensData).map(([address, token]) => [
      address,
      {
        ...token,
        prices: { minPrice: BigInt(token.prices.minPrice), maxPrice: BigInt(token.prices.maxPrice) },
      },
    ])
  );
  return { sdk, pools, glvs, tokensData, virtualInventories: fixture.virtualInventories };
}

it("reads GM and GLV sellable capacities from real pinned WASM accounts without consuming the next preview", () => {
  const sources = input();
  const addresses = [
    ...sources.glvs.map((glv) => glv.address),
    ...sources.glvs[0].markets.map((market) => market.address),
  ];
  for (const address of addresses) {
    const capacity = getGmsolPoolSellable(sources, address);
    expect(capacity.totalAmount).toBeGreaterThanOrEqual(0n);
    expect(capacity.totalUsd).toBeGreaterThanOrEqual(0n);
    expect(getGmsolPoolSellable(sources, address)).toEqual(capacity);
  }
  expect(Object.keys(composeGmsolGlvs(sources))).toHaveLength(2);
});

it("values real GLV accounts with all constituent prices registered and matches a sum of individual GM models", () => {
  const args = input();
  const values = composeGmsolGlvs(args);
  for (const glv of args.glvs) {
    const value = values[glv.address];
    expect(value.glvToken.decimals).toBe(9);
    expect(value.glvToken.totalSupply).toBe(glv.supply);
    expect(value.glvToken.walletBalance).toBeUndefined();
    expect(getGlvDisplayName(value)).toBe("GLV");
    expect(value.marketAddresses).toEqual(glv.markets.map((market) => market.address));
    expect(getIsPoolClosed({}, value)).toBe(false);
    expect(getIsPoolClosed({ [glv.markets[0].address]: true }, value)).toBe(true);
    for (const maximize of [false, true]) {
      let total = 0n;
      let roundingBound = 0n;
      for (const pool of glv.markets) {
        const market = sdk.Market.decode_from_base64(args.pools.marketAccounts[pool.address]);
        const model = market.to_model(args.pools.mints[pool.address].supply);
        try {
          const prices = getGmsolPoolPrices(
            GMSOL_MARKETS.find((entry) => entry.marketTokenAddress === pool.address)!,
            args.tokensData
          );
          const price = model.market_token_price({ prices, pnl_factor: "max_after_deposit", maximize });
          total += (price * pool.balance) / 10n ** 9n;
          // The individual whole-GM price is truncated before multiplication;
          // the GLV simulator multiplies the full pool value before dividing by supply.
          roundingBound += pool.balance / 10n ** 9n + 2n;
        } finally {
          model.free();
          market.free();
        }
      }
      // Two independently composed SDK paths: GLV simulator vs per-market LP models.
      // This checks graph population and LP cap selection; it is not a native view or transaction acceptance.
      const observed = maximize ? value.poolValueMax : value.poolValueMin;
      const difference = observed - total * 10n ** 10n;
      expect(difference < 0n ? -difference : difference).toBeLessThan(roundingBound * 10n ** 10n);
    }
  }
});

it("rejects incomplete constituents and can compose again after failure without consuming WASM handles", () => {
  const args = input();
  const address = args.glvs[0].markets[0].address;
  const original = args.pools.marketAccounts[address];
  delete args.pools.marketAccounts[address];
  expect(() => composeGmsolGlvs(args)).toThrow(/constituent is unavailable/);
  args.pools.marketAccounts[address] = original;
  const glvAddress = args.glvs[0].address;
  const result = composeGmsolGlvs(args);
  expect(composeGmsolGlvs(args)[glvAddress].glvToken.prices).toEqual(result[glvAddress].glvToken.prices);
});

it.each([false, true])(
  "simulates GM deposits and withdrawals from real accounts without accumulating previous previews: GLV=%s",
  async (withGlv) => {
    const sources = input();
    const glv = sources.glvs[0];
    const marketAddress = glv.markets.find((market) => market.isDepositAllowed)!.address;
    const market = GMSOL_MARKETS.find((entry) => entry.marketTokenAddress === marketAddress)!;
    const params = {
      marketAddress,
      glvAddress: withGlv ? glv.address : undefined,
      slippageBps: 100n,
      operation: "deposit" as const,
      longAmount: 0n,
      shortAmount: 100n * 10n ** BigInt(sources.tokensData[market.shortTokenAddress].decimals),
    };
    const deposit = simulateGmsolLiquidity(sources, params);
    expect(deposit.outputAmount).toBeGreaterThan(0n);
    expect(deposit.kind).toBe(withGlv ? "glvDeposit" : "deposit");
    if (deposit.kind !== "deposit" && deposit.kind !== "glvDeposit") throw new Error("Expected deposit");
    expect(deposit.params.min_receive_amount).toBe((deposit.outputAmount! * 99n) / 100n);
    expect(simulateGmsolLiquidity(sources, params)).toEqual(deposit);
    const unsigned = buildGmsolLiquidityTransactions({
      sdk,
      quote: deposit,
      owner: "CTDLvGGXnoxvqLyTpGzdGLg9pD6JexKxKXSV8tqqo8bN",
      recentBlockhash: "11111111111111111111111111111111",
    });
    expect(unsigned.length).toBeLessThanOrEqual(1232);
    await validateGmsolLiquidityPlan({
      owner: "CTDLvGGXnoxvqLyTpGzdGLg9pD6JexKxKXSV8tqqo8bN",
      recentBlockhash: "11111111111111111111111111111111",
      quote: deposit,
      transaction: unsigned,
    });
    const withdrawal = simulateGmsolLiquidity(sources, {
      marketAddress,
      glvAddress: params.glvAddress,
      slippageBps: 100n,
      operation: "withdrawal",
      tokenAmount: 10n ** 9n,
    });
    expect(withdrawal.kind).toBe(withGlv ? "glvWithdrawal" : "withdrawal");
    expect(withdrawal.longOutputAmount + withdrawal.shortOutputAmount).toBeGreaterThan(0n);
    if (withdrawal.kind !== "withdrawal" && withdrawal.kind !== "glvWithdrawal") throw new Error("Expected withdrawal");
    expect(withdrawal.params.min_long_receive_amount).toBe((withdrawal.longOutputAmount * 99n) / 100n);
    expect(withdrawal.params.min_short_receive_amount).toBe((withdrawal.shortOutputAmount * 99n) / 100n);
    const withdrawalTransaction = buildGmsolLiquidityTransactions({
      sdk,
      quote: withdrawal,
      owner: "CTDLvGGXnoxvqLyTpGzdGLg9pD6JexKxKXSV8tqqo8bN",
      recentBlockhash: "11111111111111111111111111111111",
    });
    await validateGmsolLiquidityPlan({
      owner: "CTDLvGGXnoxvqLyTpGzdGLg9pD6JexKxKXSV8tqqo8bN",
      recentBlockhash: "11111111111111111111111111111111",
      quote: withdrawal,
      transaction: withdrawalTransaction,
    });
  }
);

it("validates liquidity request amounts and membership before running the SDK", () => {
  const sources = input();
  const request = {
    marketAddress: sources.glvs[0].markets[0].address,
    slippageBps: 50n,
    operation: "withdrawal" as const,
    tokenAmount: 1n,
  };
  expect(() => simulateGmsolLiquidity(sources, { ...request, tokenAmount: -1n })).toThrow(/amount/);
  expect(() => simulateGmsolLiquidity(sources, { ...request, tokenAmount: 1n << 64n })).toThrow(/amount/);
  expect(() => simulateGmsolLiquidity(sources, { ...request, tokenAmount: 0n })).toThrow(/amount/);
  expect(() => simulateGmsolLiquidity(sources, { ...request, slippageBps: 10000n })).toThrow(/slippage/);
  expect(() => simulateGmsolLiquidity(sources, { ...request, glvAddress: "unknown" })).toThrow(/GLV is unavailable/);
});

it.each(["empty", "emptyGroup", "multipleGroups", "multipleTransactions"])(
  "rejects unsupported SDK transaction output before funding or signing: %s",
  async (shape) => {
    const sources = input();
    const quote = simulateGmsolLiquidity(sources, {
      operation: "deposit",
      marketAddress: sources.glvs[0].markets.find((market) => market.isDepositAllowed)!.address,
      longAmount: 0n,
      shortAmount: 1000000n,
      slippageBps: 100n,
    });
    const args = { sdk, quote, owner: "CTDLvGGXnoxvqLyTpGzdGLg9pD6JexKxKXSV8tqqo8bN" };
    const free = vi.fn();
    const transaction = buildGmsolLiquidityTransactions({
      ...args,
      recentBlockhash: "11111111111111111111111111111111",
    });
    const groups =
      shape === "empty"
        ? []
        : shape === "emptyGroup"
          ? [[]]
          : shape === "multipleGroups"
            ? [[transaction], [transaction]]
            : [[transaction, transaction]];
    const unsupportedSdk = {
      ...sdk,
      create_deposits: () => ({ serialize: () => groups, free }),
    } as unknown as typeof GmsolSdk;
    await expect(prepareGmsolLiquidityTransactions({ ...args, sdk: unsupportedSdk })).rejects.toThrow(
      "Expected exactly one Solana liquidity transaction"
    );
    expect(free).toHaveBeenCalledOnce();
  }
);

function mutateRequest(plan: GmsolLiquidityPlan, mutate: (ix: Instruction) => Instruction): GmsolLiquidityPlan {
  const decoded = decodeGmsolTransaction(Uint8Array.from(plan.transaction), {
    ...plan,
    lookupTables: {},
    lastValidBlockHeight: 0n,
  });
  const instructions = (decoded.message.instructions as readonly Instruction[]).map((ix) => {
    if (ix.programAddress !== "Gmso1uvJnLbawvw7yezdfCDcPydwW2s2iqG3w6MDucLo" || ix.data?.length === 8) return ix;
    return mutate(ix);
  });
  const transaction = compileTransaction({ ...decoded.message, instructions });
  return { ...plan, transaction: Array.from(getTransactionEncoder().encode(transaction) as unknown as Uint8Array) };
}

it("rejects altered amounts, receivers, blockhashes and extra liquidity requests from real SDK transactions", async () => {
  const sources = input();
  const marketAddress = sources.glvs[0].markets.find((market) => market.isDepositAllowed)!.address;
  const quote = simulateGmsolLiquidity(sources, {
    operation: "deposit",
    marketAddress,
    longAmount: 0n,
    shortAmount: 1000000n,
    slippageBps: 100n,
  });
  const base = {
    sdk,
    quote,
    owner: "CTDLvGGXnoxvqLyTpGzdGLg9pD6JexKxKXSV8tqqo8bN",
    recentBlockhash: "11111111111111111111111111111111",
  };
  const plan: GmsolLiquidityPlan = { ...base, transaction: buildGmsolLiquidityTransactions(base) };
  await validateGmsolLiquidityPlan(plan);
  await expect(validateGmsolLiquidityPlan({ ...plan, owner: marketAddress })).rejects.toThrow(/fee payer/);
  await expect(validateGmsolLiquidityPlan({ ...plan, recentBlockhash: marketAddress })).rejects.toThrow(/blockhash/);
  const changedAmount = mutateRequest(plan, (ix) => {
    const data = Uint8Array.from(ix.data as unknown as Uint8Array);
    data[58] ^= 1; // Short input amount, after discriminator, nonce, fee and swap lengths.
    return { ...ix, data };
  });
  await expect(validateGmsolLiquidityPlan(changedAmount)).rejects.toThrow(/amount/);
  const changedReceiver = mutateRequest(plan, (ix) => ({
    ...ix,
    accounts: ix.accounts!.map((account, index) =>
      index === 1 ? { ...account, address: ix.accounts![3].address, role: 1 } : account
    ),
  }));
  await expect(validateGmsolLiquidityPlan(changedReceiver)).rejects.toThrow(/receiver/);
  const decoded = decodeGmsolTransaction(Uint8Array.from(plan.transaction), {
    ...plan,
    lookupTables: {},
    lastValidBlockHeight: 0n,
  });
  const extraTransfer: Instruction = {
    programAddress: address("11111111111111111111111111111111"),
    accounts: [
      { address: address(plan.owner), role: 3 },
      { address: address(marketAddress), role: 1 },
    ],
    data: Uint8Array.of(2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0),
  };
  const transferred = compileTransaction({
    ...decoded.message,
    instructions: [...decoded.message.instructions, extraTransfer],
  });
  const extraPlan = {
    ...plan,
    transaction: Array.from(getTransactionEncoder().encode(transferred) as unknown as Uint8Array),
  };
  await expect(validateGmsolLiquidityPlan(extraPlan)).rejects.toThrow(/SOL transfer/);
  const request = decoded.message.instructions.find(
    (ix) => ix.programAddress === "Gmso1uvJnLbawvw7yezdfCDcPydwW2s2iqG3w6MDucLo" && ix.data?.length !== 8
  )!;
  const duplicate = compileTransaction({
    ...decoded.message,
    instructions: [...decoded.message.instructions, request],
  });
  await expect(
    validateGmsolLiquidityPlan({
      ...plan,
      transaction: Array.from(getTransactionEncoder().encode(duplicate) as unknown as Uint8Array),
    })
  ).rejects.toThrow(/exactly one/);
});

it("validates native SOL wrapping against the requested collateral amount", async () => {
  const sources = input();
  const market = GMSOL_MARKETS.find(
    (entry) =>
      entry.longTokenAddress === "So11111111111111111111111111111111111111112" &&
      sources.glvs[0].markets.some((member) => member.address === entry.marketTokenAddress)
  )!;
  const quote = simulateGmsolLiquidity(sources, {
    operation: "deposit",
    marketAddress: market.marketTokenAddress,
    longAmount: 1000000000n,
    payWithNativeSol: true,
    shortAmount: 0n,
    slippageBps: 100n,
  });
  const base = {
    sdk,
    quote,
    owner: "CTDLvGGXnoxvqLyTpGzdGLg9pD6JexKxKXSV8tqqo8bN",
    recentBlockhash: "11111111111111111111111111111111",
  };
  expect(
    (await validateGmsolLiquidityPlan({ ...base, transaction: buildGmsolLiquidityTransactions(base) })).wrapLamports
  ).toBe(1000000000n);
  const wrapped = { ...base, quote: { ...quote, payWithNativeSol: false } };
  const validated = await validateGmsolLiquidityPlan({
    ...wrapped,
    transaction: buildGmsolLiquidityTransactions(wrapped),
  });
  expect(validated.wrapLamports).toBe(0n);
  expect(validated.tokenSpends).toEqual([
    expect.objectContaining({ mint: market.longTokenAddress, amount: 1000000000n }),
  ]);
});

it.each(["deposit", "nativeDeposit", "shift"] as const)(
  "requires enough native SOL for network fees, keeper execution, new accounts and retained wallet rent: %s",
  async (operation) => {
    const sources = input();
    const marketAddress = sources.glvs[0].markets.find((market) => market.isDepositAllowed)!.address;
    const quote = simulateGmsolLiquidity(sources, {
      operation: "deposit",
      marketAddress,
      longAmount: operation === "nativeDeposit" ? 1000000n : 0n,
      shortAmount: operation === "nativeDeposit" ? 0n : 1000000n,
      payWithNativeSol: operation === "nativeDeposit",
      slippageBps: 100n,
    });
    const shiftTarget = getGmsolShiftTargets(marketAddress).find(
      (target) => sources.pools.marketAccounts[target.marketTokenAddress]
    )!;
    const selectedQuote =
      operation === "shift"
        ? simulateGmsolLiquidity(sources, {
            operation: "shift",
            marketAddress,
            toMarketAddress: shiftTarget.marketTokenAddress,
            tokenAmount: 50000000n,
            slippageBps: 100n,
          })
        : quote;
    const args = { sdk, quote: selectedQuote, owner: "CTDLvGGXnoxvqLyTpGzdGLg9pD6JexKxKXSV8tqqo8bN" };
    const planned = await validateGmsolLiquidityPlan({
      ...args,
      recentBlockhash: "11111111111111111111111111111111",
      transaction: buildGmsolLiquidityTransactions({ ...args, recentBlockhash: "11111111111111111111111111111111" }),
    });
    for (const spend of planned.tokenSpends) {
      const bytes = new Uint8Array(165);
      bytes.set(Array.from(getAddressEncoder().encode(address(spend.mint)) as unknown as Uint8Array), 0);
      bytes.set(Array.from(getAddressEncoder().encode(address(args.owner)) as unknown as Uint8Array), 32);
      new DataView(bytes.buffer).setBigUint64(64, spend.amount, true);
      bytes[108] = 1;
      rpcSources.tokens[spend.address] = {
        owner: spend.program,
        executable: false,
        lamports: 10000000n,
        data: [btoa(String.fromCharCode(...bytes)), "base64"],
      };
    }
    rpcSources.balance = 1000000000n;
    const prepared = await prepareGmsolLiquidityTransactions(args);
    expect(prepared.funding.requiredLamports).toBe(
      prepared.funding.walletRent +
        prepared.funding.rentLamports +
        5000n +
        200000n +
        (operation === "nativeDeposit" ? 1000000n : 0n)
    );
    expect(prepared.funding.rentLamports).toBeGreaterThan(0n);
    rpcSources.balance = prepared.funding.requiredLamports;
    await expect(prepareGmsolLiquidityTransactions(args)).resolves.toBeDefined();
    rpcSources.balance -= 1n;
    await expect(prepareGmsolLiquidityTransactions(args)).rejects.toThrow(/Insufficient SOL/);
    rpcSources.balance = 1000000000n;
    const fundedTokens = rpcSources.tokens;
    rpcSources.tokens = {};
    if (planned.tokenSpends.length)
      await expect(prepareGmsolLiquidityTransactions(args)).rejects.toThrow(/token balance/);
    else await expect(prepareGmsolLiquidityTransactions(args)).resolves.toBeDefined();
    rpcSources.tokens = fundedTokens;
    rpcSources.fee = null;
    await expect(prepareGmsolLiquidityTransactions(args)).rejects.toThrow(/blockhash expired/);
    rpcSources.fee = 5000n;
    rpcSources.genesis = "wrong-network";
    await expect(prepareGmsolLiquidityTransactions(args)).rejects.toThrow(/Mainnet/);
    rpcSources.genesis = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
  }
);

it.each([0, 1])(
  "quotes compatible GM shifts and rejects changed bounds, destinations and collateral pairs: group %s",
  async (group) => {
    const sources = input();
    const from = sources.glvs[group].markets.find((market) => market.isDepositAllowed)!.address;
    const targets = getGmsolShiftTargets(from).filter(
      (target) => sources.pools.marketAccounts[target.marketTokenAddress]
    );
    expect(targets.length).toBeGreaterThan(0);
    for (const target of targets.slice(0, 2)) {
      const request = {
        operation: "shift" as const,
        marketAddress: from,
        toMarketAddress: target.marketTokenAddress,
        tokenAmount: 1000000000n,
        slippageBps: 100n,
      };
      const quote = simulateGmsolLiquidity(sources, request);
      if (quote.kind !== "shift") throw new Error("Expected shift");
      expect(quote.outputAmount).toBeGreaterThan(0n);
      expect(quote.params.min_to_market_token_amount).toBe((quote.outputAmount! * 99n) / 100n);
      expect(simulateGmsolLiquidity(sources, request)).toEqual(quote);
      const base = {
        sdk,
        quote,
        owner: "CTDLvGGXnoxvqLyTpGzdGLg9pD6JexKxKXSV8tqqo8bN",
        recentBlockhash: "11111111111111111111111111111111",
      };
      const plan = { ...base, transaction: buildGmsolLiquidityTransactions(base) };
      const validated = await validateGmsolLiquidityPlan(plan);
      expect(validated.tokenSpends).toEqual([expect.objectContaining({ mint: from, amount: request.tokenAmount })]);
      expect(validated.executionLamports).toBe(200000n);
      expect(validated.wrapLamports).toBe(0n);
      for (const offset of [48, 56]) {
        const changed = mutateRequest(plan, (ix) => {
          const data = Uint8Array.from(ix.data as unknown as Uint8Array);
          data[offset] ^= 1;
          return { ...ix, data };
        });
        await expect(validateGmsolLiquidityPlan(changed)).rejects.toThrow(/amount or slippage/);
      }
      const redirected = mutateRequest(plan, (ix) => ({
        ...ix,
        accounts: ix.accounts!.map((account, index) =>
          index === 7 ? { ...account, address: address(from) } : account
        ),
      }));
      await expect(validateGmsolLiquidityPlan(redirected)).rejects.toThrow(/to_market_token/);
      for (const toMarketAddress of [
        from,
        GMSOL_MARKETS.find((market) => market.longTokenAddress !== targets[0].longTokenAddress)!.marketTokenAddress,
      ])
        expect(() => simulateGmsolLiquidity(sources, { ...request, toMarketAddress })).toThrow(/shift target/);
    }
  }
);

it("rejects zero protected output for deposits and single/two-sided withdrawals TRD-116", () => {
  const sources = input();
  const marketAddress = sources.glvs[0].markets.find((member) => member.isDepositAllowed)!.address;
  for (const glvAddress of [undefined, sources.glvs[0].address]) {
    expect(() =>
      simulateGmsolLiquidity(sources, {
        operation: "withdrawal",
        marketAddress,
        glvAddress,
        tokenAmount: 1n,
        slippageBps: 100n,
      })
    ).toThrow(/output is too small/);
  }
  for (const amount of [1n, 2n]) {
    expect(() =>
      simulateGmsolLiquidity(sources, {
        operation: "deposit",
        marketAddress,
        glvAddress: sources.glvs[0].address,
        marketTokenAmount: amount,
        longAmount: 0n,
        shortAmount: 0n,
        slippageBps: 9999n,
      })
    ).toThrow(/output is too small/);
  }
  const valid = simulateGmsolLiquidity(sources, {
    operation: "deposit",
    marketAddress,
    glvAddress: sources.glvs[0].address,
    marketTokenAmount: 1000000000n,
    longAmount: 0n,
    shortAmount: 0n,
    slippageBps: 100n,
  });
  expect(valid.outputAmount).toBeGreaterThan(0n);
});

it("checks the GLV constituent post-deposit amount and exact value caps TRD-116", () => {
  const sources = input();
  const original = sources.glvs[0];
  const index = original.markets.findIndex((member) => member.isDepositAllowed);
  const member = original.markets[index];
  const amount = 1000000000n;
  const request = {
    operation: "deposit" as const,
    marketAddress: member.address,
    glvAddress: original.address,
    marketTokenAmount: amount,
    longAmount: 0n,
    shortAmount: 0n,
    slippageBps: 100n,
  };
  const withCaps = (maxAmount: bigint, maxValue: bigint) => {
    const bytes = Uint8Array.from(Buffer.from(original.data, "base64"));
    const view = new DataView(bytes.buffer);
    // Fixed protocol GlvMarketConfig: amount u64 at +32, value u128 at +48.
    view.setBigUint64(456 + index * 80 + 32, maxAmount, true);
    view.setBigUint64(456 + index * 80 + 48, maxValue & ((1n << 64n) - 1n), true);
    view.setBigUint64(456 + index * 80 + 56, maxValue >> 64n, true);
    sources.glvs = [{ ...original, ...decodeGmsolGlv(Buffer.from(bytes).toString("base64"), original.address) }];
  };
  for (const [maxAmount, maxValue, allowed] of [
    [0n, 0n, true],
    [member.balance + amount, 0n, true],
    [member.balance + amount - 1n, 0n, false],
    [member.balance, 0n, false],
    [0n, 1n, false],
    [0n, 10n ** 35n, true],
  ] as const) {
    withCaps(maxAmount, maxValue);
    if (allowed) expect(simulateGmsolLiquidity(sources, request).outputAmount).toBeGreaterThan(0n);
    else expect(() => simulateGmsolLiquidity(sources, request)).toThrow(/capacity/);
  }
  // Independent SDK valuation path: a fixed account view holding only the
  // post-deposit member balance. GM-as-pay does not mutate the underlying pool.
  const valueBytes = Uint8Array.from(Buffer.from(original.data, "base64"));
  const valueView = new DataView(valueBytes.buffer);
  original.markets.forEach((_, i) =>
    valueView.setBigUint64(456 + i * 80 + 64, i === index ? member.balance + amount : 0n, true)
  );
  const valueGlv = { ...original, ...decodeGmsolGlv(Buffer.from(valueBytes).toString("base64"), original.address) };
  const exactCap = composeGmsolGlvs({ ...sources, glvs: [valueGlv] })[original.address].poolValueMax / 10n ** 10n;
  withCaps(0n, exactCap);
  expect(simulateGmsolLiquidity(sources, request).outputAmount).toBeGreaterThan(0n);
  withCaps(0n, exactCap - 1n);
  expect(() => simulateGmsolLiquidity(sources, request)).toThrow(/capacity/);
  withCaps(member.balance, 0n);
  expect(() => simulateGmsolLiquidity(sources, { ...request, marketTokenAmount: 0n, shortAmount: 1000000n })).toThrow(
    /capacity/
  );
});

it("rejects disabled raw Shift source and target accounts while preserving withdrawal TRD-116", () => {
  const sources = input();
  const marketAddress = sources.glvs[0].markets.find((entry) => entry.isDepositAllowed)!.address;
  const toMarketAddress = getGmsolShiftTargets(marketAddress).find(
    (entry) => sources.pools.marketAccounts[entry.marketTokenAddress]
  )!.marketTokenAddress;
  const request = {
    operation: "shift" as const,
    marketAddress,
    toMarketAddress,
    tokenAmount: 50000000n,
    slippageBps: 100n,
  };
  for (const key of [marketAddress, toMarketAddress]) {
    expect(simulateGmsolLiquidity(sources, request).outputAmount).toBeGreaterThan(0n);
    const original = sources.pools.marketAccounts[key];
    const bytes = Buffer.from(original, "base64");
    // Fixed Rust MarketFlag::Enabled is bit zero at account byte 10.
    bytes[10] &= ~1;
    sources.pools.marketAccounts[key] = bytes.toString("base64");
    expect.soft(() => simulateGmsolLiquidity(sources, request)).toThrow(/disabled/);
    const withdrawal = simulateGmsolLiquidity(sources, {
      operation: "withdrawal",
      marketAddress: key,
      tokenAmount: request.tokenAmount,
      slippageBps: 100n,
    });
    expect(withdrawal.longOutputAmount + withdrawal.shortOutputAmount).toBeGreaterThan(0n);
    sources.pools.marketAccounts[key] = original;
    expect(simulateGmsolLiquidity(sources, request).outputAmount).toBeGreaterThan(0n);
  }
});
