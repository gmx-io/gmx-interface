import type * as GmsolSdk from "@gmsol-labs/gmsol-sdk";
import { getBase64Decoder, getTransactionDecoder, type TransactionMessageBytesBase64 } from "@solana/kit";
import { unstable_serialize } from "swr";

import { getSolanaRpcUrl } from "config/rpc";
import { useDebounce } from "lib/debounce/useDebounce";
import { SOLANA_RPC_TIMEOUT_MS } from "lib/solana/constants";
import { SolanaMessageFeeCache } from "lib/solana/networkCosts";
import { getSolanaRpc } from "lib/solana/rpc";
import { useSWRWithFreshness } from "lib/useSWRWithFreshness";

import { buildGmsolLiquidityTransactions } from "./buildLiquidityTransactions";
import type { GmsolLiquidityQuote } from "./simulateLiquidity";

const FEE_REFRESH_INTERVAL = 30_000;
const FEE_INPUT_DEBOUNCE = 300;

export function useGmsolLiquidityNetworkFee(
  sdk: typeof GmsolSdk | undefined,
  quote: GmsolLiquidityQuote | undefined,
  owner: string | undefined,
  walletId: string | undefined
) {
  const key =
    sdk && quote && owner
      ? unstable_serialize([
          "gmsolLiquidityNetworkFee",
          getSolanaRpcUrl(),
          owner,
          walletId,
          quote.kind,
          // Minimum outputs change with prices but only affect instruction data, not the message fee.
          Object.fromEntries(Object.entries(quote.params).filter(([name]) => !name.startsWith("min_"))),
          quote.payWithNativeSol,
        ])
      : null;
  const debouncedKey = useDebounce(key, FEE_INPUT_DEBOUNCE);
  const fee = useSWRWithFreshness(
    key === debouncedKey ? key : null,
    async () => {
      if (!sdk || !quote || !owner) return undefined;
      const latest = await getSolanaRpc()
        .getLatestBlockhash({ commitment: "confirmed" })
        .send({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) });
      const bytes = buildGmsolLiquidityTransactions({ sdk, quote, owner, recentBlockhash: latest.value.blockhash });
      const { messageBytes } = getTransactionDecoder().decode(Uint8Array.from(bytes));
      const message = getBase64Decoder().decode(messageBytes) as TransactionMessageBytesBase64;
      return (await new SolanaMessageFeeCache().fetch(message, latest.context.slot)) ?? undefined;
    },
    {
      refreshInterval: FEE_REFRESH_INTERVAL,
      maxAgeMs: FEE_REFRESH_INTERVAL,
      shouldRetryOnError: false,
    }
  );
  return fee.freshness.isStale ? undefined : fee.data;
}
