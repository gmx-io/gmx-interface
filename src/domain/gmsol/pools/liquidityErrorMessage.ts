import { t } from "@lingui/macro";

import { parseError, type ErrorLike } from "lib/errors";
import { SolanaWalletPromptTimeoutError } from "lib/solana/sendSignedTransaction";

import { GmsolLiquidityError } from "./liquidityErrors";
import { GmsolLiquidityPendingError } from "./liquiditySubmission";
import { GmsolInsufficientSolError } from "../transactions/errors";

// Protocol/RPC diagnostics stay in the console; the form shows an actionable message.
export function getGmsolLiquidityErrorMessage(error: unknown): string {
  if (error instanceof GmsolLiquidityPendingError) return error.message;
  if (error instanceof SolanaWalletPromptTimeoutError)
    return t`Wallet signature request timed out. Check your wallet before trying again.`;
  if (parseError(error as ErrorLike)?.isUserRejectedError) return t`Transaction cancelled in wallet.`;
  if (error instanceof GmsolInsufficientSolError)
    return t`Insufficient SOL for liquidity execution fees and account rent`;
  if (error instanceof GmsolLiquidityError) {
    switch (error.code) {
      case "unavailable":
        return t`Solana trading is unavailable`;
      case "insufficientToken":
        return t`Insufficient token balance`;
      case "failed":
        return t`Pool transaction failed on chain`;
      case "expired":
        return t`Pool transaction expired before confirmation. Please review and try again.`;
      case "session":
        return t`Connected Solana wallet changed. Please review the transaction again.`;
    }
  }
  // eslint-disable-next-line no-console
  console.error("Solana pool transaction error", error);
  return t`Pool transaction could not be completed. Check your wallet and pool data before trying again.`;
}
