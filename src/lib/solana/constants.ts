export const SOLANA_RPC_TIMEOUT_MS = 20_000;
export const SOLANA_ACCOUNT_BATCH_TIMEOUT_MS = 15_000;
// An IPv6 packet's 1280 bytes less 48 header bytes, pinned here so a kit upgrade cannot move it.
export const SOLANA_TRANSACTION_SIZE_LIMIT_BYTES = 1232;
// The Solana runtime's compute unit cap per transaction and base fee per signature.
export const SOLANA_MAX_COMPUTE_UNITS = 1_400_000n;
export const SOLANA_LAMPORTS_PER_SIGNATURE = 5_000n;
export const SOLANA_MICRO_LAMPORTS_PER_LAMPORT = 1_000_000n;
