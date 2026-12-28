export const SOLANA_COMPUTE_BUDGET_INSTRUCTION = { setComputeUnitLimit: 2, setComputeUnitPrice: 3 } as const;
// A u32 tag, unlike the u8 tags of the other programs.
export const SOLANA_SYSTEM_TRANSFER_INSTRUCTION = 2;
export const SOLANA_SYSTEM_TRANSFER_LAMPORTS_OFFSET = 4;
export const SOLANA_TOKEN_CLOSE_ACCOUNT_INSTRUCTION = 9;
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

export function encodeComputeUnitLimit(units: number) {
  const data = new Uint8Array(5);
  data[0] = SOLANA_COMPUTE_BUDGET_INSTRUCTION.setComputeUnitLimit;
  new DataView(data.buffer).setUint32(1, units, true);
  return data;
}

export function encodeComputeUnitPrice(microLamports: bigint) {
  const data = new Uint8Array(9);
  data[0] = SOLANA_COMPUTE_BUDGET_INSTRUCTION.setComputeUnitPrice;
  new DataView(data.buffer).setBigUint64(1, microLamports, true);
  return data;
}
