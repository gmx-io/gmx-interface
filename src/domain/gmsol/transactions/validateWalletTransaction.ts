import { validateSolanaWalletMessage } from "lib/solana/validateWalletMessage";

import type { GmsolTransactionPlan } from "./types";
import { decodeGmsolTransaction } from "./validateTransaction";

export function validateGmsolWalletTransaction({
  originalBytes,
  signedBytes,
  plan,
}: {
  originalBytes: Uint8Array;
  signedBytes: Uint8Array;
  plan: GmsolTransactionPlan;
}) {
  const original = decodeGmsolTransaction(originalBytes, plan);
  const signed = decodeGmsolTransaction(signedBytes, plan);
  return {
    transaction: signed.tx,
    ...validateSolanaWalletMessage(
      { ...original, messageBytes: original.tx.messageBytes },
      { ...signed, messageBytes: signed.tx.messageBytes }
    ),
  };
}
