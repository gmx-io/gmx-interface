import type * as GmsolSdk from "@gmsol-labs/gmsol-sdk";

import { GMSOL_MARKETS } from "config/gmsol/markets";
import { GMSOL_STORE_ADDRESS, GMSOL_STORE_PROGRAM_ID } from "config/gmsol/program";

import type { GmsolLiquidityQuote } from "./simulateLiquidity";

// Construction only. The serialized result still needs instruction validation,
// fee/rent checks and simulation before it may reach a wallet signer.
export function buildGmsolLiquidityTransactions({
  sdk,
  quote,
  owner,
  recentBlockhash,
}: {
  sdk: typeof GmsolSdk;
  quote: GmsolLiquidityQuote;
  owner: string;
  recentBlockhash: string;
}) {
  const market = GMSOL_MARKETS.find(
    (entry) =>
      entry.marketTokenAddress === (quote.kind === "shift" ? quote.params.from_market_token : quote.params.market_token)
  );
  if (!market) throw new Error("Unsupported Solana liquidity market");
  const poolTokens = { long_token: market.longTokenAddress, short_token: market.shortTokenAddress };
  const options = {
    payer: owner,
    skip_wrap_native_on_pay: !quote.payWithNativeSol,
    recent_blockhash: recentBlockhash,
    program: { id: GMSOL_STORE_PROGRAM_ID, store: GMSOL_STORE_ADDRESS },
    hints: new Map([
      [
        quote.kind === "glvDeposit" || quote.kind === "glvWithdrawal"
          ? quote.params.glv_token
          : market.marketTokenAddress,
        { pool_tokens: poolTokens },
      ],
    ]),
  };
  let transactions: GmsolSdk.TransactionGroup;
  switch (quote.kind) {
    case "shift":
      transactions = sdk.create_shifts([{ ...quote.params, receiver: owner }], options);
      break;
    case "deposit":
      transactions = sdk.create_deposits([{ ...quote.params, receiver: owner }], options);
      break;
    case "withdrawal":
      transactions = sdk.create_withdrawals([{ ...quote.params, receiver: owner }], options);
      break;
    case "glvDeposit":
      transactions = sdk.create_glv_deposits([{ ...quote.params, receiver: owner }], options);
      break;
    case "glvWithdrawal": {
      const builder = sdk.create_glv_withdrawals_builder([{ ...quote.params, receiver: owner }], options);
      // build_with_options consumes the WASM builder, including on failure.
      transactions = builder.build_with_options();
      break;
    }
  }
  try {
    const groups = transactions.serialize();
    // Account preparation and request creation must remain atomic.
    if (groups.length !== 1 || groups[0].length !== 1)
      throw new Error("Expected exactly one Solana liquidity transaction");
    return groups[0][0];
  } finally {
    transactions.free();
  }
}
