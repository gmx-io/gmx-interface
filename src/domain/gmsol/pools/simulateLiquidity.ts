import type {
  CreateDepositParamsJs,
  CreateGlvDepositParamsJs,
  CreateGlvWithdrawalParamsJs,
  CreateWithdrawalParamsJs,
  CreateShiftParamsJs,
} from "@gmsol-labs/gmsol-sdk";
import { t } from "@lingui/macro";

import { BASIS_POINTS_DIVISOR_BIGINT } from "config/factors";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import { bigMath } from "sdk/utils/bigmath";
import { U64_MAX } from "sdk/utils/gmsol/units";

import { createGmsolPoolSimulator, type GmsolPoolSimulatorInput } from "./createPoolSimulator";
import { getGmsolGlvConstituentValuationData } from "./decodeGlv";
import { decodeGmsolDepositReport, decodeGmsolWithdrawalReport } from "./decodeLiquidityReport";
import { getGmsolDepositDisplayImpact } from "./liquidityPriceImpact";
import { getGmsolShiftTargets } from "./shiftMarkets";

export type GmsolLiquidityInput = {
  marketAddress: string;
  glvAddress?: string;
  slippageBps: bigint;
  payWithNativeSol?: boolean;
  receiveNativeSol?: boolean;
} & (
  | { operation: "deposit"; longAmount: bigint; shortAmount: bigint; marketTokenAmount?: bigint }
  | { operation: "withdrawal"; tokenAmount: bigint }
  | { operation: "shift"; tokenAmount: bigint; toMarketAddress: string }
);

type QuoteDetails = {
  payWithNativeSol?: boolean;
  outputAmount: bigint | undefined;
  longOutputAmount: bigint;
  shortOutputAmount: bigint;
  longTokenFee: bigint;
  shortTokenFee: bigint;
  priceImpactUsd20: bigint | undefined;
  displayPriceImpactUsd20?: bigint;
};
export type GmsolLiquidityQuote = QuoteDetails &
  (
    | { kind: "shift"; params: CreateShiftParamsJs }
    | { kind: "deposit"; params: CreateDepositParamsJs }
    | { kind: "withdrawal"; params: CreateWithdrawalParamsJs }
    | { kind: "glvDeposit"; params: CreateGlvDepositParamsJs }
    | { kind: "glvWithdrawal"; params: CreateGlvWithdrawalParamsJs }
  );
function validateAmount(amount: bigint) {
  if (amount < 0n || amount > U64_MAX) throw new Error("Invalid Solana liquidity amount");
}

