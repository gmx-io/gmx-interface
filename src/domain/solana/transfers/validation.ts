import { t } from "@lingui/macro";

import type { SolanaTransferToken } from "./types";

// Used until the RPC estimates the exact fee: 5,000 lamports for the signature plus the priority fee at the
// transfer's compute unit price (50,000 micro-lamports) for its largest compute unit limit (200,000).
export const SOLANA_BASE_FEE_LAMPORTS = 15_000n;
// Max for SOL leaves this much unsent for later fees, as GMTrade's app does (MarketConfig.solReserveAmount, 0.05 SOL).
export const SOLANA_MAX_SEND_SOL_RESERVE_LAMPORTS = 50_000_000n;
// A wallet account left with fewer lamports than this, but more than zero, fails the network's rent check.
export const SOLANA_RENT_EXEMPT_MINIMUM_LAMPORTS = 890_880n;

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Solana addresses are base58 of exactly 32 bytes; this keeps address checks out of the wallet path. */
export function isValidSolanaAddress(value: string) {
  if (!value || value.length < 32 || value.length > 44) return false;
  const digits: number[] = [];
  for (const char of value) {
    const digit = BASE58_ALPHABET.indexOf(char);
    if (digit === -1) return false;
    digits.push(digit);
  }
  let zeros = 0;
  while (zeros < digits.length && digits[zeros] === 0) zeros++;
  // Base58 decodes into bytes, least significant first; leading '1's are leading zero bytes.
  const decoded: number[] = [];
  for (const digit of digits) {
    let carry = digit;
    for (let index = 0; index < decoded.length; index++) {
      carry += decoded[index] * 58;
      decoded[index] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      decoded.push(carry & 0xff);
      carry >>= 8;
    }
  }
  decoded.reverse();
  return zeros + decoded.length === 32;
}

export function getSolanaTransferValidationError({
  owner,
  recipient,
  amount,
  token,
  tokenBalance,
  solBalance,
  networkFee,
  rentLamports,
  isPending,
}: {
  owner: string | undefined;
  recipient: string;
  amount: bigint | undefined;
  token: SolanaTransferToken | undefined;
  tokenBalance: bigint | undefined;
  solBalance: bigint | undefined;
  networkFee: bigint | undefined;
  rentLamports: bigint | undefined;
  isPending: boolean;
}): string | undefined {
  if (!owner) return t`Connect a Solana wallet before sending`;
  if (!recipient) return t`Enter a Solana recipient address`;
  if (!isValidSolanaAddress(recipient)) return t`Enter a valid Solana address`;
  if (recipient === owner) return t`The recipient is the same as your wallet`;
  if (isPending) return t`The previous transfer is not yet confirmed`;
  if (!token) return t`Select an asset`;
  if (amount === undefined || amount <= 0n) return t`Enter an amount greater than zero`;
  if (tokenBalance !== undefined && amount > tokenBalance) return t`Insufficient ${token.symbol} balance`;

  const fee = networkFee ?? SOLANA_BASE_FEE_LAMPORTS;
  if (solBalance !== undefined) {
    const solSpent = fee + (token.isNative ? amount : rentLamports ?? 0n);
    if (token.isNative && solBalance < solSpent) return t`Not enough SOL for the amount and the network fee`;
    if (!token.isNative && rentLamports !== undefined && solBalance < solSpent) {
      return t`Not enough SOL for the network fee and the token account rent`;
    }
    const solLeft = solBalance - solSpent;
    if (solLeft > 0n && solLeft < SOLANA_RENT_EXEMPT_MINIMUM_LAMPORTS) {
      return t`Leave at least 0.00089 SOL in your wallet`;
    }
  }

  return undefined;
}
