import { validateSolanaWalletMessage } from "lib/solana/validateWalletMessage";

import type { GmsolLiquidityPlan } from "./validateLiquidityTransactions";
import { decodeLiquidityTransaction } from "./validateLiquidityTransactions";

export function validateGmsolLiquidityWalletTransaction({
  originalBytes,
  signedBytes,
  plan,
}: {
  originalBytes: Uint8Array;
  signedBytes: Uint8Array;
  plan: GmsolLiquidityPlan;
}) {
  const original = decodeLiquidityTransaction(originalBytes, plan);
  const signed = decodeLiquidityTransaction(signedBytes, plan);
  return {
    transaction: signed.transaction,
    ...validateSolanaWalletMessage(
      { ...original, messageBytes: original.transaction.messageBytes },
      { ...signed, messageBytes: signed.transaction.messageBytes }
    ),
  };
}
