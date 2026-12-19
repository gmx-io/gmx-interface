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

// "insufficient-sol": the network refused the transfer because the wallet could not pay its fee or rent.
export type SolanaTransferFailure = "insufficient-sol";

export type SolanaTransferRecord = {
  owner: string;
  status: SolanaTransferStatus;
  signature: string | undefined;
  // Set only on a failed transfer the network refused for a SOL shortfall, so the toast names it.
  failure?: SolanaTransferFailure;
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
};

export type SolanaTransferQuote = {
  networkFee: bigint;
  rentLamports: bigint;
  createsTokenAccount: boolean;
};
