// Same as the GT Points page: the first and last 6 characters of a Solana address (4 on phones).
export function shortenSolanaAddress(address: string, chars = 6) {
  return address.length > chars * 2 + 2 ? `${address.slice(0, chars)}…${address.slice(-chars)}` : address;
}