export function simulateGmsolLiquidity(
  sources: GmsolPoolSimulatorInput,
  input: GmsolLiquidityInput
): GmsolLiquidityQuote {
  const market = GMSOL_MARKETS.find((entry) => entry.marketTokenAddress === input.marketAddress);
  if (!market) throw new Error("Unsupported Solana liquidity market");
  if (input.slippageBps < 0n || input.slippageBps >= BASIS_POINTS_DIVISOR_BIGINT)
    throw new Error("Invalid Solana liquidity slippage");
  const minimum = (amount: bigint) =>
    bigMath.mulDiv(amount, BASIS_POINTS_DIVISOR_BIGINT - input.slippageBps, BASIS_POINTS_DIVISOR_BIGINT);
  const requireOutput = (...amounts: bigint[]) => {
    if (amounts.some((amount) => amount < 0n || amount > U64_MAX) || amounts.every((amount) => minimum(amount) === 0n))
      throw new Error("Solana liquidity output is too small");
  };
  const glv = input.glvAddress ? sources.glvs?.find((entry) => entry.address === input.glvAddress) : undefined;
  if (input.glvAddress && !glv) throw new Error("Solana GLV is unavailable");
  const constituent = glv?.markets.find((entry) => entry.address === input.marketAddress);
  if (glv && !constituent) throw new Error("Market does not belong to the Solana GLV");
  if (input.operation === "deposit") {
    for (const amount of [input.longAmount, input.shortAmount, input.marketTokenAmount ?? 0n]) validateAmount(amount);
    if (input.longAmount + input.shortAmount + (input.marketTokenAmount ?? 0n) === 0n)
      throw new Error("Enter an amount");
    if ((input.marketTokenAmount ?? 0n) > 0n && (!glv || input.longAmount > 0n || input.shortAmount > 0n)) {
      throw new Error("Invalid Solana GM token deposit");
    }
    if (constituent && !constituent.isDepositAllowed) throw new Error("Solana GLV constituent deposits are disabled");
  } else {
    validateAmount(input.tokenAmount);
    if (input.tokenAmount === 0n) throw new Error("Enter an amount");
  }
  if (
    input.operation === "shift" &&
    (input.glvAddress ||
      !getGmsolShiftTargets(input.marketAddress).some((target) => target.marketTokenAddress === input.toMarketAddress))
  )
    throw new Error(t`Unsupported Solana shift target`);
  if (input.operation === "deposit" || input.operation === "shift") {
    // Market v0.11.0 (7fe4008292ff): Enabled is bit zero after discriminator/version/bump.
    // CreateShiftOperation validates both markets; the SDK model omits this guard.
    const marketAddresses =
      input.operation === "shift" ? [input.marketAddress, input.toMarketAddress] : [input.marketAddress];
    for (const marketAddress of marketAddresses) {
      const MARKET_FLAGS_OFFSET = 10;
      const MARKET_ENABLED = 1;
      const data = sources.pools.marketAccounts[marketAddress];
      if (!data) throw new Error("Solana pool account is unavailable");
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      if (bytes.length <= MARKET_FLAGS_OFFSET || (bytes[MARKET_FLAGS_OFFSET] & MARKET_ENABLED) === 0)
        throw new Error("Solana pool deposits or shifts are disabled");
    }
  }
  const simulator = createGmsolPoolSimulator({
    ...sources,
    glvs: glv ? [glv] : [],
    marketAddresses: input.operation === "shift" ? [input.marketAddress, input.toMarketAddress] : [input.marketAddress],
  });
  const displayImpact = (report: string, address: string) =>
    getGmsolDepositDisplayImpact(report, sources.pools.marketAccounts[address], sources.pools.mints[address].supply);
  try {
    if (input.operation === "shift") {
      const params: CreateShiftParamsJs = {
        from_market_token: input.marketAddress,
        to_market_token: input.toMarketAddress,
        from_market_token_amount: input.tokenAmount,
      };
      const output = simulator.simulate_shift({ params });
      try {
        const deposit = decodeGmsolDepositReport(output.deposit_report());
        const withdrawal = decodeGmsolWithdrawalReport(output.withdraw_report());
        validateAmount(deposit.minted);
        if (minimum(deposit.minted) === 0n) throw new Error(t`Shift output is too small`);
        return {
          kind: "shift",
          params: { ...params, min_to_market_token_amount: minimum(deposit.minted) },
          outputAmount: deposit.minted,
          longOutputAmount: 0n,
          shortOutputAmount: 0n,
          longTokenFee: deposit.longTokenFee + withdrawal.longTokenFee,
          shortTokenFee: deposit.shortTokenFee + withdrawal.shortTokenFee,
          priceImpactUsd20: deposit.priceImpactUsd20,
          displayPriceImpactUsd20: displayImpact(output.deposit_report(), input.toMarketAddress),
        };
      } finally {
        output.free();
      }
    }
    if (input.operation === "deposit") {
      const params = {
        market_token: input.marketAddress,
        long_pay_token: market.longTokenAddress,
        short_pay_token: market.shortTokenAddress,
        long_pay_amount: input.longAmount,
        short_pay_amount: input.shortAmount,
      };
      if (glv) {
        const glvParams = { ...params, glv_token: glv.address, market_token_amount: input.marketTokenAmount };
        const output = simulator.simulate_glv_deposit({ params: glvParams });
        try {
          const report = output.deposit_report();
          const fees = report
            ? decodeGmsolDepositReport(report)
            : { longTokenFee: 0n, shortTokenFee: 0n, priceImpactUsd20: 0n };
          const outputAmount = output.output_amount();
          requireOutput(outputAmount);
          const nextBalance =
            constituent!.balance +
            (input.marketTokenAmount ?? 0n) +
            (report ? decodeGmsolDepositReport(report).minted : 0n);
          if (nextBalance > U64_MAX || (constituent!.maxAmount > 0n && nextBalance > constituent!.maxAmount))
            throw new Error("Solana GLV constituent capacity exceeded");
          if (constituent!.maxValue > 0n) {
            const account = sources.sdk.Glv.decode_from_base64_with_options(
              getGmsolGlvConstituentValuationData(glv.data, glv.address, input.marketAddress, nextBalance)
            );
            try {
              const model = account.to_model(glv.supply);
              try {
                simulator.insert_glv(model);
              } finally {
                model.free();
              }
              // Same exact post-deposit pool value / supply calculation as
              // GlvMarketConfig::validate_balance; no whole-GM price truncation.
              if (simulator.get_glv_status({ glv_token: glv.address }).total_value.max > constituent!.maxValue)
                throw new Error("Solana GLV constituent capacity exceeded");
            } finally {
              account.free();
            }
          }
          return {
            kind: "glvDeposit",
            payWithNativeSol: input.payWithNativeSol ?? false,
            params: { ...glvParams, min_receive_amount: minimum(outputAmount) },
            outputAmount,
            longOutputAmount: 0n,
            shortOutputAmount: 0n,
            ...fees,
            displayPriceImpactUsd20: report ? displayImpact(report, input.marketAddress) : 0n,
          };
        } finally {
          output.free();
        }
      }
      const output = simulator.simulate_deposit({ params });
      try {
        const report = decodeGmsolDepositReport(output.report());
        requireOutput(report.minted);
        return {
          kind: "deposit",
          payWithNativeSol: input.payWithNativeSol ?? false,
          params: { ...params, min_receive_amount: minimum(report.minted) },
          outputAmount: report.minted,
          longOutputAmount: 0n,
          shortOutputAmount: 0n,
          ...report,
          displayPriceImpactUsd20: displayImpact(output.report(), input.marketAddress),
        };
      } finally {
        output.free();
      }
    }
    const params = {
      market_token: input.marketAddress,
      skip_unwrap_native_on_receive: input.receiveNativeSol === false,
      long_receive_token: market.longTokenAddress,
      short_receive_token: market.shortTokenAddress,
    };
    if (glv) {
      const glvParams = { ...params, glv_token: glv.address, glv_token_amount: input.tokenAmount };
      const output = simulator.simulate_glv_withdrawal({ params: glvParams });
      try {
        const fees = decodeGmsolWithdrawalReport(output.withdraw_report());
        const longOutputAmount = output.long_output_amount();
        const shortOutputAmount = output.short_output_amount();
        requireOutput(longOutputAmount, shortOutputAmount);
        return {
          kind: "glvWithdrawal",
          params: {
            ...glvParams,
            min_long_receive_amount: minimum(longOutputAmount),
            min_short_receive_amount: minimum(shortOutputAmount),
          },
          outputAmount: undefined,
          longOutputAmount,
          shortOutputAmount,
          longTokenFee: fees.longTokenFee,
          shortTokenFee: fees.shortTokenFee,
          priceImpactUsd20: undefined,
          displayPriceImpactUsd20: 0n,
        };
      } finally {
        output.free();
      }
    }
    const withdrawalParams = { ...params, market_token_amount: input.tokenAmount };
    const output = simulator.simulate_withdrawal({ params: withdrawalParams });
    try {
      const fees = decodeGmsolWithdrawalReport(output.report());
      const longOutputAmount = output.long_output_amount();
      const shortOutputAmount = output.short_output_amount();
      requireOutput(longOutputAmount, shortOutputAmount);
      return {
        kind: "withdrawal",
        params: {
          ...withdrawalParams,
          min_long_receive_amount: minimum(longOutputAmount),
          min_short_receive_amount: minimum(shortOutputAmount),
        },
        outputAmount: undefined,
        longOutputAmount,
        shortOutputAmount,
        longTokenFee: fees.longTokenFee,
        shortTokenFee: fees.shortTokenFee,
        priceImpactUsd20: undefined,
        displayPriceImpactUsd20: 0n,
      };
    } finally {
      output.free();
    }
  } finally {
    simulator.free();
  }
}
