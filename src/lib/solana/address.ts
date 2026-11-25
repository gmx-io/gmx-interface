import { isAddress } from "@solana/kit";

/** Validates a base58-encoded 32-byte Solana address using @solana/kit inside the lazy Solana boundary. */
export function isValidSolanaAddress(value: string) {
  return isAddress(value);
}
