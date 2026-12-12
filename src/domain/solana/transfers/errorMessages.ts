import { t } from "@lingui/macro";

// The transfer lib reports fixed English messages. The form shows their translation and never a raw RPC error.
const SOLANA_TRANSFER_ERROR_MESSAGES: Record<string, () => string> = {
  "Solana network is disabled": () => t`Solana is unavailable right now`,
  "Connect a Solana wallet before sending": () => t`Connect a Solana wallet before sending`,
  "Enter a valid Solana address": () => t`Enter a valid Solana address`,
  "The recipient is the same as your wallet": () => t`The recipient is the same as your wallet`,
  "Enter an amount greater than zero": () => t`Enter an amount greater than zero`,
  "Not enough SOL to send this transfer": () => t`Not enough SOL to send this transfer`,
  "Invalid Solana wallet account": () => t`Invalid Solana wallet account`,
  "The recipient is a program account": () => t`The recipient is a program account`,
  "The recipient is a token account. Enter the wallet address instead": () =>
    t`The recipient is a token account. Enter the wallet address instead`,
  "Amount is below the rent-exempt minimum for a new Solana account": () =>
    t`Amount is below the rent-exempt minimum for a new Solana account`,
  "No token account for this mint in the connected wallet": () =>
    t`No token account for this mint in the connected wallet`,
  "The recipient's token account is not valid for this mint": () => t`The recipient token account is not valid for this mint`,
  "Not enough SOL for the amount and the network fee": () => t`Not enough SOL for the amount and the network fee`,
  "Not enough SOL for the network fee and the token account rent": () =>
    t`Not enough SOL for the network fee and the token account rent`,
  "Cannot estimate network fees for this blockhash": () => t`Cannot estimate the network fee; try again`,
  "Unable to read the token balance": () => t`Unable to read the token balance`,
  "Insufficient token balance": () => t`Insufficient token balance`,
  "Insufficient SOL in your wallet for gas": () => t`Insufficient SOL in your wallet for gas`,
  "The transfer expired; review it again": () => t`The transfer expired; review it again`,
  "Connected Solana wallet changed": () => t`Connected Solana wallet changed`,
  "Invalid wallet signature": () => t`Invalid wallet signature`,
  "Wallet signature request timed out": () => t`The wallet did not answer; try again`,
  "The send form was closed before signing": () => t`The send form was closed before signing`,
  "A transfer is already being sent": () => t`A transfer is already being sent`,
  "The previous transfer is not yet confirmed": () => t`The previous transfer is not yet confirmed`,
};

/** A broadcast failure that carried a signature may still land, so the form must not invite a second send. */
export function getSolanaTransferErrorMessage(error: Error): string {
  if ("signature" in error && error.signature) {
    return t`The transfer was submitted. Check its status before sending again`;
  }
  return SOLANA_TRANSFER_ERROR_MESSAGES[error.message]?.() ?? t`The transfer failed. Try again`;
}
