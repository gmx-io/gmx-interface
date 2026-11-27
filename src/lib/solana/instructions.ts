export const SOLANA_COMPUTE_BUDGET_INSTRUCTION = { setComputeUnitLimit: 2, setComputeUnitPrice: 3 } as const;
// A u32 tag, unlike the u8 tags of the other programs.
export const SOLANA_SYSTEM_TRANSFER_INSTRUCTION = 2;
export const SOLANA_TOKEN_SYNC_NATIVE_INSTRUCTION = 17;
export const SOLANA_ATA_CREATE_IDEMPOTENT_INSTRUCTION = 1;
export const SOLANA_ATA_CREATE_ACCOUNTS = {
  payer: 0,
  tokenAccount: 1,
  owner: 2,
  mint: 3,
  systemProgram: 4,
  tokenProgram: 5,
} as const;
export const SOLANA_ATA_CREATE_ACCOUNT_COUNT = 6;
