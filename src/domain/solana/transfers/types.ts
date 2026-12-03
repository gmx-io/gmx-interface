// The wallet request carries these details; the review shows exactly them.
export type SolanaTransferToken = {
  // Native SOL keeps NATIVE_TOKEN_ADDRESS; SPL tokens use their mint.
  address: string;
  symbol: string;
  decimals: number;
  isNative: boolean;
  tokenProgram?: string;
};

// "expired": the blockhash expired with no status, so nothing was sent.
export type SolanaTransferStatus = "awaiting-signature" | "submitted" | "confirmed" | "failed" | "expired";

export type SolanaTransferRecord = {
  owner: string;
  status: SolanaTransferStatus;
  signature: string | undefined;
  recipient: string;
  tokenAddress: string;
  tokenSymbol: string;
  tokenDecimals: number;
  amount: bigint;
  // The submitted transfer can land until this block height; a later block means it never will.
  lastValidBlockHeight: bigint;
  submittedAt: number;
  // Submitted long enough ago that the UI should say confirmation is taking a while; tracking continues.
  isDelayed: boolean;
  error: string | undefined;
};

export type SolanaTransferQuote = {
  networkFee: bigint;
  rentLamports: bigint;
  createsTokenAccount: boolean;
};
