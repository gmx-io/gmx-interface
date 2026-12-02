import { t } from "@lingui/macro";

import { GmsolLiquidityPendingError } from "./liquiditySubmission";

// Protocol/RPC diagnostics stay in the console; the form shows an actionable message.
export function getGmsolLiquidityErrorMessage(error: unknown): string {
  if (error instanceof GmsolLiquidityPendingError) return error.message;
  const message = error instanceof Error ? error.message : String(error);
  switch (message) {
    case "User rejected the request.":
    case "User rejected the request":
      return t`Transaction cancelled in wallet.`;
    case "Insufficient SOL for liquidity execution fees and account rent":
    case "Insufficient SOL after pool fees and account rent":
      return t`Insufficient SOL for liquidity execution fees and account rent`;
    case "Insufficient token balance for Solana liquidity request":
      return t`Insufficient token balance`;
    case "Pool transaction failed on chain":
      return t`Pool transaction failed on chain`;
    case "Pool transaction expired before confirmation":
    case "Pool transaction expired; rebuild before signing":
      return t`Pool transaction expired before confirmation. Please review and try again.`;
    case "Connected Solana wallet changed":
      return t`Connected Solana wallet changed. Please review the transaction again.`;
    default:
      // eslint-disable-next-line no-console
      console.error("Solana pool transaction error", error);
      return t`Pool transaction could not be completed. Check your wallet and pool data before trying again.`;
  }
}
