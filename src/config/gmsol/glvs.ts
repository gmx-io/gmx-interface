// Mainnet GLVs backed by the markets in GMSOL_MARKETS. Account membership is
// checked at read time; a new constituent needs its market and price support first.
export const GMSOL_GLVS = [
  { address: "7r3XADNMW12k8QiLPaFjW1giYMJNZzUjmDA5HiK7hAPu", name: "GLV [WSOL-USDC]" },
  { address: "7uwzUKKbXHNmpC5x67apE7JgAmPoWWQpCf7jJZRTqjMk", name: "GLV [USDC-USDC]" },
  { address: "HhVNkJ9EWi64j645aVfnNBqXguXvhvKHk7wRnS4wAYmz", name: "GLV [GMX-USDC]" },
] as const;
